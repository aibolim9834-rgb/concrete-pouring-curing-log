'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  cachePhotoViewerFromUrl,
  photoBlob,
  photoOriginalUrl,
  preloadPhotoOriginals,
  SitePhoto,
} from '@/lib/site-photos-cloud';

export interface PhotoImageProps {
  photo: SitePhoto;
  original?: boolean;
  onOpen?: () => void;
  zoom?: boolean;
  onToggleZoom?: () => void;
}

const HOVER_PRELOAD_DELAY_MS = 150;
const VIEWER_SPINNER_DELAY_MS = 150;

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
  const [showSpinner, setShowSpinner] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const photoRef = useRef(photo);
  photoRef.current = photo;
  const activeRef = useRef(false);
  const errorRetriedRef = useRef(false);
  const revokeOriginalRef = useRef('');
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spinnerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSpinnerTimer = (): void => {
    if (spinnerTimerRef.current !== null) {
      clearTimeout(spinnerTimerRef.current);
      spinnerTimerRef.current = null;
    }
  };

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
    clearSpinnerTimer();
    setUrl('');
    setOriginalLoaded(false);
    setShowSpinner(false);
    setFailed(false);
    if (original) {
      spinnerTimerRef.current = setTimeout(() => {
        spinnerTimerRef.current = null;
        if (active) setShowSpinner(true);
      }, VIEWER_SPINNER_DELAY_MS);
    }
    startPhotoLoad(photoRef.current, original, {
      isActive: () => active,
      onOriginal: (nextUrl, revoke) => {
        if (revoke) revokeOriginalRef.current = nextUrl;
        setUrl(nextUrl);
        if (revoke) {
          clearSpinnerTimer();
          setShowSpinner(false);
          setOriginalLoaded(true);
        }
      },
      onError: () => {
        clearSpinnerTimer();
        setShowSpinner(false);
        setFailed(true);
      },
    });
    return () => {
      active = false;
      activeRef.current = false;
      clearSpinnerTimer();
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
      clearSpinnerTimer();
      setShowSpinner(false);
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
          clearSpinnerTimer();
          setShowSpinner(false);
          setFailed(true);
          return;
        }
        if (revokeOriginalRef.current) {
          URL.revokeObjectURL(revokeOriginalRef.current);
          revokeOriginalRef.current = '';
        }
        if (res.revoke) revokeOriginalRef.current = res.url;
        setUrl(res.url);
        if (res.revoke) {
          clearSpinnerTimer();
          setShowSpinner(false);
          setOriginalLoaded(true);
        }
      })
      .catch(() => {
        if (activeRef.current) {
          clearSpinnerTimer();
          setShowSpinner(false);
          setFailed(true);
        }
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
  const readyClass = [zoomClass, original ? 'photo-well-ready' : undefined].filter(Boolean).join(' ') || undefined;
  if (!url) {
    if (!original) return <span>불러오는 중…</span>;
    return showSpinner ? <span className="photo-well-spinner" role="status" aria-label="사진 불러오는 중" /> : null;
  }
  return (
    <>
      {waitingOriginal && showSpinner && (
        <span className="photo-well-spinner" role="status" aria-label="사진 불러오는 중" />
      )}
      <img
        src={url}
        crossOrigin={original && /^https?:\/\//i.test(url) ? 'anonymous' : undefined}
        alt={waitingOriginal ? '' : photo.name}
        aria-hidden={waitingOriginal || undefined}
        draggable={false}
        loading={original ? 'eager' : 'lazy'}
        decoding="async"
        className={waitingOriginal ? 'photo-well-preload' : readyClass}
        title={waitingOriginal ? undefined : zoomTitle}
        onClick={waitingOriginal ? undefined : onToggleZoom}
        onLoad={original ? () => {
          clearSpinnerTimer();
          setShowSpinner(false);
          setOriginalLoaded(true);
          if (url && !revokeOriginalRef.current) {
            void cachePhotoViewerFromUrl?.(photoRef.current, url);
          }
        } : undefined}
        onError={original ? handleOriginalError : undefined}
      />
    </>
  );
}
