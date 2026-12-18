'use client';

import React from 'react';
import { shortDate } from '@/lib/date-only';
import { SitePhoto } from '@/lib/site-photos-cloud';
import { photoLocation, VIEWER_MAX_ZOOM, VIEWER_MIN_ZOOM, ViewerZoomState } from '@/lib/photo-viewer';
import { PhotoFilmstrip } from './PhotoFilmstrip';

export interface PhotoViewerDialogProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  wellRef: React.RefObject<HTMLDivElement | null>;
  outsideDownRef: React.MutableRefObject<boolean>;
  isOutside: (e: React.PointerEvent<HTMLDialogElement> | React.MouseEvent<HTMLDialogElement>) => boolean;
  view: SitePhoto | undefined;
  photos: SitePhoto[];
  viewIndex: number;
  totalCount: number;
  vaultTitle: string;
  archivePath?: string;
  viewerZoom: ViewerZoomState;
  isViewerZoomed: boolean;
  viewerDragging: boolean;
  shareReady: boolean;
  canSharePhotos: boolean;
  photoBusy: boolean;
  downloading: boolean;
  imageNode: React.ReactNode;
  onKeyDown: (e: React.KeyboardEvent<HTMLDialogElement>) => void;
  onClose: () => void;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
  onDoubleClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  onTouchStart: (e: React.TouchEvent<HTMLDivElement>) => void;
  onTouchMove: (e: React.TouchEvent<HTMLDivElement>) => void;
  onTouchEnd: (e: React.TouchEvent<HTMLDivElement>) => void;
  onStepZoom: (delta: number) => void;
  onResetZoom: () => void;
  onToggleZoom: () => void;
  onStepViewer: (delta: -1 | 1) => void;
  onSelectPhoto: (photoId: string) => void;
  onShare: (photo: SitePhoto) => void;
  onDownload: () => void;
}

