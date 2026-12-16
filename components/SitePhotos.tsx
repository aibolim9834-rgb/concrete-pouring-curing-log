'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Site } from '@/lib/types';
import { normalizePhotoBuilding, normalizePhotoFloor } from '@/lib/floor';
import { normalizeShortDate, shortDate } from '@/lib/date-only';
import {
  listPhotos,
  makePhotoThumbnail,
  makePhotoUploads,
  markPhotosDeleted,
  latestDeletedBatch,
  photoBlob,
  photoPurgeLabel,
  archiveDelay,
  pendingArchive,
  PendingArchive,
  photoArchive,
  photoHash,
  photoOriginalUrl,
  photoStorageUsage,
  prefetchPhotoOriginals,
  prefetchPhotoThumbnails,
  prefetchPhotoViewerUrls,
  preloadPhotoOriginals,
  readCachedPhotoList,
  savePhoto,
  storageUsageLabel,
  updatePhotoLocation,
  updatePhotoLocations,
  SitePhoto,
  StorageUsage,
} from '@/lib/site-photos-cloud';
import {
  detailTone,
  isPhotoCategory,
  PHOTO_VAULTS,
  PhotoCategory,
  photoCategoryOf,
  PhotoVaultExtraField,
  photoVaultOf,
} from '@/lib/photo-vaults';
import { blobHash, cloudStorageEnabled } from '@/lib/cloud-storage';
import { describeError, isPageLeaving, logEvent, tracked } from '@/lib/event-log';
import { extractClipboardImages } from '@/lib/clipboard-images';
import { findDuplicatePhotos, PhotoDuplicatePlan } from '@/lib/photo-duplicate';
import {
  buildPhotoShareFilenames,
  buildPhotoZipFilename,
  buildPhotoZipTreePreview,
  buildStoredZipBlob,
  PHOTO_SHARE_MAX_FILES,
  PhotoZipEntry,
  PhotoZipNamingMode,
  PhotoZipTreeInput,
  shouldZipPhotos,
  uniqueZipTreePaths,
} from '@/lib/photo-zip';
import { askConfirm } from './ConfirmDialog';
import { PhotoDuplicateModal } from './PhotoDuplicateModal';
import {
  clearQueuedUploads,
  createQueueItemId,
  formatQueueSize,
  loadQueuedUploads,
  PHOTO_RETRY_MAX_PER_SITE,
  QueuedPhotoItem,
  QueuedPhotoMeta,
  removeQueuedUpload,
  saveQueuedUploads,
} from '@/lib/site-photos-queue';

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 서버 모드 전용: 사무실 PC 보관 드라이브로 원본이 이동됐는지 상태 칩을 반환합니다.
function archiveChip(photo: SitePhoto): React.ReactNode {
  const a = photoArchive(photo);
  if (a === undefined) return null;
  return (
    <span className={`photo-archive ${a ? 'is-archived' : 'is-pending'}`}>
      {a ? '원본 보관됨' : '원본 서버에 있음'}
    </span>
  );
}

// "11.07(토) 08:30" 형식의 원본 보관 지연 툴팁 시각을 만듭니다.
function uploadedAt(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}.${p(d.getDate())}(${'일월화수목금토'[d.getDay()]}) ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function photoLocation(photo: SitePhoto): string {
  const b = photo.building.trim();
  const f = photo.floor.trim();
  return `${/^\d+$/.test(b) ? `${b}동` : b} · ${/^\d+$/.test(f) ? `${f}층` : f}`;
}

const photoBuildingCollator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
const vaultOrderMap = new Map<PhotoCategory, number>(PHOTO_VAULTS.map((v, idx) => [v.id, idx]));

function photoGroupKey(photo: Pick<SitePhoto, 'date' | 'building'>): string {
  return `${photo.date}\0${photo.building.trim()}`;
}

function sortPhotosForZip(list: ReadonlyArray<SitePhoto>): SitePhoto[] {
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

function toZipTreeInput(photo: SitePhoto): PhotoZipTreeInput {
  return {
    vaultTitle: photoVaultOf(photoCategoryOf(photo)).title,
    date: photo.date,
    building: photo.building,
    floor: photo.floor,
    detail: photo.detail,
    name: photo.name,
  };
}

// 사진을 원본 파일명 그대로 순차 다운로드하고, 실패한 파일명 목록을 반환합니다.
async function downloadPhotoFiles(targets: SitePhoto[], onProgress: (index: number) => void): Promise<string[]> {
  const failed: string[] = [];
  for (let i = 0; i < targets.length; i++) {
    onProgress(i);
    try {
      const url = URL.createObjectURL(await photoBlob(targets[i], true));
      const a = document.createElement('a');
      a.href = url;
      a.download = targets[i].name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      failed.push(targets[i].name);
    }
    if (i < targets.length - 1) {
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  }
  return failed;
}

const PHOTO_ZIP_CONCURRENCY = 6;
const PHOTO_UPLOAD_CONCURRENCY = 3;
const PHOTO_ZIP_NAMING_STORAGE_KEY = 'cp_photo_zip_naming_v1';

interface UploadJob {
  id: string;
  file: File;
  meta: QueuedPhotoMeta;
  isQueued: boolean;
}

/** 대기열 상태에서 전송 완료 항목을 빼고 실패 항목을 병합해 상한(30장) 이내로 유지한다. */
function mergeFailedQueue(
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

interface ReadyPhotoShare {
  key: string;
  files: File[];
  title: string;
  text: string;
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

// 모달 내부의 스크롤 컨테이너가 현재 휠 방향으로 아직 움직일 여유가 있는지 판별한다.
function canScrollInsideDialog(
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

function detectPhotoShareSupport(): boolean {
  try {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
    if (typeof window.matchMedia === 'function' && !window.matchMedia('(pointer: coarse)').matches) return false;
    if (typeof File === 'undefined') return false;
    const probe = new File([new Uint8Array(1)], 'probe.jpg', { type: 'image/jpeg' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

async function invokeWebShare(
  files: File[],
  title: string,
  text: string,
): Promise<'shared' | 'cancelled' | 'needs_gesture' | 'unsupported'> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return 'unsupported';
  }
  const withText: ShareData = { files, title, text };
  const filesOnly: ShareData = { files };
  const payload = navigator.canShare(withText) ? withText : navigator.canShare(filesOnly) ? filesOnly : null;
  if (!payload) return 'unsupported';
  try {
    await navigator.share(payload);
    return 'shared';
  } catch (err) {
    const errName = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
    if (errName === 'AbortError') return 'cancelled';
    if (errName === 'NotAllowedError') return 'needs_gesture';
    throw err;
  }
}

async function prepareShareFiles(
  targets: SitePhoto[],
  naming: PhotoZipNamingMode,
  onProgress: (done: number, total: number) => void,
): Promise<{ files: File[]; failed: string[] }> {
  const ordered = sortPhotosForZip(targets);
  if (typeof prefetchPhotoOriginals === 'function') {
    await prefetchPhotoOriginals(ordered);
  }
  const names = buildPhotoShareFilenames(ordered.map(toZipTreeInput), naming);
  const results: (File | null)[] = new Array(ordered.length).fill(null);
  const failedNames: (string | null)[] = new Array(ordered.length).fill(null);
  let nextIndex = 0;
  let finished = 0;
  onProgress(0, ordered.length);
  const workerCount = Math.min(PHOTO_ZIP_CONCURRENCY, ordered.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < ordered.length) {
        const idx = nextIndex++;
        const photo = ordered[idx];
        try {
          const blob = await photoBlob(photo, true);
          results[idx] = new File([blob], names[idx], {
            type: blob.type || 'image/jpeg',
            lastModified: photo.createdAt,
          });
        } catch {
          failedNames[idx] = photo.name;
        }
        finished++;
        onProgress(finished, ordered.length);
      }
    }),
  );
  return {
    files: results.filter((f): f is File => f !== null),
    failed: failedNames.filter((n): n is string => n !== null),
  };
}

function readPhotoZipNaming(): PhotoZipNamingMode {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 'original';
    return window.localStorage.getItem(PHOTO_ZIP_NAMING_STORAGE_KEY) === 'structured' ? 'structured' : 'original';
  } catch {
    return 'original';
  }
}

function writePhotoZipNaming(mode: PhotoZipNamingMode): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(PHOTO_ZIP_NAMING_STORAGE_KEY, mode);
    }
  } catch {
    /* 저장소 제한 환경 무시 */
  }
}

// 5장 이상 선택 또는 일괄 ZIP 내려받기 시 사진함/날짜/동·층 폴더 트리로 무압축 ZIP 1개를 생성한다.
async function downloadPhotoZip(
  targets: SitePhoto[],
  siteName: string,
  vaultTitle: string,
  onProgress: (count: number, phase: 'fetch' | 'zip') => void,
  options?: { month?: string; naming?: PhotoZipNamingMode },
): Promise<{ downloaded: number; failed: string[] }> {
  const ordered = sortPhotosForZip(targets);
  if (typeof prefetchPhotoOriginals === 'function') {
    await prefetchPhotoOriginals(ordered);
  }
  const results: ({ photo: SitePhoto; data: Uint8Array<ArrayBuffer> } | null)[] = new Array(ordered.length).fill(null);
  const failedNames: (string | null)[] = new Array(ordered.length).fill(null);
  let nextIndex = 0;
  let finished = 0;
  onProgress(0, 'fetch');
  const workerCount = Math.min(PHOTO_ZIP_CONCURRENCY, ordered.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < ordered.length) {
        const idx = nextIndex++;
        const photo = ordered[idx];
        try {
          const blob = await photoBlob(photo, true);
          const data = new Uint8Array(await blob.arrayBuffer());
          results[idx] = { photo, data };
        } catch {
          failedNames[idx] = photo.name;
        }
        finished++;
        onProgress(finished, 'fetch');
      }
    }),
  );
  const loaded = results.filter((item): item is { photo: SitePhoto; data: Uint8Array<ArrayBuffer> } => item !== null);
  const failed = failedNames.filter((name): name is string => name !== null);
  if (!loaded.length) return { downloaded: 0, failed };
  onProgress(loaded.length, 'zip');
  const paths = uniqueZipTreePaths(loaded.map(item => toZipTreeInput(item.photo)), options?.naming);
  const entries: PhotoZipEntry[] = loaded.map((item, idx) => ({
    name: paths[idx],
    data: item.data,
    modifiedAt: item.photo.createdAt,
  }));
  const zipBlob = buildStoredZipBlob(entries);
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = buildPhotoZipFilename(siteName, vaultTitle, loaded.map(item => item.photo), options);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { downloaded: loaded.length, failed };
}

interface PhotoImageProps {
  photo: SitePhoto;
  original?: boolean;
  onOpen?: () => void;
  zoom?: boolean;
  onToggleZoom?: () => void;
}

