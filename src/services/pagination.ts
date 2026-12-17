import { callOperation } from '../core/client.js';
import { withCache } from './cache.js';

export interface Page<T> {
  items: T[];
  offset: number;
  limit: number;
  total: number;
}

interface WirePage<T> {
  items: T[];
  offset: number | string;
  limit: number | string;
  total: number | string;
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
      total: Number(data.total),
    };
  });
}

export async function collectPages<T>(
  readPage: (offset: number) => Promise<Page<T>>
): Promise<{ items: T[]; truncated?: true }> {
  const items: T[] = [];
  // Keep the existing safety stop if the API keeps reporting more results.
  for (;;) {
    const page = await readPage(items.length);
    items.push(...page.items);
    if (items.length >= page.total) return { items };
    if (!page.items.length || items.length > 10_000) return { items, truncated: true };
  }
}
