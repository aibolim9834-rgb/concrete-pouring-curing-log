// 현장사진 목록 정렬·그룹키·뷰어 줌/스크롤 가드·ZIP 설정 저장 등 순수·DOM 보조 유틸.
import type { SitePhoto } from './site-photos';
import type { PhotoZipNamingMode, PhotoZipTreeInput } from './photo-zip';
import { PHOTO_VAULTS, PhotoCategory, photoCategoryOf, photoVaultOf } from './photo-vaults';
import { PHOTO_RETRY_MAX_PER_SITE, QueuedPhotoItem } from './site-photos-queue';

const PHOTO_ZIP_NAMING_STORAGE_KEY = 'cp_photo_zip_naming_v1';
export const photoBuildingCollator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
const vaultOrderMap = new Map<PhotoCategory, number>(PHOTO_VAULTS.map((v, idx) => [v.id, idx]));

/** 현장 사진 층 표기(B2F < B1F < 1F < 2F < 15F < 옥상/PH1)를 층순으로 비교합니다. */
export function comparePhotoFloors(a: string, b: string): number {
  const rank = (raw: string): [number, number] => {
    const s = raw.trim();
    const below = /^B(\d+)F?$/i.exec(s);
    if (below) return [0, -Number(below[1])];
    const above = /^(\d+)F?$/i.exec(s);
    if (above) return [1, Number(above[1])];
    return [2, 0];
  };
  const [ga, va] = rank(a);
  const [gb, vb] = rank(b);
  if (ga !== gb) return ga - gb;
  if (va !== vb) return va - vb;
  return photoBuildingCollator.compare(a, b);
}

/** "11.07(토) 08:30" 형식의 원본 보관 지연 툴팁 시각을 만든다. */
export function uploadedAt(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}.${p(d.getDate())}(${'일월화수목금토'[d.getDay()]}) ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function photoLocation(photo: SitePhoto): string {
  const b = photo.building.trim();
  const f = photo.floor.trim();
  return `${/^\d+$/.test(b) ? `${b}동` : b} · ${/^\d+$/.test(f) ? `${f}층` : f}`;
}

export function photoGroupKey(photo: Pick<SitePhoto, 'date' | 'building'>): string {
  return `${photo.date}\0${photo.building.trim()}`;
}

export function sortPhotosForZip(list: ReadonlyArray<SitePhoto>): SitePhoto[] {
  return [...list].sort((a, b) => {
    const va = vaultOrderMap.get(photoCategoryOf(a)) ?? 99;
    const vb = vaultOrderMap.get(photoCategoryOf(b)) ?? 99;
    return (
      va - vb
      || b.date.localeCompare(a.date)
      || photoBuildingCollator.compare(a.building, b.building)
      || photoBuildingCollator.compare(a.floor, b.floor)
      || photoBuildingCollator.compare(a.detail || '', b.detail || '')
      || a.createdAt - b.createdAt
      || a.id.localeCompare(b.id)
    );
  });
}

export function toZipTreeInput(photo: SitePhoto): PhotoZipTreeInput {
  return {
    vaultTitle: photoVaultOf(photoCategoryOf(photo)).title,
    date: photo.date,
    building: photo.building,
    floor: photo.floor,
    detail: photo.detail,
    name: photo.name,
  };
}

/** 대기열 상태에서 전송 완료 항목을 빼고 실패 항목을 병합해 상한(30장) 이내로 유지한다. */
export function mergeFailedQueue(
  prev: QueuedPhotoItem[],
  doneIds: Set<string>,
  failed: QueuedPhotoItem[],
): QueuedPhotoItem[] {
  const byId = new Map<string, QueuedPhotoItem>();
  for (const item of prev) {
    if (!doneIds.has(item.id)) byId.set(item.id, item);
  }
  for (const item of failed) byId.set(item.id, item);
  const sorted = Array.from(byId.values()).sort((a, b) => a.failedAt - b.failedAt);
  return sorted.length > PHOTO_RETRY_MAX_PER_SITE ? sorted.slice(sorted.length - PHOTO_RETRY_MAX_PER_SITE) : sorted;
}

