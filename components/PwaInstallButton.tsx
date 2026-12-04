'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import { Modal } from './Modal';
import {
  BeforeInstallPromptEvent,
  installButtonLabel,
  isStandaloneDisplay,
  PwaInstallMode,
  resolveInstallMode,
} from '@/lib/pwa-install';

export interface PwaInstallState {
  mode: PwaInstallMode;
  label: string;
  busy: boolean;
  guideOpen: boolean;
  triggerInstall: () => Promise<void>;
  closeGuide: () => void;
}

function readMode(hasPrompt: boolean, installed: boolean): PwaInstallMode {
  if (typeof window === 'undefined' || installed) return 'hidden';
  return resolveInstallMode({
    standalone: isStandaloneDisplay(window as unknown as { matchMedia?: (q: string) => { matches: boolean }; navigator?: { standalone?: boolean } }),
    hasPrompt,
    userAgent: window.navigator.userAgent || '',
    maxTouchPoints: window.navigator.maxTouchPoints || 0,
  });
}

export function usePwaInstall(): PwaInstallState {
  const promptRef = useRef<BeforeInstallPromptEvent | null>(null);
  const [hasPrompt, setHasPrompt] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    if (typeof window === 'undefined') return;

    // 캐시 없는 최소 서비스 워커를 등록해 PC·안드로이드 설치 이벤트를 안정적으로 활성화한다.
    if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost')) {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        /* 서비스 워커 미지원·차단 환경에서는 Manifest 기본 동작으로 유지한다. */
      });
    }

    const onBeforeInstall = (event: Event): void => {
      event.preventDefault();
      promptRef.current = event as BeforeInstallPromptEvent;
      setHasPrompt(true);
    };
    const onAppInstalled = (): void => {
      promptRef.current = null;
      setHasPrompt(false);
      setInstalled(true);
      setGuideOpen(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    const media = typeof window.matchMedia === 'function' ? window.matchMedia('(display-mode: standalone)') : null;
    const onDisplayChange = (): void => {
      if (media?.matches) setInstalled(true);
    };
    media?.addEventListener?.('change', onDisplayChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
      media?.removeEventListener?.('change', onDisplayChange);
    };
  }, []);

  const mode: PwaInstallMode = mounted ? readMode(hasPrompt, installed) : 'hidden';

  const triggerInstall = useCallback(async (): Promise<void> => {
    if (mode === 'ios' || mode === 'kakao') {
      setGuideOpen(true);
      return;
    }
    const deferred = promptRef.current;
    if (mode !== 'prompt' || !deferred || busy) return;
    setBusy(true);
    try {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      if (choice.outcome === 'accepted') {
        promptRef.current = null;
        setHasPrompt(false);
        setInstalled(true);
      }
    } catch {
      /* 브라우저가 설치 창을 취소하거나 닫은 경우 현재 상태를 유지한다. */
    } finally {
      setBusy(false);
    }
  }, [mode, busy]);

  const closeGuide = useCallback((): void => setGuideOpen(false), []);

  return {
    mode,
    label: installButtonLabel(mode),
    busy,
    guideOpen,
    triggerInstall,
    closeGuide,
  };
}

export function PwaInstallButton({
  state,
  slot,
}: {
  state: PwaInstallState;
  slot: 'pc' | 'mobile';
}): React.ReactNode {
  if (state.mode === 'hidden') return null;
  return (
    <button
      type="button"
      className={`app-install-btn is-${slot}`}
      disabled={state.busy}
      onClick={() => void state.triggerInstall()}
      title={state.mode === 'ios' ? '아이폰 홈 화면에 추가 방법 보기' : '바탕화면·홈 화면에 앱 설치'}
    >
      <Download aria-hidden="true" />
      <span>{state.label}</span>
    </button>
  );
}

export function PwaInstallGuideModal({ state }: { state: PwaInstallState }): React.ReactNode {
  if (!state.guideOpen || (state.mode !== 'ios' && state.mode !== 'kakao')) return null;
  const isIos = state.mode === 'ios';
  return (
    <Modal onClose={state.closeGuide} labelledBy="pwa-install-guide-title">
      <div className="pwa-guide-dialog">
        <div className="pwa-guide-head">
          <h2 id="pwa-install-guide-title" className="ui-section-title">
            {isIos ? '아이폰 홈 화면에 추가' : '외부 브라우저에서 설치해 주세요'}
          </h2>
          <button type="button" className="ui-button" onClick={state.closeGuide} aria-label="설치 안내 닫기">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <div className="pwa-guide-body">
          {!isIos && (
            <p className="pwa-guide-lead">카카오톡 안에서는 앱 설치·홈 화면 추가가 제한됩니다.</p>
          )}
          <ol className="pwa-guide-steps">
            {isIos ? (
              <>
                <li>
                  <span className="pwa-guide-num">1</span>
                  <span>Safari 화면 맨 아래의 <strong>공유 버튼(□↑)</strong>을 누르세요.</span>
                </li>
                <li>
                  <span className="pwa-guide-num">2</span>
                  <span>메뉴를 살짝 올려 <strong>홈 화면에 추가</strong>를 누른 뒤 오른쪽 위 <strong>추가</strong>를 누르면 완료됩니다.</span>
                </li>
              </>
            ) : (
              <>
                <li>
                  <span className="pwa-guide-num">1</span>
                  <span>화면 오른쪽 아래 <strong>⋯</strong> 버튼을 누르세요.</span>
                </li>
                <li>
                  <span className="pwa-guide-num">2</span>
                  <span><strong>다른 브라우저로 열기</strong>(Chrome 또는 Safari)로 연 뒤 상단 <strong>앱 설치</strong>를 눌러 주세요.</span>
                </li>
              </>
            )}
          </ol>
        </div>
        <div className="pwa-guide-actions">
          <button type="button" className="ui-button ui-primary" onClick={state.closeGuide}>
            확인
          </button>
        </div>
      </div>
    </Modal>
  );
}
