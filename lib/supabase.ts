import { cloudStorageEnabled } from './cloud-storage';
import { dbError } from './db-error';
import { createNeonRpc, createNeonStorage, createTableQuery, DbTableName, fetchCombinedLogData, fetchSitePhotos, prefetchViewData } from './neon-client';
import { READ_TIMEOUT_MESSAGE, timed } from './request-timeout';

// Set in the launch process only; keep existing browser data and DB settings intact.
const localOnly = !cloudStorageEnabled();

// DB 테이블 5개와 사진 Object Storage 모두 서버 API(/api/db/*, /api/storage/*)를 거쳐 Neon에 저장합니다.
export const supabase = {
  from: <K extends DbTableName>(table: K) => createTableQuery(table, localOnly),
  rpc: (name: string, args?: Record<string, unknown>) => createNeonRpc(name, args, localOnly),
  storage: createNeonStorage(localOnly),
  loadLogData: localOnly
    ? undefined
    : (signal?: AbortSignal, options?: { sitesOnly?: boolean }) => fetchCombinedLogData(false, signal, options),
  loadSitePhotos: localOnly
    ? undefined
    : (siteId: string, signal?: AbortSignal) => fetchSitePhotos(false, siteId, signal),
  prefetchView: localOnly
    ? undefined
    : (view: 'logs' | 'progress' | 'progress3d' | 'photos', siteId: string | null | undefined) => prefetchViewData(false, view, siteId),
};

export const checkSupabaseHealth = async (): Promise<boolean> => {
  if (localOnly) return false;
  try {
    const { error } = await timed(signal => supabase.from('sites').select('id').abortSignal(signal).limit(1), READ_TIMEOUT_MESSAGE);
    if (error) throw error;
    return true;
  } catch (e) {
    throw dbError('서버 연결을 확인하지 못했습니다. 로컬 자료로 전환하지 않고 입력을 중지했습니다. 연결 상태를 확인한 뒤 새로고침해주세요.', e);
  }
};
