'use client';

import React, { useRef, useState } from 'react';
import { SitePhoto, updatePhotoLocation } from '@/lib/site-photos-cloud';
import { PhotoVaultExtraField } from '@/lib/photo-vaults';
import { tracked } from '@/lib/event-log';

export interface PhotoLocationEditorProps {
  photo: SitePhoto;
  extraField?: PhotoVaultExtraField | null;
  blocked: boolean;
  onSaved: () => Promise<void>;
  onSaving: (saving: boolean) => void;
}

export function PhotoLocationEditor({ photo, extraField, blocked, onSaved, onSaving }: PhotoLocationEditorProps) {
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