const HOVER_PRELOAD_DELAY_MS = 150;

async function resolveViewerOriginal(
  photo: SitePhoto,
  options?: { refreshRow?: boolean; forceOriginal?: boolean },
): Promise<{ url: string; revoke: boolean }> {
  if (typeof photoOriginalUrl === 'function') {
    return photoOriginalUrl(photo, options);
  }
  const blob = await photoBlob(photo, true);
  return { url: URL.createObjectURL(blob), revoke: true };
}

interface PhotoLoadCallbacks {
  isActive: () => boolean;
  onOriginal: (url: string, revoke: boolean) => void;
  onError: () => void;
}

function startPhotoLoad(photo: SitePhoto, original: boolean, cb: PhotoLoadCallbacks): void {
  if (!original) {
    photoBlob(photo, false)
      .then(blob => {
        if (cb.isActive()) cb.onOriginal(URL.createObjectURL(blob), true);
      })
      .catch(() => {
        if (cb.isActive()) cb.onError();
      });
    return;
  }
  resolveViewerOriginal(photo)
    .then(res => {
      if (!cb.isActive()) {
        if (res.revoke) URL.revokeObjectURL(res.url);
        return;
      }
      cb.onOriginal(res.url, res.revoke);
    })
    .catch(() => {
      if (cb.isActive()) cb.onError();
    });
}

export function PhotoImage({ photo, original = false, onOpen, zoom = false, onToggleZoom }: PhotoImageProps) {
  const [url, setUrl] = useState('');
  const [originalLoaded, setOriginalLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const photoRef = useRef(photo);
  photoRef.current = photo;
  const activeRef = useRef(false);
  const errorRetriedRef = useRef(false);
  const revokeOriginalRef = useRef('');
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelHoverPreload = (): void => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const scheduleHoverPreload = (): void => {
    cancelHoverPreload();
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null;
      void preloadPhotoOriginals?.([photoRef.current]);
    }, HOVER_PRELOAD_DELAY_MS);
  };

  useEffect(() => {
    let active = true;
    activeRef.current = true;
    errorRetriedRef.current = false;
    setUrl('');
    setOriginalLoaded(false);
    setFailed(false);
    startPhotoLoad(photoRef.current, original, {
      isActive: () => active,
      onOriginal: (nextUrl, revoke) => {
        if (revoke) revokeOriginalRef.current = nextUrl;
        setUrl(nextUrl);
        if (revoke) setOriginalLoaded(true);
      },
      onError: () => setFailed(true),
    });
    return () => {
      active = false;
      activeRef.current = false;
      cancelHoverPreload();
      if (revokeOriginalRef.current) {
        URL.revokeObjectURL(revokeOriginalRef.current);
        revokeOriginalRef.current = '';
      }
    };
  }, [photo.id, photo.siteId, original, attempt]);

  const handleOriginalError = (): void => {
    if (!original || !url) return;
    if (errorRetriedRef.current || typeof photoOriginalUrl !== 'function') {
      setFailed(true);
      return;
    }
    errorRetriedRef.current = true;
    const prevUrl = url;
    resolveViewerOriginal(photoRef.current, { refreshRow: true })
      .then(res => (
        res.url === prevUrl
          ? resolveViewerOriginal(photoRef.current, { refreshRow: true, forceOriginal: true })
          : res
      ))
      .then(res => {
        if (!activeRef.current) {
          if (res.revoke) URL.revokeObjectURL(res.url);
          return;
        }
        if (res.url === prevUrl) {
          setFailed(true);
          return;
        }
        if (revokeOriginalRef.current) {
          URL.revokeObjectURL(revokeOriginalRef.current);
          revokeOriginalRef.current = '';
        }
        if (res.revoke) revokeOriginalRef.current = res.url;
        setUrl(res.url);
        if (res.revoke) setOriginalLoaded(true);
      })
      .catch(() => {
        if (activeRef.current) setFailed(true);
      });
  };

  if (failed) {
    return (
      <div className={onOpen ? 'photo-thumb is-failed' : 'photo-load-failed'} role="alert">
        <span>사진을 불러오지 못했습니다.</span>
        <button
          type="button"
          className="ui-button photo-retry-btn"
          onClick={() => setAttempt(n => n + 1)}
        >
          다시 불러오기
        </button>
      </div>
    );
  }
  if (onOpen) {
    return (
      <button
        type="button"
        className="photo-thumb"
        aria-label={`${photo.name} 크게 보기`}
        title="눌러서 크게 보기"
        onClick={() => {
          cancelHoverPreload();
          onOpen();
        }}
        onPointerEnter={e => {
          if (e.pointerType === 'mouse') scheduleHoverPreload();
        }}
        onPointerLeave={cancelHoverPreload}
        onFocus={scheduleHoverPreload}
        onBlur={cancelHoverPreload}
        onTouchStart={() => {
          cancelHoverPreload();
          void preloadPhotoOriginals?.([photoRef.current]);
        }}
      >
        {url ? <img src={url} alt={photo.name} loading="lazy" decoding="async" /> : <span>불러오는 중…</span>}
      </button>
    );
  }
  const zoomClass = onToggleZoom ? (zoom ? 'is-zoom-out' : 'is-zoom-in') : undefined;
  const zoomTitle = onToggleZoom ? (zoom ? '눌러서 맞춤 보기' : '눌러서 확대') : undefined;
  const waitingOriginal = Boolean(original && !originalLoaded);
  if (!url) return <span>불러오는 중…</span>;
  return (
    <>
      {waitingOriginal && <span>불러오는 중…</span>}
      <img
        src={url}
        alt={waitingOriginal ? '' : photo.name}
        aria-hidden={waitingOriginal || undefined}
        draggable={false}
        loading={original ? 'eager' : 'lazy'}
        decoding="async"
        className={waitingOriginal ? 'photo-well-preload' : zoomClass}
        title={waitingOriginal ? undefined : zoomTitle}
        onClick={waitingOriginal ? undefined : onToggleZoom}
        onLoad={original ? () => setOriginalLoaded(true) : undefined}
        onError={original ? handleOriginalError : undefined}
      />
    </>
  );
}

interface PhotoLocationEditorProps {
  photo: SitePhoto;
  extraField?: PhotoVaultExtraField | null;
  blocked: boolean;
  onSaved: () => Promise<void>;
  onSaving: (saving: boolean) => void;
}

