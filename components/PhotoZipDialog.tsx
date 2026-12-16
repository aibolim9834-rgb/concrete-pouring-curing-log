'use client';

import React from 'react';
import { PhotoZipNamingMode, PhotoZipTreePreview } from '@/lib/photo-zip';

export type PhotoZipScope = 'filtered' | 'vault' | 'all';

export interface PhotoZipDialogProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  outsideDownRef: React.MutableRefObject<boolean>;
  isOutside: (e: React.PointerEvent<HTMLDialogElement> | React.MouseEvent<HTMLDialogElement>) => boolean;
  siteName: string;
  zipScope: PhotoZipScope | null;
  zipSubLabel: string;
  zipPreview: PhotoZipTreePreview | null;
  zipFilename: string;
  zipNaming: PhotoZipNamingMode;
  zipOriginalSample: string;
  zipStructuredSample: string;
  filteredCount: number;
  liveCount: number;
  ownLiveCount: number;
  activeVaultCount: number;
  targetCount: number;
  photoBusy: boolean;
  onClose: () => void;
  onSelectScope: (scope: PhotoZipScope) => void;
  onSelectNaming: (mode: PhotoZipNamingMode) => void;
  onConfirmDownload: () => void;
}

/** 사진 ZIP 내려받기 모달 JSX를 반환한다(가상 트리 테스트의 <dialog> 직접 탐색 호환 유지). */
export function renderPhotoZipDialog(props: PhotoZipDialogProps): React.ReactElement {
  const {
    dialogRef,
    outsideDownRef,
    isOutside,
    siteName,
    zipScope,
    zipSubLabel,
    zipPreview,
    zipFilename,
    zipNaming,
    zipOriginalSample,
    zipStructuredSample,
    filteredCount,
    liveCount,
    ownLiveCount,
    activeVaultCount,
    targetCount,
    photoBusy,
    onClose,
    onSelectScope,
    onSelectNaming,
    onConfirmDownload,
  } = props;

  return (
    <dialog
      ref={dialogRef}
      className="photo-zip-dialog"
      aria-labelledby="photo-zip-title"
      onClose={onClose}
      onPointerDown={e => { outsideDownRef.current = e.target === dialogRef.current && isOutside(e); }}
      onClick={e => {
        if (outsideDownRef.current && e.target === dialogRef.current && isOutside(e)) {
          dialogRef.current?.close();
        }
        outsideDownRef.current = false;
      }}
    >
      {zipScope && zipPreview && (
        <div className="photo-zip-shell">
          <div className="photo-zip-head">
            <div>
              <h2 id="photo-zip-title">사진 ZIP 내려받기</h2>
              <p>{siteName}{zipSubLabel ? ` · ${zipSubLabel}` : ''}</p>
            </div>
            <button
              type="button"
              className="ui-button photo-zip-close"
              aria-label="닫기"
              onClick={() => dialogRef.current?.close()}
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
                  disabled={!filteredCount}
                  onClick={() => onSelectScope('filtered')}
                >
                  <strong>현재 조회</strong>
                  <span>{filteredCount}장</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={zipScope === 'vault'}
                  className={`photo-zip-scope-btn${zipScope === 'vault' ? ' is-active' : ''}`}
                  disabled={!liveCount}
                  onClick={() => onSelectScope('vault')}
                >
                  <strong>현재 사진함 전체</strong>
                  <span>{liveCount}장</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={zipScope === 'all'}
                  className={`photo-zip-scope-btn${zipScope === 'all' ? ' is-active' : ''}`}
                  disabled={!ownLiveCount}
                  onClick={() => onSelectScope('all')}
                >
                  <strong>이 현장 전 사진함</strong>
                  <span>{activeVaultCount}개 · {ownLiveCount}장</span>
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
                  onClick={() => onSelectNaming('original')}
                >
                  <strong>원본 파일명</strong>
                  <span className="photo-zip-naming-code" title={zipOriginalSample}>{zipOriginalSample}</span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={zipNaming === 'structured'}
                  className={`photo-zip-naming-btn${zipNaming === 'structured' ? ' is-active' : ''}`}
                  onClick={() => onSelectNaming('structured')}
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
            <span className="photo-zip-stat">총 <strong>{targetCount}장</strong> · 무압축 원본 ZIP</span>
            <div className="photo-zip-actions">
              <button
                type="button"
                className="ui-button photo-zip-cancel-btn"
                onClick={() => dialogRef.current?.close()}
              >
                취소
              </button>
              <button
                type="button"
                className="ui-button ui-primary photo-zip-run-btn"
                disabled={!targetCount || photoBusy}
                onClick={onConfirmDownload}
              >
                {targetCount}장 ZIP 내려받기
              </button>
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
