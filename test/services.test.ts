import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { authManager } from '../src/auth/index.js';
import { resetConfigCacheForTest } from '../src/config/index.js';
import { CallError, callOperation } from '../src/core/client.js';
import { clearAllForTest as clearCache } from '../src/services/cache.js';
import { resetRateLimitForTest } from '../src/services/rateLimit.js';
import {
  deleteSmartlink,
  getSmartlink,
  readSmartlinkCollection,
  listSmartlinksPage,
} from '../src/services/smartlinks/index.js';
import {
  deleteSync,
  getSync,
  readSyncCollection,
  listSyncsPage,
  triggerSync,
} from '../src/services/syncs/index.js';
import { registerCacheTools } from '../src/tools/cache.js';
import { registerCuratedUserTools } from '../src/tools/curated/users.js';
import { registerCuratedSmartlinkTools } from '../src/tools/curated/smartlinks.js';
import { registerCuratedSyncTools } from '../src/tools/curated/syncs.js';
import { getMe } from '../src/services/users/index.js';
import {
  clearMockEnv,
  defaultState,
  setupMockEnv,
  startMockServer,
  type MockServerHandle,
} from './mockServer.js';

describe('services (mock server)', () => {
  let handle: MockServerHandle;

  beforeAll(async () => {
    handle = await startMockServer();
    setupMockEnv(handle);
    resetConfigCacheForTest();
    await authManager.init();
  });

  afterAll(async () => {
    await handle.close();
    clearMockEnv();
    resetConfigCacheForTest();
  });

  beforeEach(() => {
    Object.assign(handle.state, defaultState());
    vi.stubEnv('SOUNDIIZ_MCP_CACHE_ENABLED', 'true');
    resetConfigCacheForTest();
    resetRateLimitForTest();
    clearCache();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetConfigCacheForTest();
    clearCache();
  });

  it('GET /v1/me', async () => {
    const me = await getMe();
    expect(me.username).toBe('tester');
  });

  it('keeps concurrent SmartLink and sync pages in separate caches and in server order', async () => {
    const { syncs, smartlinks } = handle.state;
    handle.state.syncs = Array.from({ length: 201 }, (_, index) => ({
      ...syncs[0]!,
      id: index + 1,
    }));
    handle.state.smartlinks = Array.from({ length: 103 }, (_, index) => ({
      ...smartlinks[0]!,
      id: index + 501,
    }));
    const [allSyncs, links] = await Promise.all([readSyncCollection(), readSmartlinkCollection()]);
    expect(allSyncs).toStrictEqual({ items: handle.state.syncs });
    expect(links).toStrictEqual({ items: handle.state.smartlinks });
    expect(await listSmartlinksPage(100, 2)).toEqual({
      items: handle.state.smartlinks.slice(100, 102),
      offset: 100,
      limit: 2,
      total: 103,
    });

    // The two identical page keys must hit distinct caches even after both requests finish.
    handle.state.syncs = [];
    handle.state.smartlinks = [];
    expect((await listSyncsPage(0, 100)).items).toEqual(allSyncs.items.slice(0, 100));
    expect((await listSmartlinksPage(0, 100)).items).toEqual(links.items.slice(0, 100));
  });

  describe('curated collection responses', () => {
    const server = new McpServer({ name: 'test-server', version: '1' });
    const client = new Client({ name: 'test-client', version: '1' });

    beforeAll(async () => {
      registerCacheTools(server);
      registerCuratedUserTools(server);
      registerCuratedSyncTools(server);
      registerCuratedSmartlinkTools(server);
      const [localClient, localServer] = InMemoryTransport.createLinkedPair();
      await server.connect(localServer);
      await client.connect(localClient);
    });

    afterAll(async () => {
      await client.close();
      await server.close();
    });

    beforeEach(() => {
      handle.state.reportedTotals = { syncs: 7, smartlinks: 11 };
    });

    async function read(tool: string, args: Record<string, unknown>) {
      const result = CallToolResultSchema.parse(
        await client.callTool({ name: 'soundiiz_' + tool, arguments: args })
      );
      const first = result.content[0];
      if (result.isError || first?.type !== 'text') throw new Error('No JSON response for ' + tool);
      return JSON.parse(first.text);
    }

    it('reports a rejected probe without treating it as a successful raw response', async () => {
      expect(await read('auth_status', {})).toStrictEqual({ ok: true, hasKey: true, probed: true });
      handle.state.authToken = 'mock-service-changed';
      expect(await read('auth_status', { probe: false })).toStrictEqual({
        ok: true,
        hasKey: true,
        probed: false,
      });
      expect(await read('auth_status', {})).toMatchObject({
        ok: false,
        hasKey: true,
        probed: true,
        status: 401,
      });
    });

    it('explains pre-filter counts in the public collection tool descriptions', async () => {
      const { tools } = await client.listTools();
      const collections = tools.filter(({ name }) =>
        /^soundiiz_(smartlinks|syncs)_(list|overview|due)$/.test(name)
      );
      expect(collections).toHaveLength(5);
      for (const tool of collections) {
        expect(tool.description).toMatch(/reportedTotal.*before filter/);
      }
    });

    it('returns a null count when an explicit page has no usable upstream total', async () => {
      handle.state.reportedTotals = { syncs: () => null, smartlinks: () => '  ' };
      expect((await listSyncsPage(0, 50)).total).toBeNull();
      expect(await read('smartlinks_list', { paginated: true })).toMatchObject({ total: null });
    });

    it.each([
      ['syncs_list', {}, { total: 2 }, 7],
      ['syncs_overview', {}, { total: 2, byStatus: { idle: 2 } }, 7],
      ['syncs_due', {}, { count: 1, items: [{ id: 1 }] }, 7],
      ['smartlinks_list', { status: 'draft' }, { total: 0, items: [] }, 11],
      ['smartlinks_overview', {}, { total: 1, byStatus: { published: 1 } }, 11],
    ] as const)(
      '%s preserves local counts and flags the unfiltered upstream total',
      async (tool, args, expected, reportedTotal) => {
        const partial = await read(tool, args);
        delete handle.state.reportedTotals;
        expect(await read(tool, args)).toStrictEqual(partial);
        const scope = tool.startsWith('syncs_') ? 'syncsList' : 'smartlinksList';
        expect(await read('cache_invalidate', { scope })).toMatchObject({ ok: true, scope });
        const complete = await read(tool, args);
        expect(complete).toMatchObject(expected);
        expect(complete).not.toHaveProperty('truncated');
        expect(complete).not.toHaveProperty('reportedTotal');
        expect(partial).toStrictEqual({ ...complete, truncated: true, reportedTotal });
      }
    );

    it.each([
      ['null', null],
      ['empty', ''],
      ['whitespace', ' \t '],
      ['missing', undefined],
      ['boolean', false],
      ['array', []],
      ['hexadecimal', '0x10'],
      ['zero', 0],
      ['the number of rows already received', '2'],
    ] as const)('retains the first reported total when the next one is %s', async (_, value) => {
      handle.state.reportedTotals = {
        syncs: (offset) => (offset ? value : ' 7 '),
        smartlinks: 11,
      };
      expect(await read('syncs_list', {})).toMatchObject({
        total: 2,
        truncated: true,
        reportedTotal: 7,
      });
    });

    it('accepts a decimal zero count without treating a missing count as zero', async () => {
      handle.state.smartlinks = [];
      handle.state.reportedTotals = { syncs: () => null, smartlinks: () => '0' };
      expect(await read('smartlinks_list', {})).toStrictEqual({ items: [], total: 0 });
      expect(await read('syncs_list', {})).toMatchObject({
        total: 2,
        truncated: true,
        reportedTotal: null,
      });
    });

    it('leaves explicit pages unchanged even if more rows are advertised', async () => {
      const args = { paginated: true, offset: 0, limit: 1 };
      const [syncs, links] = await Promise.all([
        read('syncs_list', args),
        read('smartlinks_list', { ...args, status: 'draft' }),
      ]);
      expect(syncs).toStrictEqual({
        offset: 0,
        limit: 1,
        total: 7,
        items: [expect.objectContaining({ id: 1 })],
      });
      expect(links).toStrictEqual({ offset: 0, limit: 1, total: 11, items: [] });
    });
  });

  it('lists syncs paginated and unrolled', async () => {
    const page = await listSyncsPage(0, 10);
    expect(page.total).toBe(handle.state.syncs.length);
    // Soundiiz returns offset/limit as strings; service must coerce to numbers.
    expect(typeof page.offset).toBe('number');
    expect(typeof page.limit).toBe('number');
    expect(typeof page.total).toBe('number');
    expect(page.offset).toBe(0);
    expect(page.limit).toBe(10);
    const { items: all } = await readSyncCollection();
    expect(all.length).toBe(handle.state.syncs.length);
  });

  it('returns sync detail with lastExecutionResult', async () => {
    const sync = await getSync(1);
    expect(sync.id).toBe(1);
    expect(sync.lastExecutionResult?.status).toBe('success');
  });

  it('triggers a sync (write override)', async () => {
    const before = handle.state.triggers.length;
    const data = await triggerSync(1, { internalOverrideWriteGate: true });
    expect((data as any).data.status).toBe('accepted');
    expect(handle.state.triggers.length).toBe(before + 1);
  });

  it('deletes a sync (write override)', async () => {
    const { items: all } = await readSyncCollection();
    const target = all[0]!.id;
    await deleteSync(target, { internalOverrideWriteGate: true });
    expect(handle.state.syncs.find((s) => s.id === target)).toBeUndefined();
  });

  it('lists smartlinks and fetches detail', async () => {
    const list = await listSmartlinksPage();
    expect(list.total).toBeGreaterThan(0);
    const detail = await getSmartlink(list.items[0]!.id);
    expect(detail.shortcode).toBeDefined();
  });

  it('lists all smartlinks (unrolled)', async () => {
    const { items: all } = await readSmartlinkCollection();
    expect(all.length).toBe(handle.state.smartlinks.length);
  });

  it('deletes a smartlink (write override)', async () => {
    const before = handle.state.smartlinks.length;
    if (before === 0) return;
    await deleteSmartlink(handle.state.smartlinks[0]!.id, { internalOverrideWriteGate: true });
    expect(handle.state.smartlinks.length).toBe(before - 1);
  });

  it('exposes the same missing sync as a client error or a raw response', async () => {
    const request = {
      operationId: 'get_soundiiz_openapi_v1_merest_getmesyncsdetails',
      params: { id: 999999 },
    };
    const data = { data: { status: 'error', message: 'SYNC_NOT_FOUND' } };
    await expect(callOperation(request)).rejects.toMatchObject({
      name: 'CallError',
      status: 404,
      message: 'Soundiiz API returned 404: SYNC_NOT_FOUND',
      payload: { error: data, message: 'SYNC_NOT_FOUND' },
    });
    const raw = await callOperation({ ...request, options: { rawResponse: true } });
    expect(raw).toMatchObject({ status: 404, data });
  });

  it('blocks writes when explicitly disabled', async () => {
    vi.stubEnv('SOUNDIIZ_MCP_ALLOW_WRITES', 'false');
    resetConfigCacheForTest();
    await expect(triggerSync(1)).rejects.toBeInstanceOf(CallError);
  });
});
