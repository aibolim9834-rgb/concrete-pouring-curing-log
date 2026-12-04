'use client';

import React from 'react';
import { shortDate } from '@/lib/date-only';
import { photoCategoryOf, photoVaultOf } from '@/lib/photo-vaults';
import { DuplicatePhotoMatch, formatFileSize, PhotoDuplicatePlan } from '@/lib/photo-duplicate';
import { Modal } from './Modal';

interface PhotoDuplicateModalProps {
  plan: PhotoDuplicatePlan;
  onUploadFresh: () => void;
  onUploadAll: () => void;
  onCancel: () => void;
}

function existingLocationLabel(match: DuplicatePhotoMatch): string {
  if (match.kind === 'batch' || !match.existingPhoto) return '이번 선택 안에서 중복';
  const p = match.existingPhoto;
  const b = p.building.trim();
  const f = p.floor.trim();
  const place = `${/^\d+$/.test(b) ? `${b}동` : b} ${/^\d+$/.test(f) ? `${f}층` : f}`.trim();
  const vaultTitle = photoVaultOf(photoCategoryOf(p)).title;
  return `${shortDate(p.date, '.')} · ${place} · ${vaultTitle}`;
}

export function PhotoDuplicateModal({
  plan,
  onUploadFresh,
  onUploadAll,
  onCancel,
}: PhotoDuplicateModalProps): React.ReactNode {
  const dupCount = plan.duplicates.length;
  const freshCount = plan.freshFiles.length;
  const hasFresh = freshCount > 0;

  return (
    <Modal onClose={onCancel} labelledBy="photo-dup-title">
      <div className="photo-dup-dialog">
        <div className="photo-dup-head">
          <div className="photo-dup-head-left">
            <span className="photo-dup-badge">중복 감지</span>
            <h3 id="photo-dup-title">
              {hasFresh
                ? `이미 등록된 사진 ${dupCount}장을 찾았습니다`
                : `선택한 ${plan.totalCount}장 모두 이미 등록된 사진입니다`}
            </h3>
          </div>
          <button type="button" className="photo-dup-x" onClick={onCancel} aria-label="중복 안내 닫기">
            ×
          </button>
        </div>

        <div className="photo-dup-body">
          <p className="photo-dup-summary">
            {hasFresh ? (
              <>
                선택한 <strong>{plan.totalCount}장</strong> 중 <strong>{dupCount}장</strong>이 이미 올라가 있거나 같은 파일이 겹칩니다. 중복을 빼고 새 사진 <strong>{freshCount}장</strong>만 올릴까요?
              </>
            ) : (
              <>새로 올릴 사진이 없습니다. 이미 같은 원본이 이 현장에 등록되어 있습니다.</>
            )}
          </p>

          <ul className="photo-dup-list">
            {plan.duplicates.map((item, index) => (
              <li key={`${item.file.name}-${item.file.size}-${index}`} className="photo-dup-item">
                <div className="photo-dup-file">
                  <span className="photo-dup-name">{item.file.name}</span>
                  <span className="photo-dup-size">{formatFileSize(item.file.size)}</span>
                </div>
                <span className={`photo-dup-where ${item.kind === 'batch' ? 'is-batch' : ''}`}>
                  {existingLocationLabel(item)}
                </span>
              </li>
            ))}
          </ul>

          <p className="photo-dup-note">
            {plan.usedHash
              ? '원본 파일 내용(SHA-256)이 완전히 같은 사진만 중복으로 판정합니다. 최근 삭제된 사진은 제외됩니다.'
              : '파일 이름과 용량이 같은 사진을 중복으로 판정합니다. 최근 삭제된 사진은 제외됩니다.'}
          </p>
        </div>

        <div className="photo-dup-actions">
          <div className="photo-dup-actions-main">
            {hasFresh ? (
              <>
                <button type="button" className="ui-button ui-primary" onClick={onUploadFresh}>
                  중복 제외하고 {freshCount}장만 올리기
                </button>
                <button type="button" className="ui-button" onClick={onCancel}>
                  취소
                </button>
              </>
            ) : (
              <button type="button" className="ui-button ui-primary" onClick={onCancel}>
                취소
              </button>
            )}
          </div>
          <button type="button" className="photo-dup-ghost" onClick={onUploadAll}>
            그래도 {plan.totalCount}장 모두 올리기
          </button>
        </div>
      </div>
    </Modal>
  );
}
