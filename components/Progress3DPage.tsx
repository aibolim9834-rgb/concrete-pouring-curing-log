'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Site } from '@/lib/types';
import { cloudStorageEnabled } from '@/lib/cloud-storage';
import { describeError, isPageLeaving, logEvent } from '@/lib/event-log';
import { fetchCloudProgress, isProgressMismatchError, loadProgress, ProgressSnapshot, readCachedProgress } from '@/lib/progress-storage';
import { hasSite3DSurroundings, loadSite3DSurroundings, prefetchSite3DLayout } from '@/lib/progress-3d';

const Progress3DModal = dynamic(
  () => import('./Progress3DModal').then(m => m.Progress3DModal),
  {
    ssr: false,
    loading: () => (
      <div className="p3d-page-state">
        <p className="ui-note" role="status">3D 화면을 준비하는 중입니다.</p>
      </div>
    ),
  },
);

const todayYmd = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export interface Progress3DPageProps {
  site: Site;
  onOpenProgress: () => void;
}

export function Progress3DPage({ site, onOpenProgress }: Progress3DPageProps): React.ReactElement {
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(() => (
    cloudStorageEnabled() && typeof readCachedProgress === 'function' ? readCachedProgress(site.id) : null
  ));
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const snapshotRef = useRef<ProgressSnapshot | null>(null);
  snapshotRef.current = snapshot;
  const lastSyncAtRef = useRef(0);
  const initialLoadingRef = useRef(false);

  const reload = useCallback((): void => {
    setError('');
    setReloadKey(k => k + 1);
  }, []);

  useEffect(() => {
    let active = true;
    const useCloud = cloudStorageEnabled();
    const cached = useCloud && typeof readCachedProgress === 'function' ? readCachedProgress(site.id) : null;
    if (cached) {
      setSnapshot(cached);
      setError('');
    } else {
      setSnapshot(null);
      setError('');
    }
    prefetchSite3DLayout(site.id);
    if (hasSite3DSurroundings(site.id)) {
      void loadSite3DSurroundings(site.id);
    }

    initialLoadingRef.current = true;
    lastSyncAtRef.current = Date.now();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    loadProgress(site.id, useCloud, controller?.signal)
      .then(value => {
        if (!active) return;
        initialLoadingRef.current = false;
        lastSyncAtRef.current = Date.now();
        if (cached && value.mode === cached.mode && value.revision === cached.revision) return;
        setSnapshot(value);
        setError('');
      })
      .catch(e => {
        if (!active || isPageLeaving() || (e instanceof Error && e.name === 'AbortError')) return;
        initialLoadingRef.current = false;
        lastSyncAtRef.current = Date.now();
        const d = describeError(e);
        logEvent({
          page: '3D보기',
          action: '타설현황 불러오기',
          outcome: isProgressMismatchError(e) ? 'warn' : 'error',
          siteId: site.id,
          message: d.message,
          code: d.code,
          detail: d.detail,
        });
        setError(e instanceof Error ? e.message : '타설현황을 불러오지 못했습니다. 다시 불러오기를 눌러주세요.');
      });

    const onStorage = (e: StorageEvent): void => {
      if (e.key === null || e.key === `cp_pouring_progress_v1:${site.id}`) {
        setReloadKey(k => k + 1);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      active = false;
      controller?.abort();
      initialLoadingRef.current = false;
      window.removeEventListener('storage', onStorage);
    };
  }, [site.id, reloadKey]);

  // 다른 창·탭에서 타설현황을 수정한 뒤 복귀하면 5초 간격으로 최신 revision을 조용히 확인해 반영한다.
  useEffect(() => {
    if (!cloudStorageEnabled()) return;
    let active = true;
    let returnController: AbortController | null = null;
    const refreshOnReturn = (): void => {
      if (window.document.visibilityState === 'hidden' || initialLoadingRef.current) return;
      const current = snapshotRef.current;
      if (!current || current.mode !== 'cloud') return;
      if (Date.now() - lastSyncAtRef.current < 5000) return;
      lastSyncAtRef.current = Date.now();
      returnController?.abort();
      returnController = typeof AbortController !== 'undefined' ? new AbortController() : null;
      void fetchCloudProgress(site.id, returnController?.signal)
        .then(latest => {
          if (!active || initialLoadingRef.current) return;
          const now = snapshotRef.current;
          if (!now || latest.revision <= now.revision) return;
          lastSyncAtRef.current = Date.now();
          setSnapshot(latest);
          setError('');
        })
        .catch(() => { /* 백그라운드 복귀 확인 실패는 무시한다. */ });
    };
    window.document.addEventListener('visibilitychange', refreshOnReturn);
    window.addEventListener('focus', refreshOnReturn);
    return () => {
      active = false;
      returnController?.abort();
      window.document.removeEventListener('visibilitychange', refreshOnReturn);
      window.removeEventListener('focus', refreshOnReturn);
    };
  }, [site.id]);

  if (error && !snapshot) {
    return (
      <div className="p3d-page-state">
        <div className="progress-error">
          <p role="alert">{error}</p>
          <button type="button" className="ui-button" onClick={reload}>다시 불러오기</button>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="p3d-page-state">
        <p className="ui-note" role="status">3D 현황을 불러오는 중입니다.</p>
      </div>
    );
  }

  if (snapshot.document.buildings.length === 0) {
    return (
      <div className="p3d-page-state">
        <div className="progress-empty">
          <h2 className="ui-page-title">등록된 동이 없습니다</h2>
          <button type="button" className="ui-button ui-primary" onClick={onOpenProgress}>타설현황에서 동 추가</button>
        </div>
      </div>
    );
  }

  return (
    <Progress3DModal
      site={site}
      buildings={snapshot.document.buildings}
      initialBasis={todayYmd()}
      embedded
    />
  );
}
