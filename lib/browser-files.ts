// 브라우저 파일 내려받기(<a> download) 및 모바일 Web Share 파일 공유 공용 유틸.
export type WebShareOutcome = 'shared' | 'cancelled' | 'needs_gesture' | 'unsupported';

/** 임시 <a> 링크를 통해 URL을 지정 파일명으로 내려받는다. */
export function triggerUrlDownload(url: string, filename: string, revokeAfterMs?: number): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  if (typeof revokeAfterMs === 'number' && revokeAfterMs >= 0) {
    setTimeout(() => URL.revokeObjectURL(url), revokeAfterMs);
  }
}

/** Blob 객체를 Object URL로 변환해 내려받고 지정 시간 후 URL을 해제한다. */
export function downloadBlobFile(blob: Blob, filename: string, revokeAfterMs = 1000): void {
  const url = URL.createObjectURL(blob);
  triggerUrlDownload(url, filename, revokeAfterMs);
}

/** 터치 기기(pointer: coarse) 브라우저에서 지정 MIME 파일 Web Share 지원 여부를 판별한다. */
export function detectFileShareSupport(probeFilename: string, mimeType: string): boolean {
  try {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
    if (typeof window.matchMedia === 'function' && !window.matchMedia('(pointer: coarse)').matches) return false;
    if (typeof File === 'undefined') return false;
    const probe = new File([new Uint8Array(1)], probeFilename, { type: mimeType });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/** Web Share API로 파일 배열을 공유한다. 제목·본문 포함 페이로드가 거절되면 파일 전용 페이로드로 폴백한다. */
export async function shareFilesWithWebShare(
  files: File[],
  meta: { title?: string; text?: string } = {},
  options: { reportNotAllowed?: boolean } = {},
): Promise<WebShareOutcome> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return 'unsupported';
  }
  const withMeta: ShareData = {
    files,
    ...(meta.title !== undefined ? { title: meta.title } : {}),
    ...(meta.text !== undefined ? { text: meta.text } : {}),
  };
  const filesOnly: ShareData = { files };
  const payload = navigator.canShare(withMeta) ? withMeta : navigator.canShare(filesOnly) ? filesOnly : null;
  if (!payload) return 'unsupported';
  try {
    await navigator.share(payload);
    return 'shared';
  } catch (err) {
    const errName = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name ?? '') : '';
    if (errName === 'AbortError') return 'cancelled';
    if (options.reportNotAllowed && errName === 'NotAllowedError') return 'needs_gesture';
    throw err;
  }
}