export interface ViewerZoomState {
  scale: number;
  x: number;
  y: number;
}

export const VIEWER_MIN_ZOOM = 1;
export const VIEWER_MAX_ZOOM = 4;

export function clampViewerZoom(
  scale: number,
  x: number,
  y: number,
  width: number,
  height: number,
): ViewerZoomState {
  const nextScale = Math.min(VIEWER_MAX_ZOOM, Math.max(VIEWER_MIN_ZOOM, Math.round(scale * 100) / 100));
  if (nextScale <= 1.01) return { scale: 1, x: 0, y: 0 };
  const maxX = Math.max(0, ((nextScale - 1) * width) / 2);
  const maxY = Math.max(0, ((nextScale - 1) * height) / 2);
  return {
    scale: nextScale,
    x: Math.round(Math.min(maxX, Math.max(-maxX, x)) * 10) / 10,
    y: Math.round(Math.min(maxY, Math.max(-maxY, y)) * 10) / 10,
  };
}

export function zoomViewerAtPoint(
  prev: ViewerZoomState,
  nextScale: number,
  focalX: number,
  focalY: number,
  rect: { left: number; top: number; width: number; height: number },
): ViewerZoomState {
  const clampedScale = Math.min(VIEWER_MAX_ZOOM, Math.max(VIEWER_MIN_ZOOM, Math.round(nextScale * 100) / 100));
  if (clampedScale <= 1.01) return { scale: 1, x: 0, y: 0 };
  const cx = focalX - (rect.left + rect.width / 2);
  const cy = focalY - (rect.top + rect.height / 2);
  const ratio = clampedScale / Math.max(1, prev.scale);
  return clampViewerZoom(
    clampedScale,
    cx - (cx - prev.x) * ratio,
    cy - (cy - prev.y) * ratio,
    rect.width,
    rect.height,
  );
}

/** 모달 내부의 스크롤 컨테이너가 현재 휠 방향으로 아직 움직일 여유가 있는지 판별한다. */
export function canScrollInsideDialog(
  dlg: HTMLDialogElement | null,
  target: EventTarget | null,
  deltaY: number,
  deltaX: number,
  clientX: number,
  clientY: number,
): boolean {
  if (!dlg) return false;
  const r = dlg.getBoundingClientRect();
  if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return false;
  const readOverflow = (el: HTMLElement): { y: string; x: string } | null => {
    if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return null;
    try {
      const style = window.getComputedStyle(el);
      return { y: style.overflowY, x: style.overflowX };
    } catch {
      return null;
    }
  };
  const canMove = (el: HTMLElement): boolean => {
    const ov = readOverflow(el);
    const allowY = !ov || ov.y === 'auto' || ov.y === 'scroll';
    const allowX = !ov || ov.x === 'auto' || ov.x === 'scroll';
    const canY =
      allowY
      && deltaY !== 0
      && el.scrollHeight > el.clientHeight + 1
      && (deltaY < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1);
    const canX =
      allowX
      && deltaX !== 0
      && el.scrollWidth > el.clientWidth + 1
      && (deltaX < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    return canY || canX;
  };
  const startNode = target as (Node & { parentElement?: HTMLElement | null }) | null;
  let cur: HTMLElement | null =
    startNode && 'scrollHeight' in startNode
      ? (startNode as unknown as HTMLElement)
      : startNode?.parentElement ?? null;
  let checkedDlg = false;
  while (cur) {
    if (canMove(cur)) return true;
    if (cur === dlg) {
      checkedDlg = true;
      break;
    }
    cur = cur.parentElement;
  }
  return !checkedDlg && canMove(dlg);
}

export function readPhotoZipNaming(): PhotoZipNamingMode {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'original';
    return window.localStorage.getItem(PHOTO_ZIP_NAMING_STORAGE_KEY) === 'structured' ? 'structured' : 'original';
  } catch {
    return 'original';
  }
}

export function writePhotoZipNaming(mode: PhotoZipNamingMode): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PHOTO_ZIP_NAMING_STORAGE_KEY, mode);
    }
  } catch {
    /* 저장소 제한 환경 무시 */
  }
}
