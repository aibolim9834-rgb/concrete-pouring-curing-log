'use client';

import React from 'react';
import { PHOTO_VAULTS, PhotoCategory } from '@/lib/photo-vaults';

export interface PhotoVaultGuideProps {
  currentVault: PhotoCategory;
  onSelectVault: (vault: PhotoCategory) => void;
  onClose: () => void;
}

/** 8종 사진함 구분 안내 표 JSX를 반환한다(가상 트리 테스트 직접 탐색 호환 유지). */
export function renderPhotoVaultGuide({
  currentVault,
  onSelectVault,
  onClose,
}: PhotoVaultGuideProps): React.ReactElement {
  return (
    <section className="photo-vault-guide" aria-label="사진 구분 안내">
      <div className="photo-vault-guide-head">
        <strong>사진 구분별 촬영·보관 기준 (행을 클릭하면 해당 사진함으로 이동합니다)</strong>
        <button type="button" className="ui-button" onClick={onClose}>닫기</button>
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
                className={currentVault === v.id ? 'is-current' : undefined}
                onClick={() => {
                  onSelectVault(v.id);
                  onClose();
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
  );
}
