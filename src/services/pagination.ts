import { callOperation } from '../core/client.js';
import { withCache } from './cache.js';

export interface Page<T> {
  items: T[];
  offset: number;
  limit: number;
  total: number | null;
}

interface WirePage<T> {
  items: T[];
  offset: number | string;
  limit: number | string;
  total?: unknown;
}

function parseTotal(value: unknown): number | null {
  // Missing totals must stay unknown. Number(null) and Number('') would end collection early.
  const count = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null;
}

const listOperations = {
  smartlinksList: 'get_soundiiz_openapi_v1_merest_getmesmartlinks',
  syncsList: 'get_soundiiz_openapi_v1_merest_getmesyncs',
};

export function listPage<T>(
  scope: keyof typeof listOperations,
  offset = 0,
  limit = 100
): Promise<Page<T>> {
  return withCache(scope, `${offset}:${limit}`, async () => {
    const result = await callOperation({
      operationId: listOperations[scope],
      params: { offset, limit },
    });
    const { data } = result.data as { data: WirePage<T> };
    return {
      items: data.items,
      offset: Number(data.offset),
      limit: Number(data.limit),
      total: parseTotal(data.total),
    };
  });
}

type Collection<T> =
  | { items: T[]; truncated?: never; reportedTotal?: never }
  | { items: T[]; truncated: true; reportedTotal: number | null };

export async function collectPages<T>(
  readPage: (offset: number) => Promise<Page<T>>
): Promise<Collection<T>> {
  const items: T[] = [];
  let reportedTotal: number | null = null;
  // Keep the existing safety stop if the API keeps reporting more results.
  for (;;) {
    const page = await readPage(items.length);
    items.push(...page.items);
    if (page.total !== null && Number.isSafeInteger(page.total) && page.total >= 0) {
      // An empty overrun page can report zero even though earlier rows are still missing.
      reportedTotal = Math.max(reportedTotal ?? 0, page.total);
    }
    if (reportedTotal !== null && items.length >= reportedTotal) return { items };
    if (!page.items.length || items.length > 10_000) {
      return { items, truncated: true, reportedTotal };
    }
  }
}
