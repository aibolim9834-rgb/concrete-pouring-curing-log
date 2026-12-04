// 클립보드(paste) 이벤트에서 이미지 파일만 추출하고, 이름 없는 캡처 이미지에 시각 기반 파일명을 붙인다.
export interface ClipboardLike {
  items?: ArrayLike<{ kind: string; type: string; getAsFile?: () => File | null }>;
  files?: ArrayLike<File>;
}

const GENERIC_CLIPBOARD_NAME = /^(?:image|blob|clipboard)(?:\.[a-z0-9]+)?$/i;

function extensionForMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower === 'image/png') return 'png';
  if (lower === 'image/webp') return 'webp';
  return 'jpg';
}

function pasteTimestamp(now: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${String(now.getFullYear()).slice(2)}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

function normalizePastedImage(file: File, stamp: string, index: number, total: number): File {
  const trimmed = (file.name || '').trim();
  if (trimmed && !GENERIC_CLIPBOARD_NAME.test(trimmed)) return file;
  const ext = extensionForMime(file.type || '');
  const suffix = total > 1 ? `_${index + 1}` : '';
  const nextName = `paste_${stamp}${suffix}.${ext}`;
  try {
    if (typeof File === 'function') {
      return new File([file], nextName, { type: file.type || `image/${ext === 'jpg' ? 'jpeg' : ext}`, lastModified: file.lastModified || Date.now() });
    }
  } catch {
    /* File 생성자가 제한된 테스트 환경에서는 이름만 보강한 사본으로 폴백한다. */
  }
  return Object.assign(Object.create(Object.getPrototypeOf(file)), file, { name: nextName });
}

export function extractClipboardImages(clipboard: ClipboardLike | null | undefined, now = new Date()): File[] {
  if (!clipboard) return [];
  const raw: File[] = [];
  if (clipboard.items && clipboard.items.length > 0) {
    for (let i = 0; i < clipboard.items.length; i++) {
      const item = clipboard.items[i];
      if (item.kind !== 'file' || !item.type.toLowerCase().startsWith('image/')) continue;
      const file = item.getAsFile?.();
      if (file) raw.push(file);
    }
  }
  if (!raw.length && clipboard.files && clipboard.files.length > 0) {
    for (let i = 0; i < clipboard.files.length; i++) {
      const file = clipboard.files[i];
      if ((file.type || '').toLowerCase().startsWith('image/')) raw.push(file);
    }
  }
  if (!raw.length) return [];
  const stamp = pasteTimestamp(now);
  return raw.map((file, idx) => normalizePastedImage(file, stamp, idx, raw.length));
}
