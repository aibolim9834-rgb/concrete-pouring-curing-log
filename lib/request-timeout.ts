// Server requests carry a deadline, so a stalled connection releases the screen's locks instead of leaving "저장 중" up.
const REQUEST_TIMEOUT_MS = 20_000;
export const READ_FIRST_TIMEOUT_MS = 12_000;
export const READ_RETRY_TIMEOUT_MS = 15_000;
export const READ_RETRY_DELAY_MS = 800;
export const READ_TIMEOUT_MESSAGE = '서버 응답이 늦어 자료를 불러오지 못했습니다. 연결 상태를 확인한 뒤 새로고침해주세요.';
// A write cut off by the deadline may still have reached the server, so it is never resent automatically.
export const WRITE_TIMEOUT_MESSAGE = '서버 응답이 없어 저장 여부를 확인하지 못했습니다. 새로고침해 확인해주세요. 입력 내용은 유지됩니다.';

export class RequestTimeoutError extends Error {}

const TRANSIENT_HTTP_CODES = new Set(['HTTP_502', 'HTTP_503', 'HTTP_504']);

/** 읽기(GET) 요청에서 1회 재시도해도 안전한 일시적 네트워크·타임아웃·게이트웨이 오류인지 판별합니다. */
export function isTransientReadError(error: unknown): boolean {
  if (error instanceof Error && error.name === 'AbortError') return false;
  if (error instanceof RequestTimeoutError) return true;
  if (error instanceof TypeError) return true;
  if (error && typeof error === 'object') {
    const rec = error as Record<string, unknown>;
    const code = typeof rec.dbCode === 'string' ? rec.dbCode : typeof rec.code === 'string' ? rec.code : undefined;
    if (code === '' || code === 'DB' || (code !== undefined && TRANSIENT_HTTP_CODES.has(code))) return true;
  }
  return false;
}

/**
 * 멱등한 읽기(GET) 요청 전용 1회 자동 재시도 래퍼.
 * 오프라인·페이지 이탈·서버 거부(4xx/PostgreSQL 오류)·검증 실패에서는 재시도하지 않습니다.
 */
export async function retryRead<T>(
  run: (attempt: number) => Promise<T>,
  options?: { delayMs?: number; shouldCancel?: () => boolean },
): Promise<T> {
  try {
    return await run(0);
  } catch (error) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (offline || options?.shouldCancel?.() || !isTransientReadError(error)) {
      throw error;
    }
    const delayMs = options?.delayMs ?? READ_RETRY_DELAY_MS;
    if (delayMs > 0) {
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
    if (options?.shouldCancel?.()) {
      throw error;
    }
    return run(1);
  }
}

/** Runs one Supabase request with a deadline; a request cut off by it ends in RequestTimeoutError, never in a partial result. */
export async function timed<T extends { error: unknown }>(
  request: (signal: AbortSignal) => PromiseLike<T>,
  message: string,
  ms = REQUEST_TIMEOUT_MS,
  externalSignal?: AbortSignal,
): Promise<T> {
  const makeAbort = () => Object.assign(new Error('AbortError'), { name: 'AbortError' });
  if (externalSignal?.aborted) throw makeAbort();
  const controller = new AbortController(), signal = controller.signal;
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  // Settles even when the underlying call ignores the signal.
  const expired = new Promise<never>((_, reject) => signal.addEventListener('abort', () => {
    reject(externalSignal?.aborted ? makeAbort() : new RequestTimeoutError(message));
  }, { once: true }));
  expired.catch(() => {});
  const timer = setTimeout(() => controller.abort(), ms);
  let result: T;
  try { result = await Promise.race([request(signal), expired]); }
  catch (error) {
    if (externalSignal?.aborted) throw makeAbort();
    if (signal.aborted) throw new RequestTimeoutError(message);
    throw error;
  }
  finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
  // Supabase reports an aborted fetch as an error result rather than a rejection.
  if (externalSignal?.aborted) throw makeAbort();
  if (result.error && signal.aborted) throw new RequestTimeoutError(message);
  return result;
}
