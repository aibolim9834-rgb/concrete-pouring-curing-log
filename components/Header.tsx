'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Site } from '@/lib/types';
import { Building2, ChevronLeft, ChevronRight, Database } from 'lucide-react';
import { PwaInstallButton, PwaInstallGuideModal, usePwaInstall } from './PwaInstallButton';

export type AppPage = 'logs' | 'progress' | 'progress3d' | 'photos';
// One tab per page, in the same place on every page; the current one is marked with aria-current.
const PAGES: [AppPage, string, string, string][] = [
  ['logs', '01', '타설일지', '/'],
  ['progress', '02', '타설현황', '/progress'],
  ['progress3d', '03', '3D보기', '/3d'],
  ['photos', '04', '알폼핀 체결 사진', '/photos'],
];
const SIDEBAR_KEY = 'cp_sidebar_collapsed';

interface HeaderProps {
  sites: Site[];
  selectedSiteId: string;
  onSelectSite: (siteId: string) => void;
  onOpenAddSite: () => void;
  onOpenHome: () => void;
  isSupabase: boolean;
  loading?: boolean;
  current: AppPage;
  // Leaving a page goes through its own checks (unsaved photo work, a selected site).
  onNavigate: (page: AppPage) => void;
  // 탭 호버·포커스·터치 시 다음 탭의 라우트·청크·API를 선행 준비한다.
  onPrefetch?: (page: AppPage) => void;
}

