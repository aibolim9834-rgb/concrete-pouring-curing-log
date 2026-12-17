// 3D 타설현황 보기 설정(localStorage), Pointer Capture DOM 가드, PNG 변환·Web Share 유틸.
import { detectFileShareSupport, shareFilesWithWebShare } from './browser-files';

export type Progress3DTheme = 'dark' | 'maquette' | 'month';
export type Progress3DMode = 'actual' | 'sim';
export type Progress3DSun = 'morning' | 'noon' | 'golden';

export const PROGRESS_3D_PREFS_KEY = 'con1_progress_3d_prefs_v1';

export interface Progress3DStoredPrefs {
  theme: Progress3DTheme;
  sun: Progress3DSun;
  showContext: boolean;
  showWire: boolean;
  showLabels: boolean;
  showSurroundRoads: boolean;
  showSurroundBuildings: boolean;
}

export const DEFAULT_PROGRESS_3D_PREFS: Progress3DStoredPrefs = {
  theme: 'maquette',
  sun: 'golden',
  showContext: true,
  showWire: true,
  showLabels: true,
  showSurroundRoads: true,
  showSurroundBuildings: true,
};

const VALID_THEMES: ReadonlySet<string> = new Set(['dark', 'maquette', 'month']);
const VALID_SUNS: ReadonlySet<string> = new Set(['morning', 'noon', 'golden']);

/** 저장된 3D 보기 설정을 검증해 불러오고, 없거나 손상된 경우 기본값(건축 모형·노을)을 반환한다. */
export function loadProgress3DPrefs(storage: Pick<Storage, 'getItem'> | null | undefined): Progress3DStoredPrefs {
  if (!storage) return { ...DEFAULT_PROGRESS_3D_PREFS };
  try {
    const raw = storage.getItem(PROGRESS_3D_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PROGRESS_3D_PREFS };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_PROGRESS_3D_PREFS };
    }
    const rec = parsed as Record<string, unknown>;
    return {
      theme: typeof rec.theme === 'string' && VALID_THEMES.has(rec.theme)
        ? (rec.theme as Progress3DTheme)
        : DEFAULT_PROGRESS_3D_PREFS.theme,
      sun: typeof rec.sun === 'string' && VALID_SUNS.has(rec.sun)
        ? (rec.sun as Progress3DSun)
        : DEFAULT_PROGRESS_3D_PREFS.sun,
      showContext: typeof rec.showContext === 'boolean' ? rec.showContext : DEFAULT_PROGRESS_3D_PREFS.showContext,
      showWire: typeof rec.showWire === 'boolean' ? rec.showWire : DEFAULT_PROGRESS_3D_PREFS.showWire,
      showLabels: typeof rec.showLabels === 'boolean' ? rec.showLabels : DEFAULT_PROGRESS_3D_PREFS.showLabels,
      showSurroundRoads: typeof rec.showSurroundRoads === 'boolean' ? rec.showSurroundRoads : DEFAULT_PROGRESS_3D_PREFS.showSurroundRoads,
      showSurroundBuildings: typeof rec.showSurroundBuildings === 'boolean' ? rec.showSurroundBuildings : DEFAULT_PROGRESS_3D_PREFS.showSurroundBuildings,
    };
  } catch {
    return { ...DEFAULT_PROGRESS_3D_PREFS };
  }
}

/** 3D 보기 설정을 브라우저 저장소에 저장한다(용량 초과·차단 환경에서는 조용히 무시). */
export function saveProgress3DPrefs(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  prefs: Progress3DStoredPrefs,
): void {
  if (!storage) return;
  try {
    storage.setItem(PROGRESS_3D_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // 사생활 보호 모드나 저장 공간 제한 환경에서는 메모리 상태만 유지한다.
  }
}

export interface PointerCaptureTarget {
  setPointerCapture?: (pointerId: number) => void;
  releasePointerCapture?: (pointerId: number) => void;
}

/** 비활성 포인터 ID로 발생하는 setPointerCapture/releasePointerCapture 예외인지 판별한다. */
export function isPointerCaptureMismatchError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = 'name' in error ? String((error as { name?: unknown }).name ?? '') : '';
  if (name === 'NotFoundError' || name === 'InvalidStateError') return true;
  const message = 'message' in error ? String((error as { message?: unknown }).message ?? '') : '';
  return /No active pointer with the given id/i.test(message);
}

/** OrbitControls가 포인터 캡처 시 던지는 비활성 포인터 NotFoundError를 방어하고 원복 함수를 반환한다. */
export function guardCanvasPointerCapture(target: PointerCaptureTarget): () => void {
  const hadOwnSet = Object.prototype.hasOwnProperty.call(target, 'setPointerCapture');
  const hadOwnRelease = Object.prototype.hasOwnProperty.call(target, 'releasePointerCapture');
  const origSet = target.setPointerCapture;
  const origRelease = target.releasePointerCapture;

  if (typeof origSet === 'function') {
    target.setPointerCapture = function safeSetPointerCapture(this: PointerCaptureTarget, pointerId: number): void {
      try {
        origSet.call(this, pointerId);
      } catch (err) {
        if (!isPointerCaptureMismatchError(err)) throw err;
      }
    };
  }
  if (typeof origRelease === 'function') {
    target.releasePointerCapture = function safeReleasePointerCapture(this: PointerCaptureTarget, pointerId: number): void {
      try {
        origRelease.call(this, pointerId);
      } catch (err) {
        if (!isPointerCaptureMismatchError(err)) throw err;
      }
    };
  }

  return () => {
    if (typeof origSet === 'function') {
      if (hadOwnSet) target.setPointerCapture = origSet;
      else delete target.setPointerCapture;
    }
    if (typeof origRelease === 'function') {
      if (hadOwnRelease) target.releasePointerCapture = origRelease;
      else delete target.releasePointerCapture;
    }
  };
}

/** 3D PNG 저장·공유용 안전한 파일명을 생성한다. */
export function sanitize3DPngFilename(siteName: string, basis: string): string {
  const safeSite = siteName.trim().replace(/[\\/:*?"<>|]+/g, '_').replace(/\.+$/g, '').trim() || '현장';
  const safeBasis = basis.trim().replace(/[\\/:*?"<>|]+/g, '-') || '현재';
  return `${safeSite}_3D타설현황_${safeBasis}.png`;
}

/** PNG data URL을 동기적으로 바이트 배열로 디코딩한다(모바일 Web Share 사용자 제스처 유지). */
export function dataUrlToPngBytes(dataUrl: string): Uint8Array<ArrayBuffer> | null {
  const prefix = 'data:image/png;base64,';
  if (!dataUrl.startsWith(prefix) || typeof atob !== 'function') return null;
  try {
    const binary = atob(dataUrl.slice(prefix.length));
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/** 터치 모바일 브라우저에서 3D PNG 파일 Web Share 지원 여부를 판별한다. */
export function detect3DPngShareSupport(): boolean {
  return detectFileShareSupport('probe.png', 'image/png');
}

export type Share3DPngResult = 'shared' | 'cancelled' | 'unsupported';

/** Web Share API로 3D PNG 파일 1장을 공유한다. */
export async function share3DPngFile(file: File, title: string): Promise<Share3DPngResult> {
  const outcome = await shareFilesWithWebShare([file], { title });
  return outcome === 'needs_gesture' ? 'unsupported' : outcome;
}
