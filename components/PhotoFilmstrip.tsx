'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  photoBlob,
  preloadPhotoOriginals,
  readCachedPhotoThumbnailBlob,
  SitePhoto,
} from '@/lib/site-photos-cloud';

export interface PhotoFilmstripProps {
  photos: SitePhoto[];
  activeId: string;
  onSelect: (photoId: string) => void;
}

interface PhotoFilmThumbProps {
  photo: SitePhoto;
  index: number;
  active: boolean;
  buttonRef?: (el: HTMLButtonElement | null) => void;
  onSelect: (photoId: string) => void;
}

const FILM_HOVER_PRELOAD_DELAY_MS = 150;

function PhotoFilmThumb({ photo, index, active, buttonRef, onSelect }: PhotoFilmThumbProps): React.ReactElement {
  const [url, setUrl] = useState('');
  const photoRef = useRef(photo);
  photoRef.current = photo;
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelHover = (): void => {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const scheduleHover = (): void => {
    cancelHover();
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null;
      void preloadPhotoOriginals?.([photoRef.current]);
    }, FILM_HOVER_PRELOAD_DELAY_MS);
  };

  useEffect(() => {
    let alive = true;
    let objectUrl = '';
    const cached = typeof readCachedPhotoThumbnailBlob === 'function'
      ? readCachedPhotoThumbnailBlob(photoRef.current)
      : null;
    if (cached) {
      objectUrl = URL.createObjectURL(cached);
      setUrl(objectUrl);
    } else {
      photoBlob(photoRef.current, false)
        .then(blob => {
          if (!alive) return;
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        })
        .catch(() => { /* 필름스트립 썸네일 실패 시 번호 배지만 유지 */ });
    }
    return () => {
      alive = false;
      cancelHover();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photo.id, photo.siteId]);

  return (
    <button
      ref={buttonRef}
      type="button"
      className={`photo-film-item${active ? ' is-active' : ''}`}
      aria-label={`${index + 1}번 ${photo.name}`}
      aria-current={active ? 'true' : undefined}
      onClick={() => {
        cancelHover();
        onSelect(photo.id);
      }}
      onPointerEnter={e => {
        if (e.pointerType === 'mouse') scheduleHover();
      }}
      onPointerLeave={cancelHover}
      onTouchStart={() => {
        cancelHover();
        void preloadPhotoOriginals?.([photoRef.current]);
      }}
    >
      {url && <img src={url} alt="" loading="lazy" decoding="async" />}
      <span className="photo-film-num">{index + 1}</span>
    </button>
  );
}

/** 뷰어 하단에 현재 목록의 썸네일을 가로 띠로 표시해 원하는 사진으로 즉시 이동합니다. */
export function PhotoFilmstrip({ photos, activeId, onSelect }: PhotoFilmstripProps): React.ReactElement | null {
  const activeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const node = activeBtnRef.current;
    if (!node || typeof node.scrollIntoView !== 'function') return;
    const reduced = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
  }, [activeId]);

  if (photos.length <= 1) return null;

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>): void => {
    const el = e.currentTarget;
    if (el.scrollWidth <= el.clientWidth + 1 || e.deltaY === 0) return;
    el.scrollLeft += e.deltaY;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      className="photo-filmstrip"
      role="listbox"
      aria-label="현재 목록 사진 빠른 이동"
      onWheel={handleWheel}
    >
      {photos.map((photo, index) => {
        const isActive = photo.id === activeId;
        return (
          <PhotoFilmThumb
            key={photo.id}
            photo={photo}
            index={index}
            active={isActive}
            buttonRef={isActive ? el => { activeBtnRef.current = el; } : undefined}
            onSelect={onSelect}
          />
        );
      })}
    </div>
  );
}