export const Header: React.FC<HeaderProps> = ({
  sites,
  selectedSiteId,
  onSelectSite,
  onOpenAddSite,
  onOpenHome,
  isSupabase,
  loading = false,
  current,
  onNavigate,
  onPrefetch,
}) => {
  const pwaInstall = usePwaInstall();
  const headerRef = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return typeof localStorage !== 'undefined' && localStorage.getItem(SIDEBAR_KEY) === '1'; }
    catch { return false; }
  });

  // PC 사이드바 접힘 상태를 루트 클래스에 반영하고, 표 플로팅 헤더가 바뀐 폭을 다시 계산하도록 알린다.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('is-sidebar-collapsed', collapsed);
    try { localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0'); } catch { /* ignore */ }
    const frame = requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); });
    return () => cancelAnimationFrame(frame);
  }, [collapsed]);

  // PC(>=761px)에서는 좌측 사이드바가 본문 위에 겹치지 않으므로 --app-header-height를 0px로 두고,
  // 모바일/좁은 화면에서 상단 sticky 헤더로 동작할 때만 실제 높이를 동기화한다.
  useEffect(() => {
    const header = headerRef.current;
    if (!header || typeof window === 'undefined') return;
    const sync = (): void => {
      const isSidebar = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 761px)').matches;
      const height = !isSidebar && getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0;
      document.documentElement.style.setProperty('--app-header-height', `${height}px`);
    };
    sync();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    observer?.observe(header);
    window.addEventListener('resize', sync);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, []);

  const statusText = loading ? '연결 확인 중' : isSupabase ? '서버에 저장' : '이 기기에만 저장';
  const statusTitle = loading
    ? '서버 연결 상태를 확인하고 있습니다.'
    : isSupabase
      ? '일지·현황·사진이 서버에 저장되어 다른 기기에서도 보입니다.'
      : '이 브라우저에만 저장됩니다. 다른 기기에서는 보이지 않습니다.';
  const statusDotClass = loading ? 'is-loading' : isSupabase ? 'is-ok' : 'is-warn';

  return (
    <header ref={headerRef} data-collapsed={collapsed || undefined} className="app-shell-header bg-slate-900 border-b border-slate-800 text-white sticky top-0 z-30 shadow-md">
      <div className="app-header-inner max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-3.5">
        <div className="app-header-layout">

          {/* Title and Site Picker */}
          <div className="app-header-identity">
            <img className="bolim-logo" src="/bolim-logo.png" width="42" height="30" alt="보림토건" />
            <div className="app-header-copy">
              <div className="app-header-title-row">
                <h1 className="text-lg font-bold text-slate-100 tracking-tight">
                  <button type="button" className="app-home-button" onClick={onOpenHome} title="타설일지 첫 화면으로 이동">골조 타설 · 현장 관리</button>
                </h1>
                <span className={`app-header-status px-2 py-0.5 text-xs rounded-full font-medium flex items-center gap-1 border ${
                  loading
                    ? 'bg-slate-800 text-slate-300 border-slate-700'
                    : isSupabase
                      ? 'bg-emerald-950 text-emerald-300 border-emerald-800'
                      : 'bg-amber-950 text-amber-300 border-amber-800'
                }`} title={statusTitle}>
                  <Database className="w-3 h-3" aria-hidden="true" />
                  {statusText}
                </span>
                <PwaInstallButton state={pwaInstall} slot="mobile" />
              </div>

              {/* Site selector dropdown */}
              <div className="app-header-site-row">
                <Building2 className="app-header-site-label w-4 h-4 text-slate-400" />
                <span className="app-header-site-label text-xs text-slate-400 font-semibold">현장명</span>
                {sites.length > 0 ? (
                  <select id="site-selector" name="siteId" aria-label="현장 선택"
                    value={selectedSiteId}
                    onChange={(e) => onSelectSite(e.target.value)}
                    className="bg-slate-800 border border-slate-700 text-amber-300 text-xs rounded-md px-2.5 py-1 focus:outline-none focus:ring-2 focus:ring-amber-500 font-medium"
                  >
                    {sites.map((site) => (
                      <option key={site.id} value={site.id}>
                        {site.status === 'closed' ? '종료 · ' : ''}{site.name} {site.code ? `(${site.code})` : ''}
                      </option>
                    ))}
                  </select>
                ) : loading ? (
                  <span className="text-xs text-slate-300 bg-slate-800 border border-slate-700 px-2.5 py-1 rounded-md">
                    현장 불러오는 중…
                  </span>
                ) : (
                  <button
                    onClick={onOpenAddSite}
                    className="text-xs text-amber-400 bg-amber-950/60 border border-amber-800/80 px-2.5 py-1 rounded-md hover:bg-amber-900/60 transition"
                  >
                    + 첫 현장 등록하기
                  </button>
                )}
                <button
                  onClick={onOpenAddSite}
                  title="현장 추가 및 관리"
                  className="app-site-manage-btn text-xs text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2 py-1 rounded-[5px] flex items-center gap-1 transition"
                >
                  현장 관리
                </button>
              </div>
            </div>
            <button
              type="button"
              className="app-sidebar-toggle"
              aria-expanded={!collapsed}
              aria-label={collapsed ? '사이드바 펼치기' : '사이드바 접기'}
              title={collapsed ? '사이드바 펼치기' : '사이드바 접기'}
              onClick={() => setCollapsed(prev => !prev)}
            >
              {collapsed ? <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" /> : <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />}
            </button>
          </div>
        </div>

        <nav className="app-nav" aria-label="화면">
          <span className="app-nav-section-label" aria-hidden="true">현장 업무</span>
          {PAGES.map(([page, num, label, path]) => (
            <a key={page} href={selectedSiteId ? `${path}?site=${encodeURIComponent(selectedSiteId)}` : path}
              aria-current={current === page ? 'page' : undefined}
              title={label}
              onMouseEnter={() => { if (current !== page) onPrefetch?.(page); }}
              onFocus={() => { if (current !== page) onPrefetch?.(page); }}
              onTouchStart={() => { if (current !== page) onPrefetch?.(page); }}
              onClick={(e) => {
                // Ctrl/Shift/middle clicks open a new tab as links normally do.
                if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                if (current !== page) onNavigate(page);
              }}>
              <span className="app-nav-num" aria-hidden="true">{num}</span>
              <span className="app-nav-label">{label}</span>
            </a>
          ))}
        </nav>

        <div className="app-sidebar-footer">
          <span className={`app-sidebar-status ${statusDotClass}`} title={statusTitle}>
            <span className="app-status-dot" aria-hidden="true" />
            <span className="app-sidebar-status-text">{statusText}</span>
          </span>
          <PwaInstallButton state={pwaInstall} slot="pc" />
        </div>
      </div>
      <PwaInstallGuideModal state={pwaInstall} />
    </header>
  );
};
