import { callOperation, type CallOptions } from '../../core/client.js';
import { collectPages, listPage, type Page } from '../pagination.js';
import { invalidate, withCache } from '../cache.js';

export interface SmartlinkLink {
  id: number;
  type: string;
  platform: string;
  url: string;
}

export interface SmartlinkSummary {
  id: number;
  type: string;
  subDomain: string | null;
  shortcode: string;
  category: 'playlist' | 'album' | 'track' | 'artist';
  fallback: string;
  title: string;
  artist: string;
  description: string | null;
  addedDate: number;
  updatedDate: number;
  links: SmartlinkLink[];
  status: 'draft' | 'published';
}

interface DetailResponse {
  data: SmartlinkSummary;
}

export type ListPage = Page<SmartlinkSummary>;

export function listSmartlinksPage(offset?: number, limit?: number): Promise<ListPage> {
  return listPage<SmartlinkSummary>('smartlinksList', offset, limit);
}

export function readSmartlinkCollection() {
  return collectPages(listSmartlinksPage);
}

export async function listAllSmartlinks(): Promise<SmartlinkSummary[]> {
  return (await readSmartlinkCollection()).items;
}

export async function getSmartlink(id: number): Promise<SmartlinkSummary> {
  return withCache('smartlinkDetail', id, async () => {
    const result = await callOperation({
      operationId: 'get_soundiiz_openapi_v1_merest_getmesmartlinksdetails',
      params: { id },
    });
    return (result.data as DetailResponse).data;
  });
}

export async function deleteSmartlink(id: number, options?: CallOptions): Promise<unknown> {
  const result = await callOperation({
    operationId: 'delete_soundiiz_openapi_v1_merest_getmesmartlinksdelete',
    params: { id },
    options,
  });
  invalidate('smartlinksList');
  invalidate('smartlinkDetail', id);
  return result.data;
}
