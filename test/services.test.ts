import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { getMe } from '../src/services/users/index.js';
import {
  clearMockEnv,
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
    resetRateLimitForTest();
    await authManager.init();
  });

  afterAll(async () => {
    await handle.close();
    clearMockEnv();
    resetConfigCacheForTest();
  });

  beforeEach(() => {
    clearCache();
  });

  afterEach(() => {
    clearCache();
  });

  it('GET /v1/me', async () => {
    const me = await getMe();
    expect(me.username).toBe('tester');
  });

  it('keeps concurrent SmartLink and sync pages in separate caches and in server order', async () => {
    const { syncs, smartlinks } = handle.state;
    const cacheSetting = process.env.SOUNDIIZ_MCP_CACHE_ENABLED;
    process.env.SOUNDIIZ_MCP_CACHE_ENABLED = 'true';
    resetConfigCacheForTest();
    try {
      handle.state.syncs = Array.from({ length: 201 }, (_, index) => ({
        ...syncs[0]!,
        id: index + 1,
      }));
      handle.state.smartlinks = Array.from({ length: 103 }, (_, index) => ({
        ...smartlinks[0]!,
        id: index + 501,
      }));
      const [allSyncs, links] = await Promise.all([
        readSyncCollection(),
        readSmartlinkCollection(),
      ]);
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
    } finally {
      if (cacheSetting === undefined) delete process.env.SOUNDIIZ_MCP_CACHE_ENABLED;
      else process.env.SOUNDIIZ_MCP_CACHE_ENABLED = cacheSetting;
      resetConfigCacheForTest();
      Object.assign(handle.state, { syncs, smartlinks });
    }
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
    process.env.SOUNDIIZ_MCP_ALLOW_WRITES = 'false';
    resetConfigCacheForTest();
    try {
      await expect(triggerSync(1)).rejects.toBeInstanceOf(CallError);
    } finally {
      delete process.env.SOUNDIIZ_MCP_ALLOW_WRITES;
      resetConfigCacheForTest();
    }
  });
});