/** 사진 크게 보기 모달 JSX를 반환한다(가상 트리 테스트의 <dialog> 직접 탐색 호환 유지). */
export function renderPhotoViewerDialog(props: PhotoViewerDialogProps): React.ReactElement {
  const {
    dialogRef,
    wellRef,
    outsideDownRef,
    isOutside,
    view,
    photos,
    viewIndex,
    totalCount,
    vaultTitle,
    archivePath,
    viewerZoom,
    isViewerZoomed,
    viewerDragging,
    shareReady,
    canSharePhotos,
    photoBusy,
    downloading,
    imageNode,
    onKeyDown,
    onClose,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onDoubleClick,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    onStepZoom,
    onResetZoom,
    onToggleZoom,
    onStepViewer,
    onSelectPhoto,
    onShare,
    onDownload,
  } = props;

  return (
    <dialog
      className="photo-viewer"
      aria-labelledby="photo-viewer-title"
      ref={dialogRef}
      onKeyDown={onKeyDown}
      onClose={onClose}
      onPointerDown={e => {
        outsideDownRef.current = e.button === 0 && e.target === e.currentTarget && isOutside(e);
      }}
      onPointerCancel={() => {
        outsideDownRef.current = false;
      }}
      onClick={e => {
        if (outsideDownRef.current && e.target === e.currentTarget && isOutside(e)) {
          dialogRef.current?.close();
        }
        outsideDownRef.current = false;
      }}
    >
      {view && (
        <>
          <div className="photo-viewer-heading">
            <div>
              <h2 id="photo-viewer-title">{view.name}</h2>
              <p>
                {vaultTitle} · {shortDate(view.date, '.')} · {photoLocation(view)}
                {view.detail ? ` · ${view.detail}` : ''}
              </p>
              {archivePath && <p className="photo-archive-path" title={`원본: ${archivePath}`}>원본: {archivePath}</p>}
            </div>
            <button className="ui-button" autoFocus onClick={() => dialogRef.current?.close()}>닫기</button>
          </div>
          <div
            ref={wellRef}
            className={`photo-well${isViewerZoomed ? ' is-zoom' : ''}${viewerDragging ? ' is-dragging' : ''}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={onDoubleClick}
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
          >
            {totalCount > 1 && (
              <button
                type="button"
                className="photo-well-nav photo-well-prev"
                aria-label="이전 사진"
                disabled={viewIndex <= 0}
                onPointerDown={e => e.stopPropagation()}
                onDoubleClick={e => e.stopPropagation()}
                onTouchStart={e => e.stopPropagation()}
                onTouchMove={e => e.stopPropagation()}
                onTouchEnd={e => e.stopPropagation()}
                onClick={() => onStepViewer(-1)}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              </button>
            )}
            <div
              className="photo-well-stage"
              style={{ transform: `translate3d(${viewerZoom.x}px, ${viewerZoom.y}px, 0) scale(${viewerZoom.scale})` }}
            >
              {imageNode}
            </div>
            {totalCount > 1 && (
              <button
                type="button"
                className="photo-well-nav photo-well-next"
                aria-label="다음 사진"
                disabled={viewIndex >= totalCount - 1}
                onPointerDown={e => e.stopPropagation()}
                onDoubleClick={e => e.stopPropagation()}
                onTouchStart={e => e.stopPropagation()}
                onTouchMove={e => e.stopPropagation()}
                onTouchEnd={e => e.stopPropagation()}
                onClick={() => onStepViewer(1)}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </button>
            )}
            {isViewerZoomed && (
              <span className="photo-zoom-badge" aria-live="polite">
                {Math.round(viewerZoom.scale * 100)}%
              </span>
            )}
          </div>
          {photos.length > 1 && (
            <PhotoFilmstrip
              photos={photos}
              activeId={view.id}
              onSelect={onSelectPhoto}
            />
          )}
          <div className="photo-viewer-footer">
            <div className="photo-viewer-meta">
              <span>{viewIndex + 1} / {totalCount}</span>
              {shareReady && <span className="photo-share-ready">공유 준비됨</span>}
              <div className="photo-zoom-controls" role="group" aria-label="사진 배율 조절">
                <button
                  type="button"
                  className="ui-button photo-zoom-btn"
                  aria-label="축소"
                  disabled={viewerZoom.scale <= VIEWER_MIN_ZOOM}
                  onClick={() => onStepZoom(-0.5)}
                >
                  −
                </button>
                <button
                  type="button"
                  className="ui-button photo-zoom-btn photo-zoom-pct"
                  aria-label="배율 100% 맞춤"
                  onClick={onResetZoom}
                >
                  {Math.round(viewerZoom.scale * 100)}%
                </button>
                <button
                  type="button"
                  className="ui-button photo-zoom-btn"
                  aria-label="확대"
                  disabled={viewerZoom.scale >= VIEWER_MAX_ZOOM}
                  onClick={() => onStepZoom(0.5)}
                >
                  +
                </button>
              </div>
            </div>
            <div className="photo-viewer-actions">
              <button
                className="ui-button"
                disabled={viewIndex === 0}
                onClick={() => onStepViewer(-1)}
              >
                이전
              </button>
              <button
                className="ui-button"
                disabled={viewIndex === totalCount - 1}
                onClick={() => onStepViewer(1)}
              >
                다음
              </button>
              <button className="ui-button" onClick={onToggleZoom}>
                {isViewerZoomed ? '맞춤 보기' : '확대'}
              </button>
              {canSharePhotos && (
                <button
                  type="button"
                  className="ui-button photo-share-btn"
                  disabled={photoBusy}
                  onClick={() => onShare(view)}
                >
                  {shareReady ? '공유 열기' : downloading ? '준비 중…' : '공유'}
                </button>
              )}
              <button className="ui-button" onClick={onDownload}>내려받기</button>
            </div>
          </div>
        </>
      )}
    </dialog>
  );
}
