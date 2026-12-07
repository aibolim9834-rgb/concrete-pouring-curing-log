import type { ProgressDocument } from './pouring-progress';
import type { SitePhoto } from './site-photos';
import type { PouringLog, Site } from './types';

export interface DbErrorShape {
  code: string;
  message: string;
  details?: string;
  hint?: string;
}

export interface DbResult<T> {
  data: T | null;
  error: DbErrorShape | null;
}

export interface SitePhotoDbRow {
  id: string;
  site_id: string;
  metadata: SitePhoto;
  original_path: string;
  thumbnail_path: string;
  original_hash: string;
  archived_at?: string | null;
  archive_name?: string | null;
  reduced_hash?: string | null;
  original_removal_pending?: string | null;
}

export interface TableRowMap {
  sites: Site & Record<string, unknown>;
  pouring_logs: PouringLog & Record<string, unknown>;
  pouring_progress: { document: ProgressDocument; revision: number };
  site_photos: SitePhotoDbRow & { created?: unknown; deleted?: unknown };
  client_events: Record<string, unknown>;
}

export type DbTableName = keyof TableRowMap;

interface QueryState {
  table: string;
  op: 'select' | 'insert' | 'update' | 'delete';
  columns: string;
  payload: unknown;
  eqs: Record<string, unknown>;
  isNulls: Record<string, unknown>;
  range?: [number, number];
  limitCount?: number;
  signal?: AbortSignal;
  expectSingle: 'none' | 'single' | 'maybeSingle';
}

