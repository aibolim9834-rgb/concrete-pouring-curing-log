import { supabase } from './supabase';
import { emptyProgress, ProgressDocument, validateProgress } from './pouring-progress';
import { canonical } from './cloud-storage';
import { READ_TIMEOUT_MESSAGE, timed, WRITE_TIMEOUT_MESSAGE } from './request-timeout';
import { dbError, isAbortError } from './db-error';
export interface ProgressSnapshot { document: ProgressDocument; revision: number; mode: 'local' | 'cloud' }
/** 다른 기기·탭에서 먼저 저장해 버전(revision)이 어긋난 정상 충돌 오류. event-log 분류('warn')를 유지하기 위해 name은 'Error'로 둔다. */
export class ProgressConflictError extends Error {
  readonly isProgressConflict = true;
  constructor(message: string) {
    super(message);
    this.name = 'Error';
  }
}
export function isProgressConflictError(error: unknown): boolean {
  return error instanceof ProgressConflictError || (error instanceof Error && (error as { isProgressConflict?: boolean }).isProgressConflict === true);
}
/** 서버와 브라우저 타설현황이 서로 달라 자동 덮어쓰기를 막은 정상 보호 오류. event-log 분류('warn')를 유지하기 위해 name은 'Error'로 둔다. */
export class ProgressMismatchError extends Error {
  readonly isProgressMismatch = true;
  constructor(message: string) {
    super(message);
    this.name = 'Error';
  }
}
export function isProgressMismatchError(error: unknown): boolean {
  return error instanceof ProgressMismatchError || (error instanceof Error && (error as { isProgressMismatch?: boolean }).isProgressMismatch === true);
}
const storageKey = (site: string) => `cp_pouring_progress_v1:${site}`;
const PROGRESS_CACHE_TTL_MS = 10 * 60 * 1000;
const progressTabCache = new Map<string, { snapshot: ProgressSnapshot; at: number }>();

/** 브라우저 세션 내 탭 전환 시 직전 타설현황을 즉시 복원하기 위한 메모리 캐시를 읽습니다. */
export function readCachedProgress(site: string, now = Date.now()): ProgressSnapshot | null {
  if (typeof window === 'undefined' || !site) return null;
  const entry = progressTabCache.get(site);
  if (!entry) return null;
  if (now - entry.at > PROGRESS_CACHE_TTL_MS) {
    progressTabCache.delete(site);
    return null;
  }
  return entry.snapshot;
}

/** 서버에서 불러오거나 저장한 타설현황 스냅샷을 탭 전환 메모리 캐시에 저장합니다. */
export function writeCachedProgress(site: string, snapshot: ProgressSnapshot, at = Date.now()): void {
  if (typeof window === 'undefined' || !site || snapshot.mode !== 'cloud') return;
  progressTabCache.set(site, { snapshot, at });
}

