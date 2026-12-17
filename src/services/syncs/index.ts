import { callOperation, type CallOptions } from '../../core/client.js';
import { collectPages, listPage, type Page } from '../pagination.js';
import { invalidate, withCache } from '../cache.js';

export interface SyncSourceOrDest {
  type: string;
  serviceName: string;
  id: string;
  url: string;
}

export interface SyncSummary {
  id: number;
  type: string;
  title: string;
  source: SyncSourceOrDest;
  destination: SyncSourceOrDest;
  method: 'add' | 'replace';
  frequency: 'daily' | 'weekly' | 'monthly';
  lastExecutionDate: number | null;
  nextExecutionDate: number | null;
  scheduled: boolean;
  status: 'processing' | 'pending' | 'idle';
}

export interface SyncDetail extends SyncSummary {
  lastExecutionResult?: {
    status: 'pending' | 'processing' | 'success' | 'error' | null;
    error: string | null;
    startDate: number | null;
    endDate: number | null;
    score: number | string | null;
    nbTrackSource: number | null;
    nbTrackDestination: number | null;
  } | null;
}

interface DetailResponse {
  data: SyncDetail;
}

export type ListPage = Page<SyncSummary>;

export function listSyncsPage(offset?: number, limit?: number): Promise<ListPage> {
  return listPage<SyncSummary>('syncsList', offset, limit);
}

export function readSyncCollection() {
  return collectPages(listSyncsPage);
}

export async function listAllSyncs(): Promise<SyncSummary[]> {
  return (await readSyncCollection()).items;
}

export async function getSync(id: number): Promise<SyncDetail> {
  return withCache('syncDetail', id, async () => {
    const result = await callOperation({
      operationId: 'get_soundiiz_openapi_v1_merest_getmesyncsdetails',
      params: { id },
    });
    return (result.data as DetailResponse).data;
  });
}

export async function triggerSync(id: number, options?: CallOptions): Promise<unknown> {
  const result = await callOperation({
    operationId: 'post_soundiiz_openapi_v1_merest_getmesyncsexecute',
    params: { id },
    options,
  });
  invalidate('syncsList');
  invalidate('syncDetail', id);
  return result.data;
}

export async function deleteSync(id: number, options?: CallOptions): Promise<unknown> {
  const result = await callOperation({
    operationId: 'delete_soundiiz_openapi_v1_merest_getmesyncsdelete',
    params: { id },
    options,
  });
  invalidate('syncsList');
  invalidate('syncDetail', id);
  return result.data;
}