async function callApi<T>(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
): Promise<DbResult<T>> {
  try {
    const res = await fetch(url, {
      ...init,
      cache: 'no-store',
      signal,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const errObj = body?.error;
      if (errObj && typeof errObj === 'object') {
        const e = errObj as Record<string, unknown>;
        return {
          data: null,
          error: {
            code: typeof e.code === 'string' && e.code ? e.code : `HTTP_${res.status}`,
            message: typeof e.message === 'string' ? e.message : `서버 오류 (${res.status})`,
            ...(typeof e.details === 'string' ? { details: e.details } : {}),
            ...(typeof e.hint === 'string' ? { hint: e.hint } : {}),
          },
        };
      }
      return {
        data: null,
        error: {
          code: `HTTP_${res.status}`,
          message: typeof errObj === 'string' ? errObj : `서버 오류 (${res.status})`,
        },
      };
    }
    // 성공 응답(2xx) 본문 읽기가 중단되면 null(NO_ROW) 대신 네트워크 실패(catch)로 분류합니다.
    const body = (await res.json()) as Record<string, unknown> | null;
    if (body && 'data' in body) {
      return { data: (body.data as T | null) ?? null, error: (body.error as DbErrorShape | null) ?? null };
    }
    return { data: (body as T | null) ?? null, error: null };
  } catch (error) {
    // 네트워크 실패는 빈 코드('')로 반환해 dbError()가 연결 실패(코드 없음)로 분류하게 합니다.
    const message = error instanceof Error ? error.message : String(error);
    return { data: null, error: { code: '', message } };
  }
}

async function executeSelect<T>(s: QueryState): Promise<DbResult<T>> {
  if (s.table === 'sites' && s.limitCount === 1 && !s.eqs.id) {
    const res = await callApi<{ ok?: boolean }>('/api/db/health', { method: 'GET' }, s.signal);
    return res.error ? { data: null, error: res.error } : { data: ([] as unknown) as T, error: null };
  }
  if (s.table === 'sites' || s.table === 'pouring_logs') {
    const qs = new URLSearchParams();
    if (s.eqs.id != null) qs.set('id', String(s.eqs.id));
    if (s.range) { qs.set('from', String(s.range[0])); qs.set('to', String(s.range[1])); }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const path = s.table === 'sites' ? '/api/db/sites' : '/api/db/logs';
    return callApi<T>(`${path}${suffix}`, { method: 'GET' }, s.signal);
  }
  if (s.table === 'pouring_progress') {
    const qs = new URLSearchParams({ siteId: String(s.eqs.site_id ?? '') });
    return callApi<T>(`/api/db/progress?${qs.toString()}`, { method: 'GET' }, s.signal);
  }
  if (s.table === 'site_photos') {
    const qs = new URLSearchParams();
    if ('archived_at' in s.isNulls && s.isNulls.archived_at === null) {
      qs.set('mode', 'pending-archive');
    } else {
      if (s.eqs.id != null) qs.set('id', String(s.eqs.id));
      if (s.eqs.site_id != null) qs.set('siteId', String(s.eqs.site_id));
      if (s.range) { qs.set('from', String(s.range[0])); qs.set('to', String(s.range[1])); }
    }
    const res = await callApi<T>(`/api/db/photos?${qs.toString()}`, { method: 'GET' }, s.signal);
    if (s.expectSingle === 'single' && !res.error && res.data == null) {
      return { data: null, error: { code: 'PGRST116', message: '대상 행을 찾지 못했습니다.' } };
    }
    return res;
  }
  return { data: null, error: { code: 'UNSUPPORTED', message: `지원하지 않는 조회 테이블입니다: ${s.table}` } };
}

async function executeWrite<T>(s: QueryState): Promise<DbResult<T>> {
  if (s.op === 'insert') {
    if (s.table === 'sites') return callApi<T>('/api/db/sites', { method: 'POST', body: JSON.stringify(s.payload) }, s.signal);
    if (s.table === 'pouring_logs') return callApi<T>('/api/db/logs', { method: 'POST', body: JSON.stringify(s.payload) }, s.signal);
    if (s.table === 'pouring_progress') return callApi<T>('/api/db/progress', { method: 'POST', body: JSON.stringify(s.payload) }, s.signal);
    if (s.table === 'site_photos') return callApi<T>('/api/db/photos', { method: 'POST', body: JSON.stringify(s.payload) }, s.signal);
    if (s.table === 'client_events') {
      const rows = Array.isArray(s.payload) ? s.payload : [s.payload];
      const body = JSON.stringify({ rows });
      // keepalive: true는 브라우저 64KiB 제한이 있어 60KB 미만일 때만 적용합니다.
      const bytes = typeof TextEncoder === 'function' ? new TextEncoder().encode(body).length : body.length * 2;
      return callApi<T>('/api/db/events', { method: 'POST', body, ...(bytes < 60_000 ? { keepalive: true } : {}) }, s.signal);
    }
  }
  if (s.op === 'update') {
    if (s.table === 'sites') {
      return callApi<T>('/api/db/sites', { method: 'PATCH', body: JSON.stringify({ id: s.eqs.id, change: s.payload }) }, s.signal);
    }
    if (s.table === 'pouring_logs') {
      return callApi<T>('/api/db/logs', {
        method: 'PATCH',
        body: JSON.stringify({ id: s.eqs.id, site_id: s.eqs.site_id, input: s.payload }),
      }, s.signal);
    }
    if (s.table === 'pouring_progress') {
      const body = s.payload as Record<string, unknown>;
      return callApi<T>('/api/db/progress', {
        method: 'PATCH',
        body: JSON.stringify({
          site_id: s.eqs.site_id,
          document: body.document,
          revision: body.revision,
          expected_revision: s.eqs.revision,
        }),
      }, s.signal);
    }
  }
  if (s.op === 'delete') {
    if (s.table === 'sites') {
      const qs = new URLSearchParams({ id: String(s.eqs.id ?? '') });
      return callApi<T>(`/api/db/sites?${qs.toString()}`, { method: 'DELETE' }, s.signal);
    }
    if (s.table === 'pouring_logs') {
      const qs = new URLSearchParams({ id: String(s.eqs.id ?? ''), site_id: String(s.eqs.site_id ?? '') });
      return callApi<T>(`/api/db/logs?${qs.toString()}`, { method: 'DELETE' }, s.signal);
    }
  }
  return { data: null, error: { code: 'UNSUPPORTED', message: `지원하지 않는 쓰기 요청입니다: ${s.op} ${s.table}` } };
}

function executeQuery<T>(s: QueryState): Promise<DbResult<T>> {
  return s.op === 'select' ? executeSelect<T>(s) : executeWrite<T>(s);
}

/** 기존 Supabase 쿼리 체인과 동일한 인터페이스로 /api/db/* (Neon)를 호출하는 빌더를 만듭니다. */
export function createTableQuery<K extends DbTableName>(table: K, localOnly: boolean) {
  type Row = TableRowMap[K];
  const state: QueryState = {
    table,
    op: 'select',
    columns: '*',
    payload: null,
    eqs: {},
    isNulls: {},
    expectSingle: 'none',
  };
  const run = <T>(): Promise<DbResult<T>> => {
    if (localOnly) {
      return Promise.reject(new Error('로컬 전용 실행에서는 서버 DB 요청을 보내지 않습니다.'));
    }
    return executeQuery<T>(state);
  };
  const builder = {
    select(columns = '*') { state.columns = columns; return builder; },
    insert(payload: unknown) { state.op = 'insert'; state.payload = payload; return builder; },
    update(payload: unknown) { state.op = 'update'; state.payload = payload; return builder; },
    delete() { state.op = 'delete'; return builder; },
    eq(column: string, value: unknown) { state.eqs[column] = value; return builder; },
    is(column: string, value: unknown) { state.isNulls[column] = value; return builder; },
    order(_column: string, _options?: { ascending?: boolean }) { return builder; },
    range(from: number, to: number) { state.range = [from, to]; return builder; },
    limit(count: number) { state.limitCount = count; return builder; },
    abortSignal(signal: AbortSignal) { state.signal = signal; return builder; },
    single(): Promise<DbResult<Row>> { state.expectSingle = 'single'; return run<Row>(); },
    maybeSingle(): Promise<DbResult<Row>> { state.expectSingle = 'maybeSingle'; return run<Row>(); },
    then<TResult1 = DbResult<Row[]>, TResult2 = never>(
      onfulfilled?: ((value: DbResult<Row[]>) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      return run<Row[]>().then(onfulfilled, onrejected);
    },
  };
  return builder;
}

/** 초기 로딩용 통합 조회(/api/db/log-data)를 1회 요청으로 실행합니다. */
export async function fetchCombinedLogData(
  localOnly: boolean,
  signal?: AbortSignal,
  options?: { sitesOnly?: boolean },
): Promise<DbResult<{ sites: Site[]; logs: PouringLog[] }>> {
  if (localOnly) {
    return Promise.reject(new Error('로컬 전용 실행에서는 서버 DB 요청을 보내지 않습니다.'));
  }
  const url = options?.sitesOnly ? '/api/db/log-data?sitesOnly=1' : '/api/db/log-data';
  return callApi<{ sites: Site[]; logs: PouringLog[] }>(url, { method: 'GET' }, signal);
}

/** 현장 사진 전체 목록(/api/db/photos?siteId=...)을 페이지 분할 없이 1회 요청으로 조회합니다. */
export async function fetchSitePhotos(
  localOnly: boolean,
  siteId: string,
  signal?: AbortSignal,
): Promise<DbResult<SitePhotoDbRow[]>> {
  if (localOnly) {
    return Promise.reject(new Error('로컬 전용 실행에서는 서버 DB 요청을 보내지 않습니다.'));
  }
  const qs = new URLSearchParams({ siteId });
  return callApi<SitePhotoDbRow[]>(`/api/db/photos?${qs.toString()}`, { method: 'GET' }, signal);
}

/** Neon DB/Storage RPC(update_site_photo_metadata, photo_storage_usage)를 API 경로로 실행합니다. */
export function createNeonRpc(name: string, args: Record<string, unknown> | undefined, localOnly: boolean) {
  let signal: AbortSignal | undefined;
  const run = (): Promise<DbResult<unknown>> => {
    if (localOnly) {
      return Promise.reject(new Error('로컬 전용 실행에서는 서버 요청을 보내지 않습니다.'));
    }
    if (name === 'update_site_photo_metadata') {
      return callApi('/api/db/photos', { method: 'PATCH', body: JSON.stringify({ changes: args?.changes ?? [] }) }, signal);
    }
    if (name === 'photo_storage_usage') {
      return callApi('/api/storage/usage', { method: 'GET' }, signal);
    }
    return Promise.resolve({ data: null, error: { code: 'UNSUPPORTED', message: `지원하지 않는 RPC입니다: ${name}` } });
  };
  const chain = {
    abortSignal(nextSignal: AbortSignal) { signal = nextSignal; return chain; },
    then<TResult1 = DbResult<unknown>, TResult2 = never>(
      onfulfilled?: ((value: DbResult<unknown>) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      return run().then(onfulfilled, onrejected);
    },
  };
  return chain;
}

export interface StorageUploadResult {
  data: { path: string; etag?: string } | null;
  error: (DbErrorShape & { statusCode?: string }) | null;
}

const PRESIGN_CLIENT_TTL_MS = 240_000;
const PRESIGN_CACHE_MAX = 500;
const PRESIGN_BATCH_SIZE = 50;

/** Neon Object Storage Presigned URL을 사용하는 브라우저 스토리지 클라이언트입니다. */
export function createNeonStorage(localOnly: boolean) {
  const presignedUrlCache = new Map<string, { url: string; expiresAt: number }>();
  const getCachedPresignUrl = (objectPath: string): string | null => {
    const entry = presignedUrlCache.get(objectPath);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      presignedUrlCache.delete(objectPath);
      return null;
    }
    return entry.url;
  };
  const setCachedPresignUrl = (objectPath: string, url: string): void => {
    presignedUrlCache.set(objectPath, { url, expiresAt: Date.now() + PRESIGN_CLIENT_TTL_MS });
    if (presignedUrlCache.size > PRESIGN_CACHE_MAX) {
      const oldest = presignedUrlCache.keys().next().value;
      if (oldest) presignedUrlCache.delete(oldest);
    }
  };
  return {
    from(_bucket: string) {
      return {
        async presignDownloads(
          paths: string[],
          opts?: { signal?: AbortSignal },
        ): Promise<DbResult<Record<string, string>>> {
          if (localOnly) {
            return { data: null, error: { code: 'LOCAL_ONLY', message: '로컬 전용 실행에서는 다운로드를 보내지 않습니다.' } };
          }
          const result: Record<string, string> = {};
          const missing: string[] = [];
          for (const p of Array.from(new Set(paths))) {
            const cached = getCachedPresignUrl(p);
            if (cached) result[p] = cached;
            else missing.push(p);
          }
          for (let i = 0; i < missing.length; i += PRESIGN_BATCH_SIZE) {
            const chunk = missing.slice(i, i + PRESIGN_BATCH_SIZE);
            const res = await callApi<{ urls?: Record<string, string> }>(
              '/api/storage/presign-download',
              { method: 'POST', body: JSON.stringify({ paths: chunk }) },
              opts?.signal,
            );
            if (res.error || !res.data?.urls) {
              return { data: null, error: res.error ?? { code: 'PRESIGN_FAILED', message: '다운로드 주소를 일괄 발급하지 못했습니다.' } };
            }
            for (const [p, url] of Object.entries(res.data.urls)) {
              if (typeof url === 'string' && url) {
                setCachedPresignUrl(p, url);
                result[p] = url;
              }
            }
          }
          return { data: result, error: null };
        },
        async upload(
          objectPath: string,
          blob: Blob,
          options?: { upsert?: boolean; contentType?: string },
        ): Promise<StorageUploadResult> {
          if (localOnly) {
            return { data: null, error: { code: 'LOCAL_ONLY', message: '로컬 전용 실행에서는 업로드를 보내지 않습니다.' } };
          }
          const contentType = options?.contentType || blob.type || 'image/jpeg';
          const presign = await callApi<{ exists?: boolean; etag?: string | null; url?: string | null }>(
            '/api/storage/presign-upload',
            { method: 'POST', body: JSON.stringify({ path: objectPath, contentType, size: blob.size }) },
          );
          if (presign.error || !presign.data) {
            return {
              data: null,
              error: {
                ...(presign.error ?? { code: 'PRESIGN_FAILED', message: '업로드 주소를 받지 못했습니다.' }),
                statusCode: presign.error?.code?.replace(/^HTTP_/, ''),
              },
            };
          }
          if (presign.data.exists) {
            return { data: { path: objectPath, etag: presign.data.etag ?? undefined }, error: null };
          }
          if (!presign.data.url) {
            return { data: null, error: { code: 'PRESIGN_EMPTY', message: '업로드 주소가 비어 있습니다.' } };
          }
          try {
            const putRes = await fetch(presign.data.url, {
              method: 'PUT',
              headers: { 'Content-Type': contentType },
              body: blob,
            });
            if (!putRes.ok) {
              return {
                data: null,
                error: {
                  code: `HTTP_${putRes.status}`,
                  statusCode: String(putRes.status),
                  message: `스토리지 업로드 실패 (${putRes.status})`,
                },
              };
            }
            const rawEtag = putRes.headers.get('etag') ?? '';
            const etag = rawEtag ? rawEtag.replace(/^"|"$/g, '').toLowerCase() : undefined;
            return { data: { path: objectPath, etag }, error: null };
          } catch (error) {
            return { data: null, error: { code: '', message: error instanceof Error ? error.message : String(error) } };
          }
        },
        async download(
          objectPath: string,
          _transform?: unknown,
          opts?: { signal?: AbortSignal },
        ): Promise<DbResult<Blob>> {
          if (localOnly) {
            return { data: null, error: { code: 'LOCAL_ONLY', message: '로컬 전용 실행에서는 다운로드를 보내지 않습니다.' } };
          }
          let signedUrl = getCachedPresignUrl(objectPath);
          if (!signedUrl) {
            const qs = new URLSearchParams({ path: objectPath });
            const presign = await callApi<{ url?: string }>(
              `/api/storage/presign-download?${qs.toString()}`,
              { method: 'GET' },
              opts?.signal,
            );
            if (presign.error || !presign.data?.url) {
              return { data: null, error: presign.error ?? { code: 'PRESIGN_FAILED', message: '다운로드 주소를 받지 못했습니다.' } };
            }
            signedUrl = presign.data.url;
            setCachedPresignUrl(objectPath, signedUrl);
          }
          try {
            const getRes = await fetch(signedUrl, { method: 'GET', signal: opts?.signal });
            if (!getRes.ok) {
              presignedUrlCache.delete(objectPath);
              return { data: null, error: { code: `HTTP_${getRes.status}`, message: `사진 다운로드 실패 (${getRes.status})` } };
            }
            return { data: await getRes.blob(), error: null };
          } catch (error) {
            return { data: null, error: { code: '', message: error instanceof Error ? error.message : String(error) } };
          }
        },
      };
    },
  };
}
