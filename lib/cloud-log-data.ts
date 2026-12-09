import { supabase } from './supabase';
import { PouringLog, Site } from './types';
import { validateLogs, validateSites } from './log-data';
import { READ_FIRST_TIMEOUT_MS, READ_RETRY_TIMEOUT_MS, READ_TIMEOUT_MESSAGE, retryRead, timed } from './request-timeout';
import { dbError } from './db-error';

export interface CloudLogTabCache {
  sites: Site[];
  logs: PouringLog[];
  hasLogs: boolean;
  isSupabase: boolean;
  at: number;
}

const TAB_CACHE_TTL_MS = 10 * 60 * 1000;
let cloudLogTabCache: CloudLogTabCache | null = null;

/** 브라우저 세션 내 탭 전환 시 직전 현장·일지 목록을 즉시 복원하기 위한 메모리 캐시를 읽습니다. */
export function readCloudLogTabCache(now = Date.now()): CloudLogTabCache | null {
  if (typeof window === 'undefined' || !cloudLogTabCache) return null;
  if (now - cloudLogTabCache.at > TAB_CACHE_TTL_MS) {
    cloudLogTabCache = null;
    return null;
  }
  return cloudLogTabCache;
}

/** 서버·로컬 로드 및 저장 이후 탭 전환 메모리 캐시를 최신 상태로 갱신합니다. */
export function writeCloudLogTabCache(
  next: { sites: Site[]; logs?: PouringLog[]; hasLogs?: boolean; isSupabase: boolean },
  at = Date.now(),
): void {
  if (typeof window === 'undefined') return;
  const keepLogs = next.hasLogs === false && cloudLogTabCache?.hasLogs && cloudLogTabCache.isSupabase === next.isSupabase;
  cloudLogTabCache = {
    sites: next.sites,
    logs: next.hasLogs === false ? (keepLogs ? cloudLogTabCache!.logs : []) : (next.logs ?? []),
    hasLogs: next.hasLogs === false ? Boolean(keepLogs) : true,
    isSupabase: next.isSupabase,
    at,
  };
}

/** 테스트·로그아웃 등에서 탭 전환 메모리 캐시를 비웁니다. */
export function clearCloudLogTabCache(): void {
  cloudLogTabCache = null;
}

// Read every page; a failed page must never become a successful partial list.
async function readRows(table: 'sites' | 'pouring_logs', column: string, ascending: boolean) {
  const rows: Record<string, unknown>[] = [], ids = new Set<string>();
  for (let offset = 0; ; ) {
    const { data, error } = await timed(signal => supabase.from(table).select('*')
      .order(column, { ascending }).order('id', { ascending: true }).abortSignal(signal).range(offset, offset + 499), READ_TIMEOUT_MESSAGE);
    if (error || !data) throw new Error('DB 자료를 불러오지 못했습니다. 연결과 권한을 확인해주세요.');
    if (!data.length) return rows;
    for (const row of data) {
      if (typeof row.id !== 'string' || ids.has(row.id)) throw new Error('조회 중 서버 자료가 변경되었습니다. 새로고침 후 다시 확인해주세요.');
      ids.add(row.id); rows.push(row);
    }
    offset += data.length;
  }
}

export async function loadCloudLogData(options?: { sitesOnly?: boolean }, shouldCancel?: () => boolean): Promise<{ sites: Site[]; logs: PouringLog[] }> {
  const sitesOnly = Boolean(options?.sitesOnly);
  // Neon 서버 통합 경로가 있으면 1회 요청으로 현장·일지를 불러옵니다(현황·사진 탭은 sitesOnly로 일지 조회 생략).
  const loadCombined = supabase.loadLogData;
  if (typeof loadCombined === 'function') {
    const data = await retryRead(
      async attempt => {
        const timeoutMs = attempt === 0 ? READ_FIRST_TIMEOUT_MS : READ_RETRY_TIMEOUT_MS;
        const { data: loaded, error } = await timed(
          signal => (sitesOnly ? loadCombined(signal, { sitesOnly: true }) : loadCombined(signal)),
          READ_TIMEOUT_MESSAGE,
          timeoutMs,
        );
        if (error || !loaded) {
          throw dbError('서버 연결을 확인하지 못했습니다. 로컬 자료로 전환하지 않고 입력을 중지했습니다. 연결 상태를 확인한 뒤 새로고침해주세요.', error);
        }
        return loaded;
      },
      { shouldCancel },
    );
    const logs = sitesOnly
      ? []
      : data.logs.map(log => ({ ...log, remicon_company: log.remicon_company ?? '', curing_watering: log.curing_watering ?? '', curing_protection: log.curing_protection ?? '' }));
    validateSites(data.sites);
    if (!sitesOnly) validateLogs(logs);
    return { sites: data.sites, logs };
  }
  if (sitesOnly) {
    const sites = await readRows('sites', 'name', true);
    validateSites(sites);
    return { sites, logs: [] };
  }
  const [sites, records] = await Promise.all([readRows('sites', 'name', true), readRows('pouring_logs', 'date', false)]);
  const logs = records.map(log => ({ ...log, remicon_company: log.remicon_company ?? '', curing_watering: log.curing_watering ?? '', curing_protection: log.curing_protection ?? '' }));
  validateSites(sites); validateLogs(logs);
  return { sites, logs };
}