function PhotoLocationEditor({ photo, extraField, blocked, onSaved, onSaving }: PhotoLocationEditorProps) {
  const [open, setOpen] = useState(false);
  const [building, setBuilding] = useState(photo.building);
  const [floor, setFloor] = useState(photo.floor);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(photo.detail || extraField?.options[0] || '');
  const lock = useRef(false);

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (lock.current || blocked) return;
    lock.current = true;
    setSaving(true);
    onSaving(true);
    setError('');
    try {
      await tracked(
        { page: '사진', action: '사진 동·층 수정', siteId: photo.siteId, target: `${photo.id} · ${photo.date}` },
        () => updatePhotoLocation(photo, building, floor, extraField ? detail : undefined),
      );
      await onSaved();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '수정하지 못했습니다. 입력은 유지됩니다.');
    } finally {
      lock.current = false;
      setSaving(false);
      onSaving(false);
    }
  }

  if (!open) {
    return (
      <button
        className="ui-button photo-edit-location"
        disabled={blocked}
        onClick={() => {
          setBuilding(photo.building);
          setFloor(photo.floor);
          setDetail(photo.detail || extraField?.options[0] || '');
          setError('');
          setOpen(true);
        }}
      >
        {extraField ? '위치·구분 수정' : '동·층 수정'}
      </button>
    );
  }

  return (
    <form className="photo-location-editor" onSubmit={submit}>
      <label>
        동·구역
        <input
          aria-label="수정할 동·구역"
          autoFocus
          required
          value={building}
          disabled={saving}
          onChange={e => setBuilding(e.target.value)}
        />
      </label>
      <label>
        층
        <input
          aria-label="수정할 층"
          required
          value={floor}
          disabled={saving}
          onChange={e => setFloor(e.target.value)}
        />
      </label>
      {extraField && (
        <label>
          {extraField.label}
          <select
            aria-label={`수정할 ${extraField.label}`}
            value={detail}
            disabled={saving}
            onChange={e => setDetail(e.target.value)}
          >
            {extraField.options.map(opt => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <div>
        <button className="ui-button ui-primary" disabled={saving || blocked} type="submit">
          {saving ? '저장 중' : '저장'}
        </button>
        <button className="ui-button" disabled={saving} type="button" onClick={() => setOpen(false)}>
          취소
        </button>
      </div>
    </form>
  );
}

interface SitePhotosProps {
  site: Site;
  blocked?: boolean;
  onWorkPending?: (pending: boolean) => void;
}

export function SitePhotos({ site, blocked = false, onWorkPending }: SitePhotosProps) {
  const initialCachedPhotos = typeof readCachedPhotoList === 'function' ? readCachedPhotoList(site.id) : null;
  const [photos, setPhotos] = useState<SitePhoto[]>(() => initialCachedPhotos ?? []);
  const [ready, setReady] = useState(() => Boolean(initialCachedPhotos));
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState(() => shortDate(today(), '.'));
  const [building, setBuilding] = useState('');
  const [floor, setFloor] = useState('');
  const [month, setMonth] = useState('');
  const [filter, setFilter] = useState('');
  const [day, setDay] = useState('');
  const [over, setOver] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkBuilding, setBulkBuilding] = useState('');
  const [bulkFloor, setBulkFloor] = useState('');
  const [bulkError, setBulkError] = useState('');
  const [viewId, setViewId] = useState('');
  const [zoom, setZoom] = useState(false);
  const [locationSaving, setLocationSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  // 촬영일·동·층 누락 또는 준비 미완료 안내는 입력칸 아래에 표시합니다.
  const [uploadError, setUploadError] = useState<{ field: 'date' | 'building' | 'floor' | ''; text: string } | null>(null);
  // 사무실 PC 보관을 기다리는 전체 현장 원본 현황(2일 초과 시 제목 옆에 표시).
  const [archiveWait, setArchiveWait] = useState<PendingArchive | null>(null);
  const [loading, setLoading] = useState(false);
  // 기존 테스트의 state 인덱스 호환을 위해 사진함 상태는 뒤에 유지합니다.
  const [vault, setVault] = useState<PhotoCategory>('alform');
  const [detail, setDetail] = useState('');
  const [bulkDetail, setBulkDetail] = useState('');
  const [guideOpen, setGuideOpen] = useState(false);
  const [pendingDuplicate, setPendingDuplicate] = useState<{
    plan: PhotoDuplicatePlan;
    files: File[];
    iso: string;
    building: string;
    floor: string;
    detailValue: string;
    vault: PhotoCategory;
  } | null>(null);
  // 기존 테스트의 state 인덱스 호환을 위해 ZIP 내려받기 모달 상태는 맨 뒤에 둔다.
  const [zipScope, setZipScope] = useState<'filtered' | 'vault' | 'all' | null>(null);
  const [zipNaming, setZipNaming] = useState<PhotoZipNamingMode>(readPhotoZipNaming);
  const [failedUploads, setFailedUploads] = useState<QueuedPhotoItem[]>([]);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [canSharePhotos] = useState<boolean>(detectPhotoShareSupport);
  const [readyShare, setReadyShare] = useState<ReadyPhotoShare | null>(null);
  const [viewerZoom, setViewerZoom] = useState<ViewerZoomState>({ scale: 1, x: 0, y: 0 });
  const [viewerDragging, setViewerDragging] = useState(false);
  const [networkState, setNetworkState] = useState<'online' | 'offline' | 'reconnected'>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online',
  );

  const photoBusy = busy || locationSaving || downloading;
  const alive = useRef(true);
  const lock = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const zipDialog = useRef<HTMLDialogElement>(null);
  const wellRef = useRef<HTMLDivElement>(null);
  const zipOutsideDown = useRef(false);
  const outsideDown = useRef(false);
  const fieldRefs = {
    date: useRef<HTMLInputElement>(null),
    building: useRef<HTMLInputElement>(null),
    floor: useRef<HTMLInputElement>(null),
  };
  const pasteAttachRef = useRef<(files: File[]) => void>(() => {});
  const pasteBlockedRef = useRef(false);
  const viewerTouchStart = useRef<{ x: number; y: number } | null>(null);
  const viewerZoomRef = useRef<ViewerZoomState>(viewerZoom);
  viewerZoomRef.current = viewerZoom;
  const viewerDragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const viewerPinchRef = useRef<{ dist: number; scale: number; x: number; y: number; midX: number; midY: number } | null>(null);
  const viewerTouchPanRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const viewerTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  useEffect(() => {
    alive.current = true;
    setFailedUploads([]);
    setUploadProgress(null);
    setReadyShare(null);
    loadQueuedUploads(site.id)
      .then(queued => {
        if (alive.current && queued.length) setFailedUploads(queued);
      })
      .catch(() => {});
    const cached = typeof readCachedPhotoList === 'function' ? readCachedPhotoList(site.id) : null;
    if (cached) {
      setPhotos(cached);
      setReady(true);
      setMessage('');
      setLoading(false);
    } else {
      setLoading(true);
      setMessage(
        cloudStorageEnabled()
          ? '서버 사진 확인 중입니다. 기존 브라우저 사진이 있으면 원본을 보존하며 이전합니다.'
          : '사진을 불러오는 중입니다.',
      );
    }
    const startedAt = Date.now();
    listPhotos(site.id, { shouldCancel: () => !alive.current || isPageLeaving() })
      .then(rows => {
        if (alive.current) {
          setPhotos(rows);
          setReady(true);
          setMessage('');
        }
      })
      .catch(e => {
        if (!alive.current || isPageLeaving()) return;
        const d = describeError(e);
        logEvent({
          page: '사진',
          action: '사진 불러오기',
          outcome: 'error',
          siteId: site.id,
          target: 'site_photos',
          message: d.message,
          code: d.code,
          detail: d.detail,
          durationMs: Date.now() - startedAt,
        });
        setMessage(e instanceof Error ? e.message : '사진 저장소를 열지 못했습니다. 기존 자료는 유지됩니다.');
      })
      .finally(() => {
        if (alive.current) setLoading(false);
      });
    return () => {
      alive.current = false;
    };
  }, [site.id]);

  useEffect(() => {
    if (!photoBusy) return;
    const prevent = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [photoBusy]);

  useEffect(() => {
    if (viewId && !dialog.current?.open) dialog.current?.showModal();
  }, [viewId]);

  useEffect(() => {
    if (zipScope && !zipDialog.current?.open) zipDialog.current?.showModal();
    if (!zipScope && zipDialog.current?.open) zipDialog.current.close();
  }, [zipScope]);

  const activePhotoCount = photos.reduce((n, p) => n + (p.deletedAt ? 0 : 1), 0);
  const deletedPhotoCount = photos.length - activePhotoCount;

  // 목록이 준비된 뒤(ready)와 일괄 업로드·삭제가 끝난 뒤(!busy)에만 용량·보관 대기를 1회 갱신한다.
  useEffect(() => {
    if (busy || !ready) return;
    let active = true;
    photoStorageUsage()
      .then(u => { if (active) setUsage(u); })
      .catch(() => { if (active) setUsage(null); });
    return () => { active = false; };
  }, [ready, activePhotoCount, deletedPhotoCount, busy]);

  useEffect(() => {
    if (busy || !ready) return;
    let active = true;
    pendingArchive()
      .then(p => { if (active) setArchiveWait(p); })
      .catch(() => { if (active) setArchiveWait(null); });
    return () => { active = false; };
  }, [ready, activePhotoCount, deletedPhotoCount, busy]);

  useEffect(() => {
    try {
      const param = new URLSearchParams(window.location.search).get('type');
      if (isPhotoCategory(param)) {
        setVault(param);
        setDetail(photoVaultOf(param).extraField?.options[0] || '');
      }
    } catch {
      /* 비브라우저 테스트 환경 무시 */
    }
  }, []);

  // PC 카톡 이미지 복사·캡처 후 Ctrl+V 업로드 및 온라인/오프라인 연결 복구 상태를 감지한다.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPaste = (event: ClipboardEvent): void => {
      if (pasteBlockedRef.current) return;
      const images = extractClipboardImages(event.clipboardData);
      if (!images.length) return;
      event.preventDefault();
      pasteAttachRef.current(images);
    };
    const onOffline = (): void => { setNetworkState('offline'); };
    const onOnline = (): void => { setNetworkState(prev => (prev === 'offline' ? 'reconnected' : 'online')); };
    window.addEventListener('paste', onPaste);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // 기존 테스트의 effect 인덱스([4],[5],마지막) 호환을 위해 모달 휠 리스너는 이 자리를 유지합니다.
  useEffect(() => {
    if ((!viewId && !zipScope) || typeof window === 'undefined') return;
    const onWheel = (e: WheelEvent): void => {
      if (viewId) {
        const well = wellRef.current;
        const target = e.target as Node | null;
        const inWell = Boolean(
          well && target && (target === well || (typeof well.contains === 'function' && well.contains(target))),
        );
        if (inWell && well) {
          e.preventDefault();
          if (e.deltaY === 0) return;
          const rect = well.getBoundingClientRect();
          const delta = e.deltaY < 0 ? 0.35 : -0.35;
          setViewerZoom(prev => {
            const next = zoomViewerAtPoint(prev, prev.scale + delta, e.clientX, e.clientY, rect);
            setZoom(next.scale > 1.01);
            return next;
          });
          return;
        }
      }
      if (e.ctrlKey) return;
      const activeDlg = viewId ? dialog.current : zipDialog.current;
      if (canScrollInsideDialog(activeDlg, e.target, e.deltaY, e.deltaX || 0, e.clientX, e.clientY)) return;
      e.preventDefault();
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [viewId, zipScope]);

  // 타설 사진(logId 있음)은 타설일지 전용이므로 제외하고, 현재 사진함 구분만 표시합니다.
  const activeVault = photoVaultOf(vault);
  const own = photos.filter(p => !p.logId);
  const ownLive = own.filter(p => !p.deletedAt);
  const vaultOwn = own.filter(p => photoCategoryOf(p) === vault);
  const live = vaultOwn.filter(p => !p.deletedAt);
  const filtered = live.filter(p => (!month || p.date.startsWith(month)) && (!filter || p.building === filter));
  const vaultCounts = own.reduce((acc, p) => {
    if (!p.deletedAt) {
      const c = photoCategoryOf(p);
      acc[c] = (acc[c] || 0) + 1;
    }
    return acc;
  }, {} as Record<string, number>);
  const activeVaultCount = Object.values(vaultCounts).filter(c => c > 0).length;
  const dayCount = new Set(filtered.map(p => p.date)).size;
  const groups = Array.from(
    filtered
      .reduce((map, p) => {
        const key = photoGroupKey(p);
        const g = map.get(key);
        if (g) g.photos.push(p);
        else map.set(key, { key, date: p.date, building: p.building.trim(), photos: [p] });
        return map;
      }, new Map<string, { key: string; date: string; building: string; photos: SitePhoto[] }>())
      .values(),
  ).sort((a, b) => b.date.localeCompare(a.date) || photoBuildingCollator.compare(a.building, b.building));

  const dayPhotos = filtered
    .filter(p => day && (photoGroupKey(p) === day || p.date === day))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const selectedPhotos = dayPhotos.filter(p => selected.includes(p.id));
  const allDisplayedSelected = dayPhotos.length > 0 && dayPhotos.every(p => selected.includes(p.id));
  const viewIndex = dayPhotos.findIndex(p => p.id === viewId);
  const view = dayPhotos[viewIndex];
  const nextViewPhoto = viewIndex >= 0 ? dayPhotos[viewIndex + 1] : undefined;
  const prevViewPhoto = viewIndex > 0 ? dayPhotos[viewIndex - 1] : undefined;
  const nextViewPhotoRef = useRef<SitePhoto | undefined>(undefined);
  const prevViewPhotoRef = useRef<SitePhoto | undefined>(undefined);
  nextViewPhotoRef.current = nextViewPhoto;
  prevViewPhotoRef.current = prevViewPhoto;

  // 뷰어에서 보고 있는 사진의 다음·이전 1장 원본을 백그라운드로 선행 로드합니다.
  useEffect(() => {
    if (!viewId || viewIndex < 0) return;
    const neighbors = [nextViewPhotoRef.current, prevViewPhotoRef.current].filter(
      (p): p is SitePhoto => Boolean(p),
    );
    if (neighbors.length) void preloadPhotoOriginals?.(neighbors);
  }, [viewId, viewIndex, nextViewPhoto?.id, prevViewPhoto?.id]);

  // 기존 테스트가 마지막 effect 인덱스로 onWorkPending을 호출하므로 맨 마지막 위치를 유지합니다.
  useEffect(() => {
    onWorkPending?.(photoBusy);
    return () => onWorkPending?.(false);
  }, [photoBusy, onWorkPending]);

  const viewArchive = view ? photoArchive(view) : undefined;
  const months = Array.from(
    new Set([
      month,
      today().slice(0, 7),
      ...live.map(p => p.date.slice(0, 7)),
      ...Array.from({ length: 12 }, (_, i) => {
        const d = new Date();
        d.setDate(1);
        d.setMonth(d.getMonth() - i);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      }),
    ]),
  ).filter(Boolean).sort().reverse();
  const deleted = latestDeletedBatch(vaultOwn);
  const late = archiveDelay(archiveWait, Date.now());

  function selectVault(nextVault: PhotoCategory): void {
    if (nextVault === vault) return;
    const info = photoVaultOf(nextVault);
    setVault(nextVault);
    setDetail(info.extraField?.options[0] || '');
    setBulkDetail(info.extraField?.options[0] || '');
    setFilter('');
    setDay('');
    setSelected([]);
    setBulkError('');
    setUploadError(null);
    setPendingDuplicate(null);
    setReadyShare(null);
    setMessage('');
    try {
      const url = new URL(window.location.href);
      if (nextVault === 'alform') url.searchParams.delete('type');
      else url.searchParams.set('type', nextVault);
      window.history.replaceState(null, '', `${url.pathname}${url.search}`);
    } catch {
      /* history API 미지원 환경 무시 */
    }
  }

  function uploadInputsValid(): boolean {
    const missing = !normalizeShortDate(date)
      ? { field: 'date' as const, text: '올바른 촬영일을 먼저 입력한 뒤 사진을 넣어주세요. (예: 26.11.06)' }
      : !building.trim()
        ? { field: 'building' as const, text: '동·구역을 먼저 입력한 뒤 사진을 넣어주세요.' }
        : !floor.trim()
          ? { field: 'floor' as const, text: `${activeVault.floorLabel === '층' ? '층을' : `${activeVault.floorLabel}를`} 먼저 입력한 뒤 사진을 넣어주세요.` }
          : null;
    setUploadError(missing);
    if (missing) fieldRefs[missing.field].current?.focus();
    return !missing;
  }

  const fieldError = (field: 'date' | 'building' | 'floor') =>
    uploadError?.field === field ? { 'aria-invalid': true, 'aria-describedby': 'photo-upload-error' } : {};

  async function uploadSinglePhoto(
    file: File,
    index: number,
    total: number,
    meta: QueuedPhotoMeta,
    normBuilding: string,
    normFloor: string,
    vaultTitle: string,
  ): Promise<SitePhoto> {
    const id = crypto.randomUUID();
    const place = `${meta.iso} ${normBuilding} ${normFloor}`;
    return tracked(
      {
        page: '사진',
        action: '사진 올리기',
        siteId: site.id,
        target: `${id} · ${vaultTitle} · ${place} · ${Math.round(file.size / 1024)}KB ${file.type || '형식 모름'} · ${index + 1}/${total}`,
      },
      async () => {
        const { thumbnail, viewer } = typeof makePhotoUploads === 'function'
          ? await makePhotoUploads(file)
          : { thumbnail: await makePhotoThumbnail(file), viewer: undefined };
        const photo: SitePhoto = {
          id,
          siteId: site.id,
          date: meta.iso,
          building: normBuilding,
          floor: normFloor,
          ...(meta.vault !== 'alform' ? { category: meta.vault } : {}),
          ...(meta.detailValue ? { detail: meta.detailValue } : {}),
          name: file.name,
          size: file.size,
          createdAt: Date.now(),
        };
        await savePhoto(photo, file, thumbnail, viewer);
        return photo;
      },
    );
  }

  function finishUploadBatch(
    doneIds: Set<string>,
    failedItems: QueuedPhotoItem[],
    saved: number,
    lastSaved: { iso: string; building: string } | null,
    skippedDuplicates: number,
  ): void {
    setFailedUploads(prev => {
      const next = mergeFailedQueue(prev, doneIds, failedItems);
      if (next.length === 0) setNetworkState(curr => (curr === 'reconnected' ? 'online' : curr));
      return next;
    });
    if (failedItems.length) void saveQueuedUploads(site.id, failedItems);
    if (saved > 0 && lastSaved) {
      setMonth(m => m && lastSaved.iso.slice(0, 7));
      setFilter('');
      setDay(photoGroupKey({ date: lastSaved.iso, building: lastSaved.building }));
    }
    const skippedNote = skippedDuplicates > 0 ? ` · 중복 ${skippedDuplicates}장 제외` : '';
    const errorText = failedItems.map(item => `${item.file.name}: ${item.error}`).join(' / ');
    setMessage(`${saved}장 저장 완료${skippedNote}${errorText ? ` · ${errorText}` : ''}`);
  }

  async function runUploadJobs(jobs: UploadJob[], skippedDuplicates = 0): Promise<void> {
    if (!jobs.length || lock.current) return;
    lock.current = true;
    setBusy(true);
    setUploadProgress({ done: 0, total: jobs.length });
    setMessage(`0 / ${jobs.length}장 처리 중`);
    let saved = 0;
    let nextIndex = 0;
    let finished = 0;
    let lastSaved: { iso: string; building: string } | null = null;
    const doneIds = new Set<string>();
    const failedSlots: (QueuedPhotoItem | null)[] = new Array(jobs.length).fill(null);
    try {
      const workerCount = Math.min(PHOTO_UPLOAD_CONCURRENCY, jobs.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (nextIndex < jobs.length && alive.current) {
            const idx = nextIndex++;
            const job = jobs[idx];
            const normBuilding = normalizePhotoBuilding(job.meta.building);
            const normFloor = normalizePhotoFloor(job.meta.floor);
            const vaultTitle = photoVaultOf(job.meta.vault).title;
            try {
              const photo = await uploadSinglePhoto(job.file, idx, jobs.length, job.meta, normBuilding, normFloor, vaultTitle);
              saved++;
              doneIds.add(job.id);
              lastSaved = { iso: job.meta.iso, building: normBuilding };
              if (job.isQueued) void removeQueuedUpload(job.id);
              if (alive.current) setPhotos(rows => [...rows, photo]);
            } catch (e) {
              failedSlots[idx] = {
                id: job.id,
                siteId: site.id,
                file: job.file,
                error: e instanceof Error ? e.message : '저장 실패',
                meta: job.meta,
                failedAt: Date.now(),
              };
            }
            finished++;
            if (alive.current) {
              setUploadProgress({ done: finished, total: jobs.length });
              setMessage(`${finished} / ${jobs.length}장 처리 중`);
            }
          }
        }),
      );
      const failedItems = failedSlots.filter((item): item is QueuedPhotoItem => item !== null);
      if (alive.current) finishUploadBatch(doneIds, failedItems, saved, lastSaved, skippedDuplicates);
    } finally {
      lock.current = false;
      if (alive.current) {
        setBusy(false);
        setUploadProgress(null);
        if (input.current) input.current.value = '';
      }
    }
  }

  async function uploadBatch(files: File[], meta: QueuedPhotoMeta, skippedDuplicates = 0): Promise<void> {
    const now = Date.now();
    const jobs: UploadJob[] = files.map((file, idx) => ({
      id: createQueueItemId(now + idx, Math.random()),
      file,
      meta,
      isQueued: false,
    }));
    await runUploadJobs(jobs, skippedDuplicates);
  }

  async function retryQueuedUploads(targets: QueuedPhotoItem[]): Promise<void> {
    const jobs: UploadJob[] = targets.map(item => ({
      id: item.id,
      file: item.file,
      meta: item.meta,
      isQueued: true,
    }));
    await runUploadJobs(jobs, 0);
  }

  function handleRemoveQueued(id: string): void {
    setFailedUploads(prev => prev.filter(item => item.id !== id));
    void removeQueuedUpload(id);
  }

  function handleClearQueued(): void {
    setFailedUploads([]);
    setNetworkState(curr => (curr === 'reconnected' ? 'online' : curr));
    void clearQueuedUploads(site.id);
  }

  async function attach(files: File[]): Promise<void> {
    if (input.current) input.current.value = '';
    if (cameraInput.current) cameraInput.current.value = '';
    if (!files.length) return;
    if (lock.current || locationSaving || !ready || blocked) {
      setUploadError({ field: '', text: '사진 저장 준비가 끝나지 않았습니다. 잠시 뒤 다시 넣어주세요.' });
      return;
    }
    if (!uploadInputsValid()) {
      logEvent({ page: '사진', action: '사진 올리기', outcome: 'warn', siteId: site.id, message: '촬영일·동·층 입력 확인에 막힘', target: `${files.length}장` });
      return;
    }
    const meta = {
      iso: normalizeShortDate(date)!,
      building,
      floor,
      detailValue: activeVault.extraField ? (detail || activeVault.extraField.options[0] || '') : '',
      vault,
    };
    lock.current = true;
    setBusy(true);
    setMessage('중복 사진 확인 중');
    let plan: PhotoDuplicatePlan;
    try {
      plan = await findDuplicatePhotos(files, own, {
        getHash: photoHash,
        hashFile: blobHash,
      });
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
    if (!alive.current) return;
    if (plan.duplicates.length > 0) {
      setMessage('');
      setPendingDuplicate({ plan, files, ...meta });
      return;
    }
    await uploadBatch(files, meta, 0);
  }

  pasteAttachRef.current = files => { void attach(files); };
  pasteBlockedRef.current = Boolean(viewId || pendingDuplicate || photoBusy || blocked || !ready);

  async function remove(targets: SitePhoto[], deleting: boolean): Promise<void> {
    if (lock.current || locationSaving || blocked || !targets.length) return;
    if (
      deleting &&
      !(await askConfirm({
        title: '사진 삭제',
        message: `선택한 사진 ${targets.length}장을 삭제하시겠습니까?\n${
          cloudStorageEnabled()
            ? '삭제 후 2일 동안은 ‘최근 삭제 취소’로 한 번에 복원할 수 있고, 그 뒤에는 완전히 삭제됩니다.'
            : '삭제 후 ‘최근 삭제 취소’로 한 번에 복원할 수 있습니다.'
        }`,
        confirmLabel: '삭제',
        danger: true,
      }))
    ) {
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await tracked(
        {
          page: '사진',
          action: deleting ? '사진 삭제' : '사진 삭제 취소',
          siteId: site.id,
          target: `${targets.length}장 · ${targets.slice(0, 5).map(p => p.id).join(',')}${targets.length > 5 ? ' …' : ''}`,
        },
        () => markPhotosDeleted(targets, deleting),
      );
      const rows = await listPhotos(site.id);
      if (alive.current) {
        setPhotos(rows);
        setSelected([]);
        setMessage(
          deleting
            ? `${targets.length}장을 삭제했습니다. ${cloudStorageEnabled() ? '2일 동안은 ' : ''}최근 삭제 취소로 한 번에 복원할 수 있습니다.`
            : `${targets.length}장을 복원했습니다.`,
        );
        if (!deleting) {
          setMonth(m => m && targets[0].date.slice(0, 7));
          setFilter('');
          setDay(photoGroupKey(targets[0]));
        }
      }
    } catch {
      if (alive.current) setMessage('처리하지 못했습니다. 다른 화면의 변경 여부를 확인하고 다시 시도해주세요.');
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function saveSelected(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (lock.current || locationSaving || blocked || !selectedPhotos.length) return;
    lock.current = true;
    setBusy(true);
    setBulkError('');
    try {
      const targetDate = selectedPhotos[0].date;
      const nextBuilding = normalizePhotoBuilding(bulkBuilding);
      const nextDetail = activeVault.extraField ? (bulkDetail || activeVault.extraField.options[0] || '') : undefined;
      await tracked(
        {
          page: '사진',
          action: '사진 동·층 일괄 수정',
          siteId: site.id,
          target: `${selectedPhotos.length}장 → ${bulkBuilding.trim()} ${bulkFloor.trim()}${nextDetail ? ` · ${nextDetail}` : ''}`,
        },
        () => updatePhotoLocations(selectedPhotos, bulkBuilding, bulkFloor, nextDetail),
      );
      const rows = await listPhotos(site.id);
      if (alive.current) {
        setPhotos(rows);
        setSelected([]);
        setFilter('');
        setDay(photoGroupKey({ date: targetDate, building: nextBuilding }));
        setMessage(`${selectedPhotos.length}장의 정보를 수정했습니다.`);
      }
    } catch (err) {
      if (alive.current) setBulkError(err instanceof Error ? err.message : '수정하지 못했습니다. 선택과 입력은 유지됩니다.');
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  function changeMonth(value: string): void {
    setSelected([]);
    setBulkError('');
    setMonth(value);
    setDay('');
  }

  const hasPhotoFilters = Boolean(month || filter);
  function resetPhotoFilters(): void {
    changeMonth('');
    setFilter('');
  }

  const isViewerZoomed = viewerZoom.scale > 1.01;

  function applyViewerZoom(next: ViewerZoomState): void {
    setViewerZoom(next);
    setZoom(next.scale > 1.01);
  }

  function resetViewerZoom(): void {
    viewerDragRef.current = null;
    viewerPinchRef.current = null;
    viewerTouchPanRef.current = null;
    setViewerDragging(false);
    applyViewerZoom({ scale: 1, x: 0, y: 0 });
  }

  function stepViewerZoom(delta: number): void {
    const rect = wellRef.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 800, height: 600 };
    const prev = viewerZoomRef.current;
    applyViewerZoom(clampViewerZoom(prev.scale + delta, prev.x, prev.y, rect.width, rect.height));
  }

  function toggleViewerZoomAt(clientX?: number, clientY?: number, targetScale = 2): void {
    if (viewerZoomRef.current.scale > 1.01) {
      resetViewerZoom();
      return;
    }
    const rect = wellRef.current?.getBoundingClientRect();
    if (rect && typeof clientX === 'number' && typeof clientY === 'number') {
      applyViewerZoom(zoomViewerAtPoint(viewerZoomRef.current, targetScale, clientX, clientY, rect));
      return;
    }
    applyViewerZoom({ scale: targetScale, x: 0, y: 0 });
  }

  function stepViewer(delta: -1 | 1): void {
    const target = dayPhotos[viewIndex + delta];
    if (!target) return;
    resetViewerZoom();
    setViewId(target.id);
  }

  function handleViewerKeyDown(e: React.KeyboardEvent<HTMLDialogElement>): void {
    if (!view) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.key === 'ArrowLeft' && viewIndex > 0) {
      e.preventDefault();
      stepViewer(-1);
    } else if (e.key === 'ArrowRight' && viewIndex >= 0 && viewIndex < dayPhotos.length - 1) {
      e.preventDefault();
      stepViewer(1);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      stepViewerZoom(0.5);
    } else if (e.key === '-') {
      e.preventDefault();
      stepViewerZoom(-0.5);
    } else if (e.key === '0') {
      e.preventDefault();
      resetViewerZoom();
    }
  }

  function handleViewerPointerDown(e: React.PointerEvent<HTMLDivElement>): void {
    if (e.pointerType !== 'mouse' || e.button !== 0 || viewerZoomRef.current.scale <= 1.01) return;
    e.preventDefault();
    viewerDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: viewerZoomRef.current.x,
      originY: viewerZoomRef.current.y,
    };
    setViewerDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function handleViewerPointerMove(e: React.PointerEvent<HTMLDivElement>): void {
    const drag = viewerDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const cur = viewerZoomRef.current;
    applyViewerZoom(
      clampViewerZoom(cur.scale, drag.originX + (e.clientX - drag.startX), drag.originY + (e.clientY - drag.startY), rect.width, rect.height),
    );
  }

  function handleViewerPointerUp(e: React.PointerEvent<HTMLDivElement>): void {
    if (viewerDragRef.current?.pointerId === e.pointerId) {
      viewerDragRef.current = null;
      setViewerDragging(false);
    }
  }

  function handleViewerTouchStart(e: React.TouchEvent<HTMLDivElement>): void {
    if (e.touches.length === 2) {
      viewerTouchStart.current = null;
      viewerTouchPanRef.current = null;
      const [a, b] = [e.touches[0], e.touches[1]];
      const cur = viewerZoomRef.current;
      viewerPinchRef.current = {
        dist: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1,
        scale: cur.scale,
        x: cur.x,
        y: cur.y,
        midX: (a.clientX + b.clientX) / 2,
        midY: (a.clientY + b.clientY) / 2,
      };
      setViewerDragging(true);
      return;
    }
    viewerPinchRef.current = null;
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (viewerZoomRef.current.scale > 1.01) {
      viewerTouchStart.current = null;
      viewerTouchPanRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        originX: viewerZoomRef.current.x,
        originY: viewerZoomRef.current.y,
      };
      setViewerDragging(true);
    } else {
      viewerTouchPanRef.current = null;
      viewerTouchStart.current = { x: touch.clientX, y: touch.clientY };
    }
  }

  function handleViewerTouchMove(e: React.TouchEvent<HTMLDivElement>): void {
    const rect = e.currentTarget.getBoundingClientRect();
    if (e.touches.length === 2 && viewerPinchRef.current) {
      const [a, b] = [e.touches[0], e.touches[1]];
      const pinch = viewerPinchRef.current;
      const nextDist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1;
      const midX = (a.clientX + b.clientX) / 2;
      const midY = (a.clientY + b.clientY) / 2;
      const base: ViewerZoomState = { scale: pinch.scale, x: pinch.x, y: pinch.y };
      const zoomed = zoomViewerAtPoint(base, pinch.scale * (nextDist / pinch.dist), pinch.midX, pinch.midY, rect);
      applyViewerZoom(clampViewerZoom(zoomed.scale, zoomed.x + (midX - pinch.midX), zoomed.y + (midY - pinch.midY), rect.width, rect.height));
      return;
    }
    if (e.touches.length === 1 && viewerTouchPanRef.current) {
      const touch = e.touches[0];
      const pan = viewerTouchPanRef.current;
      applyViewerZoom(
        clampViewerZoom(viewerZoomRef.current.scale, pan.originX + (touch.clientX - pan.startX), pan.originY + (touch.clientY - pan.startY), rect.width, rect.height),
      );
    }
  }

  function handleViewerTouchEnd(e: React.TouchEvent<HTMLDivElement>): void {
    const touchCount = e.touches?.length ?? 0;
    if (touchCount < 2) viewerPinchRef.current = null;
    if (touchCount === 0) {
      viewerTouchPanRef.current = null;
      setViewerDragging(false);
    }
    const start = viewerTouchStart.current;
    viewerTouchStart.current = null;
    if (!e.changedTouches?.length || touchCount > 0) return;
    const touch = e.changedTouches[0];
    if (start && viewerZoomRef.current.scale <= 1.01) {
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        viewerTapRef.current = null;
        if (dx < 0 && viewIndex >= 0 && viewIndex < dayPhotos.length - 1) stepViewer(1);
        else if (dx > 0 && viewIndex > 0) stepViewer(-1);
        return;
      }
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
        const now = Date.now();
        const prevTap = viewerTapRef.current;
        if (prevTap && now - prevTap.time < 300 && Math.hypot(touch.clientX - prevTap.x, touch.clientY - prevTap.y) < 32) {
          viewerTapRef.current = null;
          toggleViewerZoomAt(touch.clientX, touch.clientY, 2.5);
        } else {
          viewerTapRef.current = { time: now, x: touch.clientX, y: touch.clientY };
        }
      }
    }
  }

  function outside(e: React.PointerEvent<HTMLDialogElement> | React.MouseEvent<HTMLDialogElement>): boolean {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  }

  async function download(): Promise<void> {
    if (!view) return;
    if ((await downloadPhotoFiles([view], () => {})).length) {
      setMessage('사진을 내려받지 못했습니다.');
    }
  }

  async function flushReadyShare(prepared: ReadyPhotoShare): Promise<void> {
    setReadyShare(null);
    try {
      const outcome = await invokeWebShare(prepared.files, prepared.title, prepared.text);
      if (!alive.current) return;
      if (outcome === 'shared') setMessage(`${prepared.files.length}장을 공유했습니다.`);
      else if (outcome === 'unsupported') setMessage('이 기기에서는 선택한 용량·장수를 한 번에 공유할 수 없습니다. ZIP 내려받기를 이용해주세요.');
    } catch {
      if (alive.current) setMessage('공유 창을 열지 못했습니다. 내려받기를 이용해주세요.');
    }
  }

  async function sharePhotos(targets: SitePhoto[], scopeKey: string): Promise<void> {
    if (!targets.length || targets.length > PHOTO_SHARE_MAX_FILES || lock.current) return;
    if (readyShare && readyShare.key === scopeKey) {
      await flushReadyShare(readyShare);
      return;
    }
    lock.current = true;
    setDownloading(true);
    try {
      const { files, failed } = await prepareShareFiles(targets, zipNaming, (done, total) => {
        if (alive.current) setMessage(`${Math.min(done, total)} / ${total}장 공유 준비 중`);
      });
      if (!files.length) {
        if (alive.current) setMessage(`공유할 사진을 불러오지 못했습니다: ${failed.join(', ')}`);
        return;
      }
      const first = targets[0];
      const title = `${site.name} · ${activeVault.title}`;
      const text = `${site.name} · ${activeVault.title} · ${shortDate(first.date, '.')} · ${photoLocation(first)}${files.length > 1 ? ` (${files.length}장)` : ''}`;
      const outcome = await invokeWebShare(files, title, text);
      if (!alive.current) return;
      if (outcome === 'shared') {
        setReadyShare(null);
        setMessage(failed.length ? `${files.length}장을 공유했습니다 · 불러오지 못한 사진: ${failed.join(', ')}` : `${files.length}장을 공유했습니다.`);
      } else if (outcome === 'needs_gesture') {
        setReadyShare({ key: scopeKey, files, title, text });
        setMessage('공유 준비 완료 · 공유 열기 버튼을 한 번 더 눌러주세요.');
      } else if (outcome === 'unsupported') {
        setMessage('이 기기에서는 선택한 용량·장수를 한 번에 공유할 수 없습니다. ZIP 내려받기를 이용해주세요.');
      } else {
        setMessage('');
      }
    } catch {
      if (alive.current) setMessage('공유 창을 열지 못했습니다. 내려받기를 이용해주세요.');
    } finally {
      lock.current = false;
      if (alive.current) setDownloading(false);
    }
  }

  function selectZipNaming(mode: PhotoZipNamingMode): void {
    setZipNaming(mode);
    writePhotoZipNaming(mode);
  }

  async function runZipDownload(
    targets: SitePhoto[],
    vaultTitle: string,
    options?: { month?: string; naming?: PhotoZipNamingMode },
  ): Promise<void> {
    if (!targets.length || lock.current) return;
    lock.current = true;
    setDownloading(true);
    try {
      const { downloaded, failed } = await downloadPhotoZip(
        targets,
        site.name,
        vaultTitle,
        (count, phase) => {
          if (!alive.current) return;
          setMessage(phase === 'zip' ? `${count}장 ZIP 묶는 중` : `${Math.min(count, targets.length)} / ${targets.length}장 준비 중`);
        },
        { ...options, naming: options?.naming ?? zipNaming },
      );
      if (alive.current) {
        setMessage(
          !downloaded
            ? `사진을 내려받지 못했습니다: ${failed.join(', ')}`
            : failed.length
              ? `${downloaded}장을 ZIP으로 받음 · 받지 못한 사진: ${failed.join(', ')}`
              : `${downloaded}장을 ZIP 파일로 내려받았습니다.`,
        );
      }
    } finally {
      lock.current = false;
      if (alive.current) setDownloading(false);
    }
  }

  function openZipDialog(): void {
    if (!ownLive.length) return;
    if ((month || filter) && filtered.length > 0) setZipScope('filtered');
    else if (live.length > 0) setZipScope('vault');
    else setZipScope('all');
  }

  async function downloadSelected(): Promise<void> {
    const targets = selectedPhotos;
    if (!targets.length || lock.current) return;
    if (shouldZipPhotos(targets.length)) {
      await runZipDownload(targets, activeVault.title);
      return;
    }
    lock.current = true;
    setDownloading(true);
    try {
      const failed = await downloadPhotoFiles(targets, i => setMessage(`${i + 1} / ${targets.length}장 내려받는 중`));
      if (alive.current) {
        setMessage(
          failed.length
            ? `${targets.length - failed.length}장 받음 · 받지 못한 사진: ${failed.join(', ')}`
            : `${targets.length}장을 내려받았습니다.`,
        );
      }
    } finally {
      lock.current = false;
      if (alive.current) setDownloading(false);
    }
  }

  const zipScopeTargets = zipScope === 'filtered' ? filtered : zipScope === 'vault' ? live : zipScope === 'all' ? ownLive : [];
  const zipOrderedTargets = zipScope ? sortPhotosForZip(zipScopeTargets) : [];
  const zipVaultTitle = zipScope === 'all' && activeVaultCount > 1 ? '전 사진함' : activeVault.title;
  const zipMonthOption = zipScope === 'filtered' && month ? { month } : undefined;
  const zipFilename = zipOrderedTargets.length
    ? buildPhotoZipFilename(site.name, zipVaultTitle, zipOrderedTargets, zipMonthOption)
    : '';
  const zipPreview = zipScope
    ? buildPhotoZipTreePreview(uniqueZipTreePaths(zipOrderedTargets.map(toZipTreeInput), zipNaming), 12)
    : null;
  const zipOriginalSample = zipOrderedTargets[0]?.name || 'IMG_0912.jpg';
  const zipStructuredSample = zipOrderedTargets.length
    ? uniqueZipTreePaths([toZipTreeInput(zipOrderedTargets[0])], 'structured')[0]?.split('/').pop() || '261125_101동_5F_01.jpg'
    : '261125_101동_5F_01.jpg';
  const zipSubLabel = zipScope === 'filtered'
    ? [month ? `${month.slice(2, 4)}년 ${Number(month.slice(5))}월` : '', filter].filter(Boolean).join(' · ')
    : zipScope === 'vault'
      ? activeVault.title
      : zipScope === 'all'
        ? `${activeVaultCount}개 사진함`
        : '';

  const bulkShareKey = `bulk:${selectedPhotos.map(p => p.id).join(',')}:${zipNaming}`;
  const viewerShareKey = view ? `viewer:${view.id}:${zipNaming}` : '';
  const canBulkShare = canSharePhotos && selectedPhotos.length > 0 && selectedPhotos.length <= PHOTO_SHARE_MAX_FILES;
  const storageInfo = usage ? storageUsageLabel(usage.bytes) : null;

  return (
    <div className="site-photos">
      <nav className="photo-vault-nav" aria-label="사진 구분 선택">
        <div className="photo-vault-tabs">
          {PHOTO_VAULTS.map(v => (
            <button
              key={v.id}
              type="button"
              className={`photo-vault-tab ${vault === v.id ? 'is-active' : ''}`}
              aria-current={vault === v.id ? 'page' : undefined}
              title={v.desc}
              onClick={() => selectVault(v.id)}
            >
              <span>{v.title}</span>
              <span className="photo-vault-count">{vaultCounts[v.id] || 0}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`photo-vault-guide-btn ${guideOpen ? 'is-open' : ''}`}
          aria-expanded={guideOpen}
          onClick={() => setGuideOpen(o => !o)}
        >
          구분 안내
        </button>
      </nav>

      {guideOpen && (
        <section className="photo-vault-guide" aria-label="사진 구분 안내">
          <div className="photo-vault-guide-head">
            <strong>사진 구분별 촬영·보관 기준 (행을 클릭하면 해당 사진함으로 이동합니다)</strong>
            <button type="button" className="ui-button" onClick={() => setGuideOpen(false)}>닫기</button>
          </div>
          <div className="photo-vault-guide-wrap">
            <table className="photo-vault-guide-table">
              <thead>
                <tr>
                  <th scope="col">사진함</th>
                  <th scope="col">담는 사진 내용</th>
                  <th scope="col">실무 활용처</th>
                </tr>
              </thead>
              <tbody>
                {PHOTO_VAULTS.map(v => (
                  <tr
                    key={v.id}
                    className={vault === v.id ? 'is-current' : undefined}
                    onClick={() => {
                      selectVault(v.id);
                      setGuideOpen(false);
                    }}
                  >
                    <td><strong>{v.title}</strong></td>
                    <td>{v.desc}</td>
                    <td>{v.usage}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section
        className="photo-panel photo-upload photo-vault-panel"
        style={{ '--vault-accent': activeVault.accent } as React.CSSProperties}
      >
        <div>
          <div className="photo-title-row">
            <h2 className="ui-page-title">{activeVault.title} 사진</h2>
            <span className="photo-vault-badge">
              <span className="photo-vault-badge-dot" aria-hidden="true" />
              {vault === 'alform' ? '기본 사진함' : '전용 사진함'}
            </span>
            {late && (
              <span
                className="photo-archive-late"
                role="status"
                title={`가장 오래된 사진 ${uploadedAt(late.oldest)}에 올림. 보관은 매일 저녁 7시와 사무실 PC에 로그인할 때 실행됩니다.`}
              >
                원본 보관 {late.days}일째 밀림 · {late.count}장 대기
                <span className="photo-archive-late-hint"> · 사무실 PC·SSD 확인</span>
              </span>
            )}
          </div>
          <p className="photo-vault-desc">{activeVault.desc}</p>
          <div className="photo-fields">
            <label>
              <span>촬영일<span className="photo-required" aria-hidden="true">*</span></span>
              <input
                ref={fieldRefs.date}
                aria-label="촬영일"
                aria-required="true"
                value={date}
                onChange={e => { setDate(e.target.value); setUploadError(null); }}
                placeholder="26.10.26"
                disabled={photoBusy || loading}
                {...fieldError('date')}
              />
            </label>
            <label>
              <span>동·구역<span className="photo-required" aria-hidden="true">*</span></span>
              <input
                ref={fieldRefs.building}
                aria-label="동·구역"
                aria-required="true"
                value={building}
                onChange={e => { setBuilding(e.target.value); setUploadError(null); }}
                placeholder="예: 101동"
                disabled={photoBusy || loading}
                list="photo-buildings"
                {...fieldError('building')}
              />
            </label>
            <label>
              <span>{activeVault.floorLabel}<span className="photo-required" aria-hidden="true">*</span></span>
              <input
                ref={fieldRefs.floor}
                aria-label="층"
                aria-required="true"
                value={floor}
                onChange={e => { setFloor(e.target.value); setUploadError(null); }}
                placeholder={activeVault.floorPlaceholder}
                disabled={photoBusy || loading}
                {...fieldError('floor')}
              />
            </label>
            {activeVault.extraField && (
              <label>
                <span>{activeVault.extraField.label}<span className="photo-required" aria-hidden="true">*</span></span>
                <select
                  aria-label={activeVault.extraField.label}
                  value={detail || activeVault.extraField.options[0]}
                  disabled={photoBusy || loading}
                  onChange={e => setDetail(e.target.value)}
                >
                  {activeVault.extraField.options.map(opt => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {uploadError && (
            <p id="photo-upload-error" className="photo-upload-error" role="alert">
              {uploadError.text}
            </p>
          )}
          <datalist id="photo-buildings">
            {Array.from(new Set(own.filter(p => !p.deletedAt).map(p => p.building))).map(b => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </div>

        <div
          className={`photo-drop ${over ? 'is-over' : ''}`}
          onDragOver={e => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={e => {
            e.preventDefault();
            setOver(false);
            void attach(Array.from(e.dataTransfer.files));
          }}
        >
          <strong>
            <span className="photo-drop-pointer">{activeVault.title} 사진을 끌어다 놓거나 Ctrl+V로 붙여넣으세요</span>
            <span className="photo-drop-touch">{activeVault.title} 사진을 찍거나 골라서 올리세요</span>
          </strong>
          <input
            ref={input}
            id="site-photo-files"
            className="photo-file-input"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            disabled={photoBusy || !ready || blocked}
            onChange={e => void attach(Array.from(e.target.files || []))}
          />
          <input
            ref={cameraInput}
            id="site-photo-camera"
            className="photo-file-input"
            type="file"
            accept="image/*"
            capture="environment"
            disabled={photoBusy || !ready || blocked}
            onChange={e => void attach(Array.from(e.target.files || []))}
          />
          <div className="photo-upload-actions">
            <button
              type="button"
              className="ui-button ui-primary photo-camera-button"
              disabled={photoBusy || !ready || blocked}
              onClick={() => { if (uploadInputsValid()) cameraInput.current?.click(); }}
            >
              사진 촬영
            </button>
            <button
              type="button"
              className="ui-button ui-primary"
              disabled={photoBusy || !ready || blocked}
              onClick={() => { if (uploadInputsValid()) input.current?.click(); }}
            >
              사진 선택
            </button>
          </div>
          <p className="ui-note">JPG · PNG · WebP / 한 장당 20MB 이하</p>
        </div>

        {uploadProgress && (
          <div className="photo-upload-progress" role="status" aria-live="polite">
            <span className="photo-upload-progress-text">
              {uploadProgress.done} / {uploadProgress.total}장 저장 중
            </span>
            <span className="photo-upload-progress-track" aria-hidden="true">
              <i style={{ width: `${Math.round((uploadProgress.done / Math.max(1, uploadProgress.total)) * 100)}%` }} />
            </span>
          </div>
        )}
        {failedUploads.length > 0 && !photoBusy && (
          <div className="photo-retry-bar" role="alert">
            <div className="photo-retry-head">
              <div className="photo-retry-info">
                <span className="photo-retry-badge">미전송 {failedUploads.length}장 대기</span>
                {networkState === 'offline' && <span className="photo-retry-net is-offline">오프라인</span>}
                {networkState === 'reconnected' && <span className="photo-retry-net is-online">온라인 연결 복구됨</span>}
              </div>
              <div className="photo-retry-actions">
                <button
                  type="button"
                  className="ui-button ui-primary photo-retry-run"
                  disabled={blocked || photoBusy || networkState === 'offline'}
                  onClick={() => {
                    const retryTarget = failedUploads;
                    void retryQueuedUploads(retryTarget);
                  }}
                >
                  미전송 {failedUploads.length}장 이어 올리기
                </button>
                <button
                  type="button"
                  className="ui-button photo-retry-dismiss"
                  onClick={handleClearQueued}
                >
                  전체 비우기
                </button>
              </div>
            </div>
            <ul className="photo-retry-list">
              {failedUploads.map(item => (
                <li key={item.id} className="photo-retry-item">
                  <div className="photo-retry-item-main">
                    <div className="photo-retry-item-top">
                      <span className="photo-retry-name">{item.file.name}</span>
                      <span className="photo-retry-meta">
                        {formatQueueSize(item.file.size)} · {shortDate(item.meta.iso)} {item.meta.building} {item.meta.floor}
                      </span>
                    </div>
                    <span className="photo-retry-err">{item.error}</span>
                  </div>
                  <button
                    type="button"
                    className="ui-button photo-retry-remove"
                    aria-label={`${item.file.name} 대기열에서 제외`}
                    onClick={() => handleRemoveQueued(item.id)}
                  >
                    제외
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="photo-status ui-note" role="status">
          {message || (cloudStorageEnabled() ? '' : '사진은 이 브라우저에 저장됩니다. 기존 자료 백업에는 사진이 포함되지 않습니다.')}
        </p>
        {!ready && !loading && (
          <button type="button" className="ui-button" onClick={() => window.location.reload()}>
            다시 불러오기
          </button>
        )}
      </section>

      <section className="photo-panel">
        <div className="photo-list-header">
          <div className="photo-list-summary">
            <div className="photo-heading">
              <h2 className="ui-section-title">
                등록한 {activeVault.title} 사진 <span className="photo-count-pill">{live.length}장</span>
              </h2>
              {storageInfo && (
                <span
                  className={`photo-storage is-${storageInfo.level}`}
                  title="모든 현장 사진을 합친 값입니다. Neon Free 요금제 Object Storage 한도 5GB 기준입니다."
                >
                  <span>{storageInfo.text}</span>
                  <span className="photo-storage-bar" aria-hidden="true">
                    <i style={{ width: `${storageInfo.percent}%` }} />
                  </span>
                  <span>{storageInfo.percent}%</span>
                </span>
              )}
            </div>
            {deleted.length > 0 && (
              <button
                className="ui-button"
                disabled={blocked || photoBusy}
                onClick={() => void remove(deleted, false)}
              >
                최근 삭제 취소 ({deleted.length}장
                {cloudStorageEnabled() && deleted[0].deletedAt ? ` · ${photoPurgeLabel(deleted[0].deletedAt)} 완전 삭제` : ''})
              </button>
            )}
          </div>

          <div className="photo-filters">
            <label>
              조회 월
              <select value={month} onChange={e => changeMonth(e.target.value)}>
                <option value="">전체 기간</option>
                {months.map(m => (
                  <option key={m} value={m}>{m.slice(2, 4)}년 {Number(m.slice(5))}월</option>
                ))}
              </select>
            </label>
            <label>
              동·구역
              <select
                value={filter}
                onChange={e => {
                  setFilter(e.target.value);
                  setDay('');
                  setSelected([]);
                }}
              >
                <option value="">전체 동·구역</option>
                {Array.from(new Set(live.map(p => p.building))).sort().map(b => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </label>
            {hasPhotoFilters && (
              <button
                type="button"
                className="ui-button photo-filter-reset"
                onClick={resetPhotoFilters}
              >
                필터 초기화
              </button>
            )}
            <div className="photo-filters-tail">
              <span className="ui-note">{dayCount}일 · {filtered.length}장</span>
              <button
                type="button"
                className="ui-button photo-zip-open-btn"
                disabled={photoBusy || loading || !ownLive.length}
                onClick={openZipDialog}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                <span>{downloading ? 'ZIP 준비 중…' : 'ZIP 내려받기'}</span>
              </button>
            </div>
          </div>
        </div>

        {!groups.length && (
          <div className="photo-empty-guide">
            <strong>등록한 {activeVault.title} 사진이 없습니다.</strong>
          </div>
        )}

        {groups.map(g => {
          const expanded = day === g.key || day === g.date;
          return (
            <React.Fragment key={g.key}>
              <div className="photo-date-row" data-expanded={expanded || undefined}>
                <strong>{shortDate(g.date, '.')}</strong>
                <span>{Array.from(new Set(g.photos.map(photoLocation))).join(' · ')}</span>
                <span>{g.photos.length}장</span>
                <button
                  className="ui-button"
                  aria-label={`${shortDate(g.date, '.')} ${g.building} 사진 보기`}
                  aria-expanded={expanded}
                  onClick={() => {
                    const nextDay = day === g.key ? '' : g.key;
                    if (nextDay) {
                      void prefetchPhotoThumbnails?.(g.photos);
                      void (prefetchPhotoViewerUrls ?? prefetchPhotoOriginals)?.(g.photos);
                    }
                    setDay(nextDay);
                    setSelected([]);
                    setBulkError('');
                  }}
                >
                  {expanded ? '접기' : '보기'}
                </button>
              </div>

              {expanded && (
                <>
                  <form className="photo-bulk-tools" onSubmit={saveSelected}>
                    <div className="photo-bulk-selection">
                      <strong>{selectedPhotos.length}장 선택</strong>
                      <button
                        type="button"
                        className="ui-button"
                        disabled={photoBusy || blocked}
                        aria-pressed={allDisplayedSelected}
                        onClick={() => setSelected(allDisplayedSelected ? [] : dayPhotos.map(p => p.id))}
                      >
                        모두 선택
                      </button>
                      {canBulkShare && (
                        <button
                          type="button"
                          className="ui-button photo-share-btn"
                          disabled={photoBusy || blocked}
                          onClick={() => void sharePhotos(selectedPhotos, bulkShareKey)}
                        >
                          {readyShare?.key === bulkShareKey ? '공유 열기' : '공유'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="ui-button"
                        disabled={photoBusy || blocked || !selectedPhotos.length}
                        title="5장 이상 선택하면 ZIP 파일 1개로 묶어 내려받습니다."
                        onClick={() => void downloadSelected()}
                      >
                        {shouldZipPhotos(selectedPhotos.length) ? 'ZIP 내려받기' : '내려받기'}
                      </button>
                      <button
                        type="button"
                        className="ui-button photo-delete"
                        disabled={photoBusy || blocked || !selectedPhotos.length}
                        onClick={() => void remove(selectedPhotos, true)}
                      >
                        삭제
                      </button>
                    </div>

                    {selectedPhotos.length > 0 && (
                      <>
                        <label>
                          변경할 동·구역
                          <input
                            aria-label="일괄 수정할 동·구역"
                            required
                            value={bulkBuilding}
                            disabled={photoBusy}
                            onChange={e => setBulkBuilding(e.target.value)}
                            placeholder="예: 101동"
                          />
                        </label>
                        <label>
                          변경할 {activeVault.floorLabel}
                          <input
                            aria-label="일괄 수정할 층"
                            required
                            value={bulkFloor}
                            disabled={photoBusy}
                            onChange={e => setBulkFloor(e.target.value)}
                            placeholder={activeVault.floorPlaceholder}
                          />
                        </label>
                        {activeVault.extraField && (
                          <label>
                            변경할 {activeVault.extraField.label}
                            <select
                              aria-label={`일괄 수정할 ${activeVault.extraField.label}`}
                              value={bulkDetail || activeVault.extraField.options[0]}
                              disabled={photoBusy}
                              onChange={e => setBulkDetail(e.target.value)}
                            >
                              {activeVault.extraField.options.map(opt => (
                                <option key={opt} value={opt}>{opt}</option>
                              ))}
                            </select>
                          </label>
                        )}
                        <button type="submit" className="ui-button ui-primary" disabled={photoBusy || blocked}>
                          {busy ? '저장 중' : '수정'}
                        </button>
                      </>
                    )}
                    {bulkError && <p role="alert">{bulkError}</p>}
                    <p className="photo-bulk-hint">
                      사진마다 파일 하나씩 내려받습니다. 처음 한 번은 브라우저가 여러 파일 다운로드를 허용할지 물을 수 있습니다.
                    </p>
                  </form>

                  <div className="photo-grid">
                    {dayPhotos.map(p => (
                      <article className={`photo-card ${selected.includes(p.id) ? 'is-selected' : ''}`} key={p.id}>
                        <label className="photo-select">
                          <input
                            type="checkbox"
                            aria-label={`${p.name} 선택`}
                            checked={selected.includes(p.id)}
                            disabled={photoBusy || blocked}
                            onChange={e =>
                              setSelected(ids => (e.target.checked ? [...ids, p.id] : ids.filter(id => id !== p.id)))
                            }
                          />
                          선택
                        </label>
                        <PhotoImage
                          photo={p}
                          onOpen={() => {
                            resetViewerZoom();
                            setViewId(p.id);
                          }}
                        />
                        <div className="photo-info">
                          <strong>{photoLocation(p)}</strong>
                          {p.detail && (
                            <span className={`photo-detail-pill is-${detailTone(p.detail)}`}>{p.detail}</span>
                          )}
                          <p className="photo-filename" title={p.name}>{p.name}</p>
                          {archiveChip(p)}
                          <div className="photo-card-actions">
                            <PhotoLocationEditor
                              photo={p}
                              extraField={activeVault.extraField}
                              blocked={blocked || photoBusy}
                              onSaving={setLocationSaving}
                              onSaved={async () => {
                                const rows = await listPhotos(site.id);
                                if (alive.current) {
                                  setPhotos(rows);
                                  setFilter('');
                                  setMessage('사진 정보를 수정했습니다.');
                                }
                              }}
                            />
                            <button
                              className="ui-button photo-delete"
                              disabled={blocked || photoBusy}
                              aria-label={`${p.name} 삭제`}
                              onClick={() => void remove([p], true)}
                            >
                              삭제
                            </button>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                </>
              )}
            </React.Fragment>
          );
        })}
      </section>

      <dialog
        className="photo-viewer"
        aria-labelledby="photo-viewer-title"
        ref={dialog}
        onKeyDown={handleViewerKeyDown}
        onClose={() => {
          setViewId('');
          resetViewerZoom();
        }}
        onPointerDown={e => {
          outsideDown.current = e.button === 0 && e.target === e.currentTarget && outside(e);
        }}
        onPointerCancel={() => {
          outsideDown.current = false;
        }}
        onClick={e => {
          if (outsideDown.current && e.target === e.currentTarget && outside(e)) {
            dialog.current?.close();
          }
          outsideDown.current = false;
        }}
      >
        {view && (
          <>
            <div className="photo-viewer-heading">
              <div>
                <h2 id="photo-viewer-title">{view.name}</h2>
                <p>
                  {activeVault.title} · {shortDate(view.date, '.')} · {photoLocation(view)}
                  {view.detail ? ` · ${view.detail}` : ''}
                </p>
                {viewArchive && <p className="photo-archive-path">원본: {viewArchive.path}</p>}
              </div>
              <button className="ui-button" autoFocus onClick={() => dialog.current?.close()}>닫기</button>
            </div>
            <div
              ref={wellRef}
              className={`photo-well${isViewerZoomed ? ' is-zoom' : ''}${viewerDragging ? ' is-dragging' : ''}`}
              onPointerDown={handleViewerPointerDown}
              onPointerMove={handleViewerPointerMove}
              onPointerUp={handleViewerPointerUp}
              onPointerCancel={handleViewerPointerUp}
              onDoubleClick={e => toggleViewerZoomAt(e.clientX, e.clientY, 2.5)}
              onTouchStart={handleViewerTouchStart}
              onTouchMove={handleViewerTouchMove}
              onTouchEnd={handleViewerTouchEnd}
            >
              <div
                className="photo-well-stage"
                style={{ transform: `translate3d(${viewerZoom.x}px, ${viewerZoom.y}px, 0) scale(${viewerZoom.scale})` }}
              >
                <PhotoImage
                  key={view.id}
                  photo={view}
                  original
                  zoom={zoom}
                  onToggleZoom={() => toggleViewerZoomAt(undefined, undefined, 2)}
                />
              </div>
              {isViewerZoomed && (
                <span className="photo-zoom-badge" aria-live="polite">
                  {Math.round(viewerZoom.scale * 100)}%
                </span>
              )}
            </div>
            <div className="photo-viewer-footer">
              <div className="photo-viewer-meta">
                <span>{viewIndex + 1} / {dayPhotos.length}</span>
                {readyShare?.key === viewerShareKey && <span className="photo-share-ready">공유 준비됨</span>}
                <div className="photo-zoom-controls" role="group" aria-label="사진 배율 조절">
                  <button
                    type="button"
                    className="ui-button photo-zoom-btn"
                    aria-label="축소"
                    disabled={viewerZoom.scale <= VIEWER_MIN_ZOOM}
                    onClick={() => stepViewerZoom(-0.5)}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="ui-button photo-zoom-btn photo-zoom-pct"
                    aria-label="배율 100% 맞춤"
                    onClick={resetViewerZoom}
                  >
                    {Math.round(viewerZoom.scale * 100)}%
                  </button>
                  <button
                    type="button"
                    className="ui-button photo-zoom-btn"
                    aria-label="확대"
                    disabled={viewerZoom.scale >= VIEWER_MAX_ZOOM}
                    onClick={() => stepViewerZoom(0.5)}
                  >
                    +
                  </button>
                </div>
              </div>
              <div className="photo-viewer-actions">
                <button
                  className="ui-button"
                  disabled={viewIndex === 0}
                  onClick={() => stepViewer(-1)}
                >
                  이전
                </button>
                <button
                  className="ui-button"
                  disabled={viewIndex === dayPhotos.length - 1}
                  onClick={() => stepViewer(1)}
                >
                  다음
                </button>
                <button className="ui-button" onClick={() => toggleViewerZoomAt(undefined, undefined, 2)}>
                  {isViewerZoomed ? '맞춤 보기' : '확대'}
                </button>
                {canSharePhotos && (
                  <button
                    type="button"
                    className="ui-button photo-share-btn"
                    disabled={photoBusy}
                    onClick={() => void sharePhotos([view], viewerShareKey)}
                  >
                    {readyShare?.key === viewerShareKey ? '공유 열기' : downloading ? '준비 중…' : '공유'}
                  </button>
                )}
                <button className="ui-button" onClick={() => void download()}>내려받기</button>
              </div>
            </div>
          </>
        )}
      </dialog>

      <dialog
        ref={zipDialog}
        className="photo-zip-dialog"
        aria-labelledby="photo-zip-title"
        onClose={() => setZipScope(null)}
        onPointerDown={e => { zipOutsideDown.current = e.target === zipDialog.current && outside(e); }}
        onClick={e => {
          if (zipOutsideDown.current && e.target === zipDialog.current && outside(e)) {
            zipDialog.current?.close();
          }
          zipOutsideDown.current = false;
        }}
      >
        {zipScope && zipPreview && (
          <div className="photo-zip-shell">
            <div className="photo-zip-head">
              <div>
                <h2 id="photo-zip-title">사진 ZIP 내려받기</h2>
                <p>{site.name}{zipSubLabel ? ` · ${zipSubLabel}` : ''}</p>
              </div>
              <button
                type="button"
                className="ui-button photo-zip-close"
                aria-label="닫기"
                onClick={() => zipDialog.current?.close()}
              >
                ×
              </button>
            </div>

            <div className="photo-zip-body">
              <div>
                <span className="photo-zip-label">대상 범위</span>
                <div className="photo-zip-scopes" role="radiogroup" aria-label="ZIP 내려받기 범위">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={zipScope === 'filtered'}
                    className={`photo-zip-scope-btn${zipScope === 'filtered' ? ' is-active' : ''}`}
                    disabled={!filtered.length}
                    onClick={() => setZipScope('filtered')}
                  >
                    <strong>현재 조회</strong>
                    <span>{filtered.length}장</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={zipScope === 'vault'}
                    className={`photo-zip-scope-btn${zipScope === 'vault' ? ' is-active' : ''}`}
                    disabled={!live.length}
                    onClick={() => setZipScope('vault')}
                  >
                    <strong>현재 사진함 전체</strong>
                    <span>{live.length}장</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={zipScope === 'all'}
                    className={`photo-zip-scope-btn${zipScope === 'all' ? ' is-active' : ''}`}
                    disabled={!ownLive.length}
                    onClick={() => setZipScope('all')}
                  >
                    <strong>이 현장 전 사진함</strong>
                    <span>{activeVaultCount}개 · {ownLive.length}장</span>
                  </button>
                </div>
              </div>

              <div>
                <span className="photo-zip-label">파일명</span>
                <div className="photo-zip-naming" role="radiogroup" aria-label="ZIP 파일명 형식">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={zipNaming === 'original'}
                    className={`photo-zip-naming-btn${zipNaming === 'original' ? ' is-active' : ''}`}
                    onClick={() => selectZipNaming('original')}
                  >
                    <strong>원본 파일명</strong>
                    <span className="photo-zip-naming-code" title={zipOriginalSample}>{zipOriginalSample}</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={zipNaming === 'structured'}
                    className={`photo-zip-naming-btn${zipNaming === 'structured' ? ' is-active' : ''}`}
                    onClick={() => selectZipNaming('structured')}
                  >
                    <strong>날짜_동_층_순번</strong>
                    <span className="photo-zip-naming-code" title={zipStructuredSample}>{zipStructuredSample}</span>
                  </button>
                </div>
              </div>

              <div className="photo-zip-tree-box">
                <div className="photo-zip-tree-bar">
                  <span className="photo-zip-filename" title={zipFilename}>{zipFilename}</span>
                  <span className="photo-zip-treemeta">폴더 {zipPreview.dirCount}개 · 총 {zipPreview.totalCount}장</span>
                </div>
                <ul className="photo-zip-tree-list" aria-label="ZIP 폴더 구조 미리보기">
                  {zipPreview.lines.map((line, index) => (
                    <li
                      key={`${line.type}-${line.depth}-${index}`}
                      className={`photo-zip-tree-row is-${line.type}`}
                      style={{ paddingInlineStart: `${line.depth * 16}px` }}
                    >
                      {line.type === 'dir' && <span className="photo-zip-ico-dir" aria-hidden="true">▸</span>}
                      {line.type === 'file' && <span className="photo-zip-ico-file" aria-hidden="true">·</span>}
                      <span>{line.text}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="photo-zip-foot">
              <span className="photo-zip-stat">총 <strong>{zipOrderedTargets.length}장</strong> · 무압축 원본 ZIP</span>
              <div className="photo-zip-actions">
                <button
                  type="button"
                  className="ui-button photo-zip-cancel-btn"
                  onClick={() => zipDialog.current?.close()}
                >
                  취소
                </button>
                <button
                  type="button"
                  className="ui-button ui-primary photo-zip-run-btn"
                  disabled={!zipOrderedTargets.length || photoBusy}
                  onClick={() => {
                    const nextTargets = zipOrderedTargets;
                    const nextTitle = zipVaultTitle;
                    const nextMonth = zipMonthOption;
                    const nextNaming = zipNaming;
                    setZipScope(null);
                    void runZipDownload(nextTargets, nextTitle, { ...nextMonth, naming: nextNaming });
                  }}
                >
                  {zipOrderedTargets.length}장 ZIP 내려받기
                </button>
              </div>
            </div>
          </div>
        )}
      </dialog>

      {pendingDuplicate && (
        <PhotoDuplicateModal
          plan={pendingDuplicate.plan}
          onUploadFresh={() => {
            const current = pendingDuplicate;
            setPendingDuplicate(null);
            void uploadBatch(current.plan.freshFiles, current, current.plan.duplicates.length);
          }}
          onUploadAll={() => {
            const current = pendingDuplicate;
            setPendingDuplicate(null);
            void uploadBatch(current.files, current, 0);
          }}
          onCancel={() => {
            setPendingDuplicate(null);
            setMessage('사진 올리기를 취소했습니다.');
          }}
        />
      )}
    </div>
  );
}