export function clearCachedProgress(): void {
  progressTabCache.clear();
}
export async function loadProgress(site: string, connected: boolean, signal?: AbortSignal): Promise<ProgressSnapshot> {
  if (connected) {
    const local = await loadProgress(site, false);
    const markerKey = `cp_progress_cloud_import:${site}`, source = canonical(local.document);
    const marker = localStorage.getItem(markerKey);
    if (marker && marker !== source) throw new ProgressMismatchError('서버 이전 후 브라우저 자료가 변경되었습니다. 원본을 보존했으니 두 자료를 비교해주세요.');
    const initial = await timed(s => supabase.from('pouring_progress').select('document,revision').eq('site_id', site).abortSignal(s).maybeSingle(), READ_TIMEOUT_MESSAGE, undefined, signal);
    if (initial.error) {
      if (signal?.aborted || isAbortError(initial.error)) throw Object.assign(new Error('AbortError'), { name: 'AbortError' });
      throw dbError('타설현황 서버를 불러오지 못했습니다. 브라우저 원본은 유지됩니다.', initial.error);
    }
    let data = initial.data;
    if (!data && local.revision > 0) {
      const result = await timed(signal => supabase.from('pouring_progress').insert({site_id:site,document:local.document,revision:1}).abortSignal(signal).select('document,revision').single(), WRITE_TIMEOUT_MESSAGE);
      if (result.error?.code === '23505') return loadProgress(site, true);
      if (result.error) throw dbError('기존 타설현황을 서버로 옮기지 못했습니다. 원본은 유지됩니다.', result.error);
      data=result.data;
    }
    if (data) {
      validateProgress(data.document);
      if (!marker && local.revision > 0 && canonical(data.document)!==source) throw new ProgressMismatchError('서버와 브라우저에 서로 다른 타설현황이 있습니다. 덮어쓰지 않았습니다. 자료를 비교해주세요.');
      localStorage.setItem(markerKey,source);
    }
    const snapshot: ProgressSnapshot = {document:data?.document || emptyProgress(),revision:data?.revision || 0,mode:'cloud'};
    writeCachedProgress(site, snapshot);
    return snapshot;
  }
  const saved = localStorage.getItem(storageKey(site));
  if (!saved) return { document: emptyProgress(), revision: 0, mode: 'local' };
  const parsed = JSON.parse(saved); validateProgress(parsed.document);
  if (!Number.isInteger(parsed.revision) || parsed.revision < 1) throw new Error('저장 형식을 확인해주세요.');
  return { document: parsed.document, revision: parsed.revision, mode: 'local' };
}
export async function saveProgress(site: string, current: ProgressSnapshot, document: ProgressDocument): Promise<ProgressSnapshot> {
  validateProgress(document);
  const revision = current.revision + 1;
  if (current.mode === 'cloud') {
    const result = current.revision === 0
      ? await timed(signal => supabase.from('pouring_progress').insert({ site_id: site, document, revision }).abortSignal(signal).select('revision').single(), WRITE_TIMEOUT_MESSAGE)
      : await timed(signal => supabase.from('pouring_progress').update({ document, revision }).eq('site_id', site).eq('revision', current.revision).abortSignal(signal).select('revision').maybeSingle(), WRITE_TIMEOUT_MESSAGE);
    // No row back without an error, or 23505, means the revision moved on elsewhere (a plain 막힘). Any other error is a failed
    // save, kept with the server's code and wording for the 작업 기록: no code is a network failure, a code means the server refused it.
    if (result.error && result.error.code !== '23505') throw dbError(result.error.code
      ? 'DB 저장에 실패했습니다. 서버가 이 저장을 받지 않았습니다. 입력 내용은 유지됩니다.'
      : 'DB 저장에 실패했습니다. 연결 상태를 확인해주세요. 입력 내용은 유지됩니다.', result.error, { document, revision });
    if (result.error || !result.data) throw new ProgressConflictError('다른 화면에서 변경되었습니다. 새로 불러온 뒤 다시 입력해주세요.');
  } else {
    const saved = localStorage.getItem(storageKey(site));
    if ((saved ? JSON.parse(saved).revision : 0) !== current.revision) throw new ProgressConflictError('다른 탭에서 변경되었습니다. 새로 불러온 뒤 다시 입력해주세요.');
    const raw = JSON.stringify({ document, revision });
    localStorage.setItem(storageKey(site), raw);
    if (localStorage.getItem(storageKey(site)) !== raw) throw new Error('현황을 저장하지 못했습니다. 입력을 유지하고 브라우저 저장 공간을 확인해주세요.');
  }
  const saved: ProgressSnapshot = { document, revision, mode: current.mode };
  if (saved.mode === 'cloud') writeCachedProgress(site, saved);
  return saved;
}

/** 이미 클라우드 모드로 열린 화면에서 로컬 마이그레이션 검사를 생략하고 서버 최신본만 조회합니다. */
export async function fetchCloudProgress(site: string, signal?: AbortSignal): Promise<ProgressSnapshot> {
  const { data, error } = await timed(
    s => supabase.from('pouring_progress').select('document,revision').eq('site_id', site).abortSignal(s).maybeSingle(),
    READ_TIMEOUT_MESSAGE,
    undefined,
    signal,
  );
  if (error) {
    if (signal?.aborted || isAbortError(error)) throw Object.assign(new Error('AbortError'), { name: 'AbortError' });
    throw dbError('타설현황 서버를 불러오지 못했습니다. 브라우저 원본은 유지됩니다.', error);
  }
  if (data) validateProgress(data.document);
  const snapshot: ProgressSnapshot = { document: data?.document || emptyProgress(), revision: data?.revision || 0, mode: 'cloud' };
  writeCachedProgress(site, snapshot);
  return snapshot;
}

/**
 * 저장 시 버전 충돌이 나면 rebase 콜백이 허용한 안전한 변경에 한해
 * 서버 최신본을 불러와 최대 1회 자동 재적용·재저장합니다.
 */
export async function saveProgressWithRebase(
  site: string,
  current: ProgressSnapshot,
  document: ProgressDocument,
  rebase?: (base: ProgressDocument, latest: ProgressDocument) => ProgressDocument | null,
): Promise<{ snapshot: ProgressSnapshot; rebased: boolean }> {
  try {
    const snapshot = await saveProgress(site, current, document);
    return { snapshot, rebased: false };
  } catch (error) {
    if (!isProgressConflictError(error) || !rebase || current.mode !== 'cloud') throw error;
    const latest = await fetchCloudProgress(site);
    const merged = rebase(current.document, latest.document);
    if (!merged) throw error;
    const snapshot = await saveProgress(site, latest, merged);
    return { snapshot, rebased: true };
  }
}
