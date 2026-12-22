'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Site, PouringLog, PouringLogInput } from '@/lib/types';
import type { WeatherArea } from '@/lib/kma-area';
import { supabase, checkSupabaseHealth } from '@/lib/supabase';
import type { DbResult, TableRowMap } from '@/lib/neon-client';
import { dbError } from '@/lib/db-error';
import { describeError, isPageLeaving, logEvent, markPageLeaving, noteAction, resetPageLeaving, startEventLog, tracked } from '@/lib/event-log';
import { RequestTimeoutError, timed, WRITE_TIMEOUT_MESSAGE } from '@/lib/request-timeout';
import { Header, type AppPage } from '@/components/Header';
import { SiteModal } from '@/components/SiteModal';

import { archiveSite, assertNewSiteName, isClosedSite, listSiteArchives, pickerSites, removeLocalSite, restoreLocalSite, SiteArchive, sortSites } from '@/lib/site-archive';
import { downloadFile, progressId, validDate } from '@/lib/pouring-progress';
import { shortDate } from '@/lib/date-only';
import { readLocalData, writeLocalData, validateLogInput, filterLogs, emptyLogFilters, LogFilters, sortLogs, defaultLogSort, LogSort } from '@/lib/log-data';
import { askConfirm, ConfirmHost } from '@/components/ConfirmDialog';
import { nextSiteCode } from '@/lib/site-code';
import type { AuditUnifyField } from '@/lib/log-audit';
import { loadCloudLogData, readCloudLogTabCache, writeCloudLogTabCache } from '@/lib/cloud-log-data';
import { logWorkbookSheets } from '@/lib/log-export';
import { XLSX_TYPE, xlsxWorkbook } from '@/lib/xlsx';
import { normalizeWatering, normalizeProtection } from '@/lib/watering';
import { normalizeStrength } from '@/lib/strength';
import { normalizeRemicon } from '@/lib/remicon';
import { normalizeLogPunctuation } from '@/lib/comma-space';
import { normalizeFloor } from '@/lib/floor';
import { ReportOptions } from '@/lib/daily-report';
import { useTodayWeather, useWeatherWarnings } from '@/lib/use-site-weather';

// 탭별 본문과 인쇄·로컬 백업 화면을 동적 분리해 현재 열지 않은 탭의 JS 다운로드를 생략한다.
const SummaryCards = dynamic(() => import('@/components/SummaryCards').then(m => m.SummaryCards));
const RecordTable = dynamic(() => import('@/components/RecordTable').then(m => m.RecordTable), {
  loading: () => <p className="ui-note" role="status">일지를 불러오는 중입니다.</p>,
});
const PouringProgress = dynamic(() => import('@/components/PouringProgress').then(m => m.PouringProgress), {
  loading: () => <p className="ui-note" role="status">타설현황을 불러오는 중입니다.</p>,
});
const Progress3DPage = dynamic(() => import('@/components/Progress3DPage').then(m => m.Progress3DPage), {
  loading: () => <div className="p3d-page-state"><p className="ui-note" role="status">3D 화면을 불러오는 중입니다.</p></div>,
});
const SitePhotos = dynamic(() => import('@/components/SitePhotos').then(m => m.SitePhotos), {
  loading: () => <p className="ui-note" role="status">사진 화면을 불러오는 중입니다.</p>,
});
const PrintView = dynamic(() => import('@/components/PrintView').then(m => m.PrintView), {
  loading: () => <p className="ui-note" role="status">인쇄 화면을 준비하는 중입니다.</p>,
});
const BackupManager = dynamic(() => import('./BackupManager').then(m => m.BackupManager));

/** 현재 또는 이동 예정 탭의 동적 컴포넌트 청크를 API 응답 전에 병렬로 미리 내려받는다. */
function preloadViewChunks(view: AppPage): void {
  if (typeof window === 'undefined') return;
  if (view === 'logs') {
    void import('@/components/RecordTable').catch(() => {});
    void import('@/components/SummaryCards').catch(() => {});
  } else if (view === 'progress') {
    void import('@/components/PouringProgress').catch(() => {});
  } else if (view === 'progress3d') {
    void import('@/components/Progress3DPage').catch(() => {});
    void import('@/components/Progress3DModal').catch(() => {});
  } else if (view === 'photos') {
    void import('@/components/SitePhotos').catch(() => {});
  }
}

export function ConcreteApp({ initialView = 'logs' }: { initialView?: AppPage }) {
  // 작업 기록 (lib/event-log.ts): which screen an event came from.
  const appPage = initialView === 'progress'
    ? '타설현황'
    : initialView === 'progress3d'
      ? '3D보기'
      : initialView === 'photos'
        ? '사진'
        : '일지';
  const needLogs = initialView === 'logs';
  // 클라이언트 탭 전환 시 이전 화면에서 로드한 현장·일지 캐시가 있으면 즉시 복원하고 뒤에서 최신본을 동기화한다.
  const warmCache = typeof readCloudLogTabCache === 'function' ? readCloudLogTabCache() : null;
  const warmSites = warmCache ? sortSites(warmCache.sites) : [];
  const warmReady = Boolean(warmCache && warmSites.length > 0 && (!needLogs || warmCache.hasLogs));
  const pickSiteId = (list: Site[]): string => {
    let preferred: string | null = null;
    try {
      preferred = typeof window !== 'undefined'
        ? (new URLSearchParams(window.location.search).get('site') || localStorage.getItem('cp_selected_site'))
        : null;
    } catch {
      preferred = null;
    }
    return list.find(site => site.id === preferred)?.id || list.find(site => !isClosedSite(site))?.id || list[0]?.id || '';
  };
  const [sites, setSiteList] = useState<Site[]>(() => warmSites);
  // Every change to the list (load, add, rename, delete, restore) goes through here, so it stays in name order.
  const setSites = (update: Site[] | ((prev: Site[]) => Site[])) => setSiteList(prev => sortSites(typeof update === 'function' ? update(prev) : update));
  const [selectedSiteId, setSelectedSiteId] = useState<string>(() => (warmSites.length ? pickSiteId(warmSites) : ''));
  const [logs, setLogs] = useState<PouringLog[]>(() => (warmCache?.hasLogs ? warmCache.logs : []));
  
  const [isSiteModalOpen, setIsSiteModalOpen] = useState(false);
  const [isPrintViewOpen, setIsPrintViewOpen] = useState(false);
  
  const [isSupabase, setIsSupabase] = useState(() => Boolean(warmCache?.isSupabase));
  const [loading, setLoading] = useState(() => !warmReady);
  const [dataIssue, setDataIssue] = useState('');
  const [ready, setReady] = useState(() => warmReady);
  const [logBusy, setLogBusy] = useState(false);
  const [operationError, setOperationError] = useState('');
  const [notice, setNotice] = useState('');
  // Filters live only in this page's state, so a reload always starts from the whole site.
  const [filters, setFilters] = useState<LogFilters>(emptyLogFilters);

  const siteLock = useRef(false);
  const photoWorkPending = useRef(false);
  const logWorkPending = useRef(false);
  const progressWorkPending = useRef(false);
  const router = useRouter();
  // A timed-out insert may still have landed. Resending the same input reuses its id, so the retry meets 23505 and
  // adopts the stored row instead of adding a twin; any definite answer from the server forgets the id.
  const pendingInserts = useRef(new Map<string, string>());
  async function insertOnce<T extends 'pouring_logs' | 'sites'>(
    key: string,
    table: T,
    row: Record<string, unknown>,
  ): Promise<DbResult<TableRowMap[T]>> {
    const id = pendingInserts.current.get(key) ?? crypto.randomUUID();
    pendingInserts.current.set(key, id);
    try {
      let result: DbResult<TableRowMap[T]> = await timed(
        signal => supabase.from(table).insert({ ...row, id }).abortSignal(signal).select('*').single(),
        WRITE_TIMEOUT_MESSAGE,
      );
      if (result.error?.code === '23505') {
        const stored = await timed(
          signal => supabase.from(table).select('*').eq('id', id).abortSignal(signal).maybeSingle(),
          WRITE_TIMEOUT_MESSAGE,
        );
        if (stored.data) result = stored;
      }
      pendingInserts.current.delete(key);
      return result;
    } catch (e) {
      if (!(e instanceof RequestTimeoutError)) pendingInserts.current.delete(key);
      throw e;
    }
  }
  function canLeavePhotos() {
    if (photoWorkPending.current) { alert('사진 저장이 완료된 뒤 이동해주세요.'); return false; }
    if (siteLock.current || logWorkPending.current || progressWorkPending.current) { alert('편집 중인 내용을 저장하거나 취소한 뒤 이동해주세요.'); return false; }
    return true;
  }
  const [archives, setArchives] = useState<SiteArchive[]>([]);
  const [archiveError, setArchiveError] = useState('');
  const [logSort, setLogSort] = useState<LogSort>(defaultLogSort);
  function refreshArchives() {
    try { setArchives(listSiteArchives(localStorage)); setArchiveError(''); }
    catch { setArchiveError('보관된 현장을 불러오지 못했습니다. 저장 데이터는 유지됩니다.'); }
  }
  function openSiteManager() { if (!canLeavePhotos()) return; refreshArchives(); setIsSiteModalOpen(true); }

  const loadSeqRef = useRef(0);
  const reloadDataRef = useRef<() => void>(() => {});

  useEffect(() => {
    resetPageLeaving?.();
    startEventLog(); // once per load; later calls do nothing
    let active = true;
    async function initData(manual = false) {
      const seq = ++loadSeqRef.current;
      const startedAt = Date.now();
      const shouldCancel = (): boolean => !active || seq !== loadSeqRef.current || isPageLeaving();
      if (manual) {
        setLoading(true);
        setDataIssue('');
      }
      try {
        preloadViewChunks(initialView);
        const preferred = new URLSearchParams(window.location.search).get('site') || localStorage.getItem('cp_selected_site');
        const combinedCloud = typeof supabase.loadLogData === 'function';
        let healthy = combinedCloud;
        let loaded;
        if (combinedCloud) {
          // 타설현황·현장 사진 첫 진입/새로고침 시 sites 조회와 병렬로 본문 API를 선행 요청해 직렬 대기를 제거한다.
          if (!needLogs) supabase.prefetchView?.(initialView, preferred);
          loaded = await loadCloudLogData(needLogs ? undefined : { sitesOnly: true }, shouldCancel);
        } else {
          healthy = await checkSupabaseHealth();
          if (shouldCancel()) return;
          loaded = healthy ? await loadCloudLogData(needLogs ? undefined : { sitesOnly: true }, shouldCancel) : readLocalData(localStorage);
        }
        if (shouldCancel()) return;
        setIsSupabase(healthy);
        if (shouldCancel()) return;
        const loadedSites = sortSites(loaded.sites);
        // 사용자가 캐시 화면에서 이미 편집·저장을 시작했다면 백그라운드 응답이 입력을 덮어쓰지 않도록 건너뛴다.
        if (!siteLock.current && !logWorkPending.current) {
          setSites(loadedSites);
          if (needLogs) setLogs(loaded.logs);
          // A remembered 종료 site stays open (it was being viewed); otherwise start on the first 진행 site.
          setSelectedSiteId(loadedSites.find(site => site.id === preferred)?.id || loadedSites.find(site => !isClosedSite(site))?.id || loadedSites[0]?.id || '');
        }
        writeCloudLogTabCache?.({ sites: loadedSites, logs: loaded.logs, hasLogs: needLogs, isSupabase: healthy });
        setReady(true); setDataIssue('');
      } catch (e) {
        if (shouldCancel()) return;
        const d = describeError(e);
        logEvent({
          page: appPage,
          action: '자료 불러오기',
          outcome: 'error',
          target: needLogs ? 'log-data(full)' : 'log-data(sitesOnly)',
          message: d.message,
          code: d.code,
          detail: d.detail,
          durationMs: Date.now() - startedAt,
        });
        setDataIssue(`자료를 안전하게 불러오지 못해 입력을 중지했습니다. 원본은 덮어쓰지 않습니다. ${e instanceof Error ? e.message : ''}`);
      } finally { if (active && seq === loadSeqRef.current) setLoading(false); }
    }
    reloadDataRef.current = () => {
      if (siteLock.current || logWorkPending.current) return;
      void initData(true);
    };
    void initData(false);
    const changed = (event: StorageEvent) => {
      if (event.key === null || ['cp_sites','cp_logs'].includes(event.key)) setDataIssue('다른 화면에서 현장 또는 일지가 바뀌었습니다. 작성 중인 내용을 확인한 뒤 새로고침해주세요.');
    };
    window.addEventListener('storage', changed);
    return () => { active = false; window.removeEventListener('storage', changed); };
  }, [appPage, initialView, needLogs]);

  function assertWritable() {
    if (!ready || dataIssue) throw new Error(dataIssue || '자료를 불러온 뒤 다시 시도해주세요.');
  }

  useEffect(() => {
    if (!loading && ready && !dataIssue) {
      try {
        if (selectedSiteId) localStorage.setItem('cp_selected_site', selectedSiteId); else localStorage.removeItem('cp_selected_site');
        const url = new URL(window.location.href);
        if (selectedSiteId) url.searchParams.set('site', selectedSiteId); else url.searchParams.delete('site');
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      } catch { setOperationError('현장 선택 상태를 저장하지 못했습니다. 브라우저 저장 공간을 확인해주세요.'); }
    }
  }, [selectedSiteId, loading, ready, dataIssue]);

  const currentSite = sites.find((s) => s.id === selectedSiteId) || sites.find(s => !isClosedSite(s)) || sites[0];
  // 타설일지 화면에서만 오늘 날씨와 기상특보를 1회 조회해 요약 카드와 입력 도우미에 함께 전달한다.
  const weatherArea = initialView === 'logs' ? currentSite?.weather_area ?? null : null;
  const todayWeatherState = useTodayWeather(weatherArea?.nx, weatherArea?.ny);
  const weatherWarningsState = useWeatherWarnings(weatherArea?.code);
  // A 종료 site is shown read-only: viewing, printing and Excel export still work, every edit path is closed.
  const readOnly = isClosedSite(currentSite);
  const assertOpenSite = () => { if (readOnly) throw new Error('종료된 현장은 읽기 전용입니다. 고치려면 먼저 "다시 진행"으로 바꿔주세요.'); };
  const navigateTo = (url: string): void => {
    markPageLeaving();
    router.push(url);
  };
  const viewPath = (view: AppPage): string =>
    view === 'photos' ? '/photos' : view === 'progress3d' ? '/3d' : view === 'progress' ? '/progress' : '/';
  const prefetchedRoutesRef = useRef(new Set<string>());
  const prefetchViewRoute = (view: AppPage, siteId?: string): void => {
    const basePath = viewPath(view);
    const targetUrl = siteId ? `${basePath}?site=${encodeURIComponent(siteId)}` : basePath;
    if (typeof router.prefetch === 'function') {
      if (!prefetchedRoutesRef.current.has(basePath)) {
        prefetchedRoutesRef.current.add(basePath);
        router.prefetch(basePath);
      }
      if (targetUrl !== basePath && !prefetchedRoutesRef.current.has(targetUrl)) {
        prefetchedRoutesRef.current.add(targetUrl);
        router.prefetch(targetUrl);
      }
    }
  };
  // 현재 화면이 안정된 뒤 다른 탭의 정적 RSC 페이로드를 유휴 시점에 선행 캐시해 탭 전환 430ms 대기를 줄인다.
  useEffect(() => {
    if (loading || !ready || typeof window === 'undefined' || typeof router.prefetch !== 'function') return;
    const siteId = currentSite?.id || selectedSiteId || '';
    const others: AppPage[] = (['logs', 'progress', 'progress3d', 'photos'] as const).filter(v => v !== initialView);
    const run = (): void => {
      for (const view of others) {
        const basePath = viewPath(view);
        const targetUrl = siteId ? `${basePath}?site=${encodeURIComponent(siteId)}` : basePath;
        if (!prefetchedRoutesRef.current.has(basePath)) {
          prefetchedRoutesRef.current.add(basePath);
          router.prefetch(basePath);
        }
        if (targetUrl !== basePath && !prefetchedRoutesRef.current.has(targetUrl)) {
          prefetchedRoutesRef.current.add(targetUrl);
          router.prefetch(targetUrl);
        }
      }
    };
    const timer = setTimeout(run, 350);
    return () => clearTimeout(timer);
  }, [loading, ready, initialView, currentSite?.id, selectedSiteId, router]);
  const prefetchPage = (view: AppPage): void => {
    const siteId = currentSite?.id || selectedSiteId || '';
    prefetchViewRoute(view, siteId);
    preloadViewChunks(view);
    if (siteId && view !== 'logs') {
      supabase.prefetchView?.(view, siteId);
    }
    if (siteId && view === 'progress3d') {
      void import('@/lib/progress-3d').then(m => {
        m.prefetchSite3DLayout(siteId);
        if (m.hasSite3DSurroundings(siteId)) void m.loadSite3DSurroundings(siteId);
      }).catch(() => {});
    }
  };
  const openPage = (view: AppPage): void => {
    if (!canLeavePhotos()) return;
    const path = viewPath(view);
    // 현장 목록 초기 로딩 중에는 URL의 ?site= 값을 유지해 즉시 탭 이동을 허용한다.
    const urlSiteId = loading ? new URLSearchParams(window.location.search).get('site')?.trim() || '' : '';
    const siteId = currentSite?.id || urlSiteId;
    preloadViewChunks(view);
    if (!siteId) {
      if (loading) { navigateTo(path); return; }
      alert('현장을 먼저 선택하거나 추가해주세요.');
      return;
    }
    if (view !== 'logs') supabase.prefetchView?.(view, siteId);
    navigateTo(`${path}?site=${encodeURIComponent(siteId)}`);
  };

  // Logs filtered by selected site
  const siteLogs = useMemo(
    () => sortLogs(selectedSiteId ? logs.filter((log) => log.site_id === selectedSiteId) : [], logSort),
    [logs, selectedSiteId, logSort],
  );

  const viewedLogs = useMemo(() => filterLogs(siteLogs, filters), [siteLogs, filters]);
  // 타설 부위 현황 카드는 부위 필터만 제외한 기준으로 집계해, 특정 부위를 눌러도 다른 부위 칩으로 바로 전환할 수 있게 한다.
  const memberBaseLogs = useMemo(
    () => (filters.member ? filterLogs(siteLogs, { ...filters, member: '' }) : viewedLogs),
    [siteLogs, filters, viewedLogs],
  );
  // 인쇄 and 엑셀 always take what the table shows.
  const outputDescription = `조회 결과 · ${filters.from || '처음'} ~ ${filters.to || '마지막'}`;

  const prepareLogInput = (data: PouringLogInput, activeSiteId: string): PouringLogInput => {
    const FREE_TEXT_FIELDS = new Set(['building', 'floor', 'strength', 'remicon_company', 'curing_watering', 'curing_protection', 'remarks']);
    const trimmed = Object.fromEntries(
      Object.entries(data).map(([k, v]) => [k, typeof v === 'string' ? (FREE_TEXT_FIELDS.has(k) ? normalizeLogPunctuation(v.trim()) : v.trim()) : v]),
    ) as PouringLogInput;
    // A blank 타설물량 is allowed ("물량 미입력"); the DB column is numeric, so it is stored as null, not ''.
    const input = {
      ...trimmed,
      site_id: activeSiteId,
      building: trimmed.building.toUpperCase(),
      floor: normalizeFloor(trimmed.floor),
      strength: normalizeStrength(trimmed.strength),
      remicon_company: normalizeRemicon(trimmed.remicon_company),
      curing_watering: normalizeWatering(trimmed.curing_watering),
      curing_protection: normalizeProtection(trimmed.curing_protection),
      volume: trimmed.volume === '' || trimmed.volume === undefined ? null : trimmed.volume,
    };
    validateLogInput(input);
    return input;
  };

  const saveLog = async (data: PouringLogInput, id?: string): Promise<string> => {
    assertWritable(); assertOpenSite();
    if (siteLock.current) throw new Error('저장 중입니다. 잠시 후 다시 시도해주세요.');
    const activeSiteId = selectedSiteId;
    if (!sites.some(site => site.id === activeSiteId)) throw new Error('등록할 현장을 선택해주세요.');
    const input = prepareLogInput(data, activeSiteId);
    if (id && !siteLogs.some(log => log.id === id)) throw new Error('수정할 일지를 다시 선택해주세요.');
    siteLock.current = true; setLogBusy(true); setOperationError(''); setNotice('');
    try {
      let saved: PouringLog = { ...input, id: id || `log-${progressId()}` };
      if (isSupabase) {
        const result = id
          ? await timed(signal => supabase.from('pouring_logs').update(input).eq('id', id).eq('site_id', activeSiteId).abortSignal(signal).select('*').maybeSingle(), WRITE_TIMEOUT_MESSAGE)
          : await insertOnce(`log:${JSON.stringify(input)}`, 'pouring_logs', input);
        if (result.error || !result.data) throw dbError(result.error?.code === '22P02'
          ? '일지 저장에 실패했습니다. 입력은 유지됩니다. 서버가 읽지 못하는 값이 있으니 온도·물량 같은 숫자 칸을 확인해주세요.'
          : '일지 저장에 실패했습니다. 입력은 유지됩니다. 연결·권한 또는 다른 화면의 변경을 확인해주세요.', result.error, input);
        saved = { ...result.data, remicon_company: result.data.remicon_company ?? '', curing_watering: result.data.curing_watering ?? '', curing_protection: result.data.curing_protection ?? '' };
      }
      const nextLogs = id ? logs.map(log => log.id === id ? saved : log) : [saved, ...logs];
      if (!isSupabase) writeLocalData(localStorage, { sites, logs }, { sites, logs: nextLogs });
      writeCloudLogTabCache?.({ sites, logs: nextLogs, hasLogs: true, isSupabase });
      setLogs(nextLogs); setNotice('일지를 저장했습니다.');
      return saved.id;
    } catch (e) { setOperationError(e instanceof Error ? e.message : '저장에 실패했습니다.'); throw e; }
    finally { siteLock.current = false; setLogBusy(false); }
  };

  const bulkUnifyLogField = async (logIds: string[], field: AuditUnifyField, nextValue: string): Promise<number> => {
    assertWritable(); assertOpenSite();
    if (siteLock.current) throw new Error('저장 중입니다. 잠시 후 다시 시도해주세요.');
    const activeSiteId = selectedSiteId;
    if (!sites.some(site => site.id === activeSiteId)) throw new Error('현장을 먼저 선택해주세요.');
    const idSet = new Set(logIds);
    const targets = siteLogs.filter(log => idSet.has(log.id));
    if (targets.length === 0) return 0;

    const prepared = targets.map(log => {
      const draft: PouringLogInput = {
        site_id: log.site_id, category: log.category, date: log.date, building: log.building, floor: log.floor, member_type: log.member_type,
        min_temp: log.min_temp, max_temp: log.max_temp, weather: log.weather, remicon_company: log.remicon_company,
        strength: log.strength || '', volume: log.volume ?? '', curing_watering: log.curing_watering, curing_protection: log.curing_protection, remarks: log.remarks || '',
        [field]: nextValue,
      };
      return { id: log.id, input: prepareLogInput(draft, activeSiteId) };
    });

    siteLock.current = true; setLogBusy(true); setOperationError(''); setNotice('');
    const updatedMap = new Map<string, PouringLog>();
    try {
      if (!isSupabase) {
        for (const item of prepared) {
          updatedMap.set(item.id, { ...item.input, id: item.id });
        }
        const nextLogs = logs.map(log => updatedMap.get(log.id) ?? log);
        writeLocalData(localStorage, { sites, logs }, { sites, logs: nextLogs });
        writeCloudLogTabCache?.({ sites, logs: nextLogs, hasLogs: true, isSupabase });
        setLogs(nextLogs);
        setNotice(`${updatedMap.size}건의 표기를 통일했습니다.`);
        return updatedMap.size;
      }

      for (const item of prepared) {
        const result = await timed(signal => supabase.from('pouring_logs').update(item.input).eq('id', item.id).eq('site_id', activeSiteId).abortSignal(signal).select('*').maybeSingle(), WRITE_TIMEOUT_MESSAGE);
        if (result.error) {
          throw dbError(`표기 통일 중 오류가 발생했습니다 (${updatedMap.size}/${prepared.length}건 반영).`, result.error, item.input);
        }
        if (!result.data) {
          throw new Error(`다른 화면에서 변경되었거나 삭제된 일지가 있습니다 (${updatedMap.size}/${prepared.length}건 반영). 새로고침 후 확인해주세요.`);
        }
        updatedMap.set(item.id, {
          ...result.data,
          remicon_company: result.data.remicon_company ?? '',
          curing_watering: result.data.curing_watering ?? '',
          curing_protection: result.data.curing_protection ?? '',
        });
      }
      setNotice(`${updatedMap.size}건의 표기를 통일했습니다.`);
      return updatedMap.size;
    } catch (e) {
      setOperationError(e instanceof Error ? e.message : '표기 통일에 실패했습니다.');
      throw e;
    } finally {
      if (isSupabase && updatedMap.size > 0) {
        const nextLogs = logs.map(log => updatedMap.get(log.id) ?? log);
        writeCloudLogTabCache?.({ sites, logs: nextLogs, hasLogs: true, isSupabase });
        setLogs(nextLogs);
      }
      siteLock.current = false; setLogBusy(false);
    }
  };

  const handleBulkUnifyLogField = async (logIds: string[], field: AuditUnifyField, nextValue: string): Promise<void> => {
    await tracked(
      { page: appPage, action: '일지 표기 일괄 통일', siteId: selectedSiteId, target: `${field} · ${logIds.length}건` },
      () => bulkUnifyLogField(logIds, field, nextValue),
      count => `${field} · ${count}건`,
    );
  };
  // Identifiers only (ID, 일자, 동·층, 부위), never the values typed in.
  const logTarget = (data: Pick<PouringLogInput, 'date' | 'building' | 'floor' | 'member_type'>, id?: string) => `${id ?? '새 일지'} · ${data.date} ${data.building} ${data.floor} ${data.member_type}`.trim();
  const handleSaveLog = async (data: PouringLogInput, id?: string): Promise<void> => {
    await tracked({ page: appPage, action: id ? '일지 수정' : '일지 추가', siteId: selectedSiteId, target: logTarget(data, id) },
      () => saveLog(data, id), savedId => logTarget(data, savedId));
  };

  const handleDeleteLog = async (id: string, options?: { rethrow?: boolean }): Promise<boolean> => {
    let deleting: { at: number; target: string; siteId: string } | null = null;
    try {
      assertWritable(); assertOpenSite();
      if (siteLock.current) throw new Error('다른 작업을 처리 중입니다.');
      const target = siteLogs.find(log => log.id === id);
      if (!target) return false;
      if (!await askConfirm({ title: '일지 삭제', message: `${target.date} ${target.building} ${target.floor} 일지를 삭제하시겠습니까?`, confirmLabel: '삭제', danger: true })) return false;
      if (siteLock.current) throw new Error('다른 작업을 처리 중입니다.');
      siteLock.current = true; setLogBusy(true); setOperationError(''); setNotice('');
      deleting = { at: Date.now(), target: logTarget(target, id), siteId: target.site_id }; noteAction('일지 삭제');
      try {
        if (isSupabase) {
          const result = await timed(signal => supabase.from('pouring_logs').delete().eq('id', id).eq('site_id', target.site_id).abortSignal(signal).select('id').maybeSingle(), WRITE_TIMEOUT_MESSAGE);
          if (result.error) throw dbError('일지 삭제에 실패했습니다. 목록은 유지됩니다.', result.error);
          if (!result.data) throw new Error('이미 삭제되었거나 다른 화면에서 바뀐 일지입니다. 새로고침해 확인해주세요.');
        }
        const nextLogs = logs.filter(log => log.id !== id);
        if (!isSupabase) writeLocalData(localStorage, { sites, logs }, { sites, logs: nextLogs });
        writeCloudLogTabCache?.({ sites, logs: nextLogs, hasLogs: true, isSupabase });
        setLogs(nextLogs); setNotice('일지를 삭제했습니다.');
        logEvent({ page: appPage, action: '일지 삭제', outcome: 'ok', siteId: deleting.siteId, target: deleting.target, durationMs: Date.now() - deleting.at });
        return true;
      } finally { siteLock.current = false; setLogBusy(false); }
    } catch (e) {
      const d = describeError(e);
      logEvent({ page: appPage, action: '일지 삭제', outcome: d.unexpected ? 'error' : 'warn', siteId: deleting?.siteId ?? selectedSiteId, target: deleting?.target ?? id, message: d.message, code: d.code, detail: d.detail, durationMs: deleting ? Date.now() - deleting.at : undefined });
      setOperationError(e instanceof Error ? e.message : '삭제에 실패했습니다.');
      if (options?.rethrow) throw e;
      return false;
    }
  };

  // Site changes finish persistence before committing React state.
  const handleAddSite = (name: string, address = '', weather_area: WeatherArea | null = null) => tracked({ page: appPage, action: '현장 추가', target: name.trim() }, () => addSite(name, address, weather_area));
  const addSite = async (name: string, address = '', weather_area: WeatherArea | null = null) => {
    assertWritable();
    if (siteLock.current) throw new Error('현장 처리 중입니다. 잠시 후 다시 시도해주세요.');
    siteLock.current = true;
    try {
      assertNewSiteName(sites, name);
      const code = nextSiteCode([...sites, ...listSiteArchives(localStorage).map(archive => archive.site)]);
      if (!code) throw new Error('현장 코드 A0001~A9999를 모두 사용했습니다.');
      const newSite: Site = { id: `site-${progressId()}`, name: name.trim(), code, ...(address ? { address, weather_area } : {}) };
      if (isSupabase && supabase) {
        const row = { name: newSite.name, code, ...(address ? { address, weather_area } : {}) };
        const { data: inserted, error } = await insertOnce(`site:${newSite.name}:${code}`, 'sites', row);
        if (error || !inserted) throw dbError('현장 등록에 실패했습니다. 입력 내용은 유지됩니다. 연결과 권한을 확인해주세요.', error, row);
        newSite.id = inserted.id;
      } else {
        writeLocalData(localStorage, { sites, logs }, { sites: [...sites, newSite], logs });
      }
      const nextSites = sortSites([...sites, newSite]);
      writeCloudLogTabCache?.({ sites: nextSites, logs, hasLogs: needLogs, isSupabase });
      setSites(nextSites); setSelectedSiteId(newSite.id);
    } finally { siteLock.current = false; }
  };

  const handleRenameSite = (id: string, name: string) => tracked({ page: appPage, action: '현장명 수정', siteId: id, target: id }, () => renameSite(id, name));
  const renameSite = async (id: string, name: string) => {
    assertWritable();
    if (siteLock.current) throw new Error('현장 처리 중입니다. 잠시 후 다시 시도해주세요.');
    const target = sites.find(site => site.id === id);
    if (!target) throw new Error('이름을 바꿀 현장을 다시 선택해주세요.');
    const nextName = name.trim();
    if (nextName === target.name) return;
    assertNewSiteName(sites, nextName, id);
    siteLock.current = true;
    try {
      const renamed = sites.map(site => site.id === id ? { ...site, name: nextName } : site);
      if (isSupabase && supabase) {
        const { data, error } = await timed(signal => supabase.from('sites').update({ name: nextName }).eq('id', id).abortSignal(signal).select('id').maybeSingle(), WRITE_TIMEOUT_MESSAGE);
        if (error || !data) throw dbError('현장명 변경에 실패했습니다. 입력 내용은 유지됩니다. 연결과 권한을 확인해주세요.', error, { name: nextName });
      } else {
        writeLocalData(localStorage, { sites, logs }, { sites: renamed, logs });
      }
      writeCloudLogTabCache?.({ sites: sortSites(renamed), logs, hasLogs: needLogs, isSupabase });
      setSites(renamed);
    } finally { siteLock.current = false; }
  };

  // 현장 주소 and the 기상 위치 found from it (오늘 날씨 card). An empty address clears both.
  const handleSaveSiteAddress = (id: string, address: string, weather_area: WeatherArea | null) => tracked({ page: appPage, action: '현장 주소 저장', siteId: id, target: weather_area?.code ?? (address.trim() ? '위치 미선택' : '주소 지움') }, () => saveSiteAddress(id, address, weather_area));
  const saveSiteAddress = async (id: string, address: string, weather_area: WeatherArea | null) => {
    assertWritable();
    if (siteLock.current) throw new Error('현장 처리 중입니다. 잠시 후 다시 시도해주세요.');
    const target = sites.find(site => site.id === id);
    if (!target) throw new Error('주소를 넣을 현장을 다시 선택해주세요.');
    const change = { address: address.trim(), weather_area: address.trim() ? weather_area : null };
    siteLock.current = true;
    try {
      const updated = sites.map(site => site.id === id ? { ...site, ...change } : site);
      if (isSupabase && supabase) {
        const { data, error } = await timed(signal => supabase.from('sites').update(change).eq('id', id).abortSignal(signal).select('id').maybeSingle(), WRITE_TIMEOUT_MESSAGE);
        if (error || !data) throw dbError('현장 주소 저장에 실패했습니다. 입력 내용은 유지됩니다. 연결과 권한을 확인해주세요.', error, change);
      } else {
        writeLocalData(localStorage, { sites, logs }, { sites: updated, logs });
      }
      writeCloudLogTabCache?.({ sites: sortSites(updated), logs, hasLogs: needLogs, isSupabase });
      setSites(updated);
    } finally { siteLock.current = false; }
  };

  // 종료 처리 (closedAt = 'YYYY-MM-DD') or 다시 진행 (closedAt = null); records stay untouched either way.
  const handleSetSiteStatus = (id: string, closedAt: string | null) => tracked({ page: appPage, action: closedAt ? '현장 종료' : '현장 다시 진행', siteId: id, target: closedAt ?? id }, () => setSiteStatus(id, closedAt));
  const setSiteStatus = async (id: string, closedAt: string | null) => {
    assertWritable();
    if (siteLock.current) throw new Error('현장 처리 중입니다. 잠시 후 다시 시도해주세요.');
    const target = sites.find(site => site.id === id);
    if (!target) throw new Error('상태를 바꿀 현장을 다시 선택해주세요.');
    if (closedAt !== null && !validDate(closedAt)) throw new Error('종료일을 올바르게 입력해주세요.');
    const change = { status: closedAt ? 'closed' as const : 'active' as const, closed_at: closedAt };
    siteLock.current = true;
    try {
      const updated = sites.map(site => site.id === id ? { ...site, ...change } : site);
      if (isSupabase && supabase) {
        const { data, error } = await timed(signal => supabase.from('sites').update(change).eq('id', id).abortSignal(signal).select('id').maybeSingle(), WRITE_TIMEOUT_MESSAGE);
        if (error || !data) throw dbError(`현장 ${closedAt ? '종료' : '다시 진행'} 처리에 실패했습니다. 연결과 권한을 확인해주세요.`, error, change);
      } else {
        writeLocalData(localStorage, { sites, logs }, { sites: updated, logs });
      }
      writeCloudLogTabCache?.({ sites: sortSites(updated), logs, hasLogs: needLogs, isSupabase });
      setSites(updated);
      // Closing the site being worked on moves to the first 진행 site, so the screen does not turn read-only by surprise.
      if (closedAt && selectedSiteId === id) setSelectedSiteId(sortSites(updated).find(site => !isClosedSite(site))?.id || id);
    } finally { siteLock.current = false; }
  };

  // 일일 보고 문구 format and items for one site (null = back to the defaults). Saves arrive one after another from the
  // report window while other state may not have re-rendered yet, so the browser copy is read fresh and the list updated by function.
  const handleSaveReportOptions = (id: string, report_options: ReportOptions | null) => tracked({ page: appPage, action: '보고 문구 항목 저장', siteId: id, target: report_options ? `형식 ${report_options.format}` : '기본 항목' }, () => saveReportOptions(id, report_options));
  const saveReportOptions = async (id: string, report_options: ReportOptions | null) => {
    assertWritable();
    const target = sites.find(site => site.id === id);
    if (!target || isClosedSite(target)) throw new Error('진행 중인 현장에서만 보고 문구 항목을 저장합니다.');
    if (isSupabase) {
      const { data, error } = await timed(signal => supabase.from('sites').update({ report_options }).eq('id', id).abortSignal(signal).select('id').maybeSingle(), WRITE_TIMEOUT_MESSAGE);
      if (error || !data) throw dbError('보고 문구 항목을 저장하지 못했습니다. 이번 문구에는 그대로 쓸 수 있습니다.', error, { report_options });
    } else {
      const stored = readLocalData(localStorage);
      writeLocalData(localStorage, stored, { sites: stored.sites.map(site => site.id === id ? { ...site, report_options } : site), logs: stored.logs });
    }
    setSites(prev => prev.map(site => site.id === id ? { ...site, report_options } : site));
  };

  const handleDeleteSite = async (id: string) => {
    assertWritable();
    if (siteLock.current) throw new Error('현장 처리 중입니다. 잠시 후 다시 시도해주세요.');
    const target = sites.find(site => site.id === id);
    if (!target) throw new Error('삭제할 현장을 다시 선택해주세요.');
    const progress = localStorage.getItem(`cp_pouring_progress_v1:${id}`);
    const logSummary = !isSupabase || needLogs ? `기존 일지 ${logs.filter(log => log.site_id === id).length}건` : '기존 일지 (일지 탭에서 확인)';
    if (!await askConfirm({ title: '현장 삭제', confirmLabel: '삭제', danger: true, message: `'${target.name}'${target.code ? ` (${target.code})` : ''} 현장을 삭제하시겠습니까?\n현장 ID: ${target.id}\n${logSummary} · 타설현황 ${progress ? '있음' : '없음'}\n이 브라우저에 복구용 보관본을 먼저 저장한 뒤 현장 목록과 연결 기록에서 제거합니다.${isSupabase ? '\nDB 현장 복원은 추후 DB 연결 작업에서 진행해야 합니다.' : '\n현장 관리의 보관된 현장에서 복원할 수 있습니다.'}` })) return;
    if (siteLock.current) throw new Error('현장 처리 중입니다. 잠시 후 다시 시도해주세요.');
    return tracked({ page: appPage, action: '현장 삭제', siteId: id, target: `${target.code ?? ''} ${id}`.trim() }, async () => {
    siteLock.current = true;
    try {
      const archive = archiveSite(localStorage, target, logs, isSupabase ? 'cloud' : 'local');
      refreshArchives();
      let remaining = sites.filter(site => site.id !== id), remainingLogs = logs.filter(log => log.site_id !== id);
      if (isSupabase && supabase) {
        const { error } = await timed(signal => supabase.from('sites').delete().eq('id', id).abortSignal(signal), WRITE_TIMEOUT_MESSAGE);
        // 타설현황 and photos reference the site with ON DELETE RESTRICT (23503 / 23001), so say why instead of a bare failure.
        if (error) throw dbError(error.code === '23503' || error.code === '23001' ? '타설현황·사진이 남아 있는 현장은 DB에서 삭제할 수 없습니다. 목록과 기록은 유지됩니다.' : 'DB 현장 삭제에 실패했습니다. 목록과 기록은 유지됩니다.', error);
        // DB changes cannot be rolled back with browser storage; keep the recovery copy.
        try { localStorage.removeItem(`cp_pouring_progress_v1:${id}`); }
        catch { alert('DB 현장은 삭제되었으나 브라우저 현황 정리에 실패했습니다. 복구용 보관본을 내려받아 보관해주세요.'); }
      } else {
        const next = removeLocalSite(localStorage, sites, logs, archive);
        remaining = next.sites; remainingLogs = next.logs;
      }
      writeCloudLogTabCache?.({ sites: sortSites(remaining), logs: remainingLogs, hasLogs: needLogs, isSupabase });
      setSites(remaining); setLogs(remainingLogs);
      if (selectedSiteId === id) setSelectedSiteId(remaining.find(site => !isClosedSite(site))?.id || remaining[0]?.id || '');
    } finally { siteLock.current = false; }
    });
  };

  const handleRestoreSite = async (key: string) => {
    assertWritable();
    if (siteLock.current) throw new Error('현장 처리 중입니다. 잠시 후 다시 시도해주세요.');
    if (isSupabase) throw new Error('DB 모드에서는 보관본을 내려받아 별도 복원해주세요.');
    const archive = listSiteArchives(localStorage).find(item => item.key === key);
    if (!archive) throw new Error('복원할 보관본을 찾지 못했습니다.');
    siteLock.current = true;
    try {
      const next = restoreLocalSite(localStorage, sites, logs, archive);
      setSites(next.sites); setLogs(next.logs); setSelectedSiteId(archive.site.id);
      refreshArchives();
    } finally { siteLock.current = false; }
  };

  // Excel file of the logs the table shows, with widths and real dates (CSV could not keep either).
  const handleExportExcel = (targetLogs?: PouringLog[], periodSuffix?: string): void => {
    if (!ready || dataIssue) { setOperationError('자료 읽기 오류를 해결한 뒤 내보내주세요.'); return; }
    if (!currentSite) {
      alert('내보낼 현장을 선택해주세요.');
      return;
    }
    const rows = Array.isArray(targetLogs) ? targetLogs : viewedLogs;
    const suffix = periodSuffix ? `_${periodSuffix}` : '';
    downloadFile(`${currentSite.name || '현장'}${suffix}_콘크리트_타설_양생_일지.xlsx`, xlsxWorkbook(logWorkbookSheets(currentSite.name || '현장', rows)), XLSX_TYPE);
  };

  // 일지 opens the 인쇄/보고서 서식 view; 타설현황 prints its own table.
  const printPage = () => {
    if (!canLeavePhotos()) return;
    if (!ready || dataIssue || !currentSite) { setOperationError('현장을 선택하고 자료를 정상적으로 불러온 뒤 출력해주세요.'); return; }
    if (initialView === 'progress') window.print(); else setIsPrintViewOpen(true);
  };

  if (isPrintViewOpen) {
    return (
      <PrintView
        logs={viewedLogs}
        sites={currentSite ? [currentSite] : []}
        description={outputDescription}
        currentSite={currentSite}
        onBack={() => setIsPrintViewOpen(false)}
      />
    );
  }

  return (
    <div className={`concrete-app min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans${initialView === 'progress3d' ? ' is-view-3d' : ''}`}>
      {process.env.NEXT_PUBLIC_CON1_QA === 'true' && <div className="app-qa-banner bg-slate-800 text-slate-300 px-4 py-2 text-xs print:hidden">검증용 분리 실행 · 운영 DB 미연결 · 이 포트의 브라우저 데이터만 사용합니다.</div>}
      
      {/* Header Navigation (PC: Left Collapsible Sidebar, Mobile: Top Header) */}
      <Header
        sites={pickerSites(sites, currentSite?.id || '')}
        selectedSiteId={selectedSiteId}
        onSelectSite={id => { if (!siteLock.current && canLeavePhotos()) { setSelectedSiteId(id); setFilters(emptyLogFilters()); setNotice(''); } }}
        onOpenAddSite={openSiteManager}
        onOpenHome={() => { if (initialView !== 'logs') { if (currentSite || loading) openPage('logs'); else if (canLeavePhotos()) { navigateTo('/'); } } }}
        isSupabase={isSupabase}
        loading={loading}
        current={initialView}
        onNavigate={openPage}
        onPrefetch={prefetchPage}
      />

      <div className="app-status-strip max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-4">
        {dataIssue && <div className="progress-error" role="alert">
          <span>{dataIssue}</span>
          <div className="progress-actions mt-2">
            <button type="button" className="ui-button ui-primary" disabled={loading || logBusy} onClick={() => reloadDataRef.current()}>{loading ? '불러오는 중…' : '다시 불러오기'}</button>
            <button type="button" className="ui-button" onClick={async () => { if (await askConfirm({ title: '새로고침', message: '작성 중인 내용을 따로 보관하셨나요? 새로고침하면 저장하지 않은 입력은 사라집니다.', confirmLabel: '새로고침' })) window.location.reload(); }}>새로고침</button>
          </div>
        </div>}
        {/* DB mode has no whole-app backup, so the menu only appears for browser storage. */}
        {!loading && !isSupabase && <BackupManager cloud={isSupabase} blocked={!ready || !!dataIssue} loading={loading} siteId={selectedSiteId} />}
        {readOnly && currentSite && <div className="site-closed-band" role="status"><span>종료된 현장입니다{currentSite.closed_at ? ` (${shortDate(currentSite.closed_at, '.')} 종료)` : ''} · 읽기 전용</span>
          <button type="button" className="ui-button ui-primary" disabled={!ready || !!dataIssue} onClick={async () => { if (await askConfirm({ title: '다시 진행', message: `'${currentSite.name}'을(를) 다시 진행 현장으로 바꿀까요?`, confirmLabel: '다시 진행' })) handleSetSiteStatus(currentSite.id, null).catch(e => setOperationError(e instanceof Error ? e.message : '다시 진행 처리에 실패했습니다.')); }}>다시 진행</button></div>}
        {operationError && <p className="progress-error" role="alert">{operationError}</p>}
        <p className="ui-note" role="status">{logBusy ? '저장 중입니다.' : notice}</p>
      </div>
      {/* Main Content Body: the strip above already gives 16px under the header, so only add space when it shows something. */}
      <main className={`app-main-canvas flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pb-6 ${dataIssue || operationError || logBusy || notice || (!loading && !isSupabase) ? 'pt-3' : 'pt-0'}`}>
        
        {/* Summary Counter & Alert Cards */}
        {initialView === 'logs' && (
          <SummaryCards
            logs={viewedLogs}
            memberLogs={memberBaseLogs}
            selectedMember={filters.member}
            onSelectMember={(member: string) => setFilters(current => ({ ...current, member: current.member === member ? '' : member }))}
            site={currentSite}
            todayWeather={todayWeatherState}
            weatherWarnings={weatherWarningsState}
          />
        )}

        {/* Concrete Pouring & Curing Log Table */}
        {initialView === 'photos' ? loading ? <p role="status">현장을 불러오는 중입니다.</p> : currentSite ? <SitePhotos key={currentSite.id} site={currentSite} blocked={!ready || !!dataIssue || readOnly} onWorkPending={value=>{photoWorkPending.current=value;}} /> : <div className="progress-empty">현장을 먼저 선택하거나 추가해주세요.</div> : initialView === 'progress3d' ? loading ? <div className="p3d-page-state"><p className="ui-note" role="status">현장을 불러오는 중입니다.</p></div> : currentSite ? <Progress3DPage key={currentSite.id} site={currentSite} onOpenProgress={() => openPage('progress')} /> : <div className="p3d-page-state"><div className="progress-empty"><h2 className="ui-page-title">현장을 먼저 추가해주세요</h2><button className="ui-button ui-primary" onClick={openSiteManager}>현장 추가</button></div></div> : initialView === 'progress' ? loading ? <p className="ui-note" role="status">현장을 불러오는 중입니다.</p> : currentSite ? <PouringProgress key={currentSite.id} site={currentSite} readOnly={readOnly} onPrint={printPage} onWorkPending={value=>{progressWorkPending.current=value;}} /> : <div className="progress-empty"><h2 className="ui-page-title">현장을 먼저 추가해주세요</h2><button className="ui-button ui-primary" onClick={openSiteManager}>현장 추가</button></div> : loading ? <p role="status">일지를 불러오는 중입니다.</p> : <RecordTable
          key={currentSite?.id || 'empty'}
          logs={siteLogs}
          filters={filters}
          onFiltersChange={setFilters}
          sort={logSort}
          onSortChange={setLogSort}
          busy={logBusy}
          onWorkPending={value=>{logWorkPending.current=value;}}
          blocked={!ready || !!dataIssue}
          readOnly={readOnly}
          site={currentSite}
          todayWeather={todayWeatherState.weather}
          weatherError={todayWeatherState.error}
          weatherWarnings={weatherWarningsState.data}
          onDeleteLog={handleDeleteLog}
          onQuickAddLog={(inputData) => handleSaveLog(inputData)}
          onPrint={printPage}
          onExportExcel={handleExportExcel}
          onQuickUpdateLog={(id, inputData) => handleSaveLog(inputData, id)}
          onBulkUnifyLogs={handleBulkUnifyLogField}
          onSaveReportOptions={currentSite ? options => handleSaveReportOptions(currentSite.id, options) : undefined}
        />}

      </main>

      {/* Modals */}
      <SiteModal
        isOpen={isSiteModalOpen}
        onClose={() => setIsSiteModalOpen(false)}
        sites={sites}
        selectedSiteId={selectedSiteId}
        onSelectSite={id => { if (!siteLock.current && canLeavePhotos()) { setSelectedSiteId(id); setFilters(emptyLogFilters()); setNotice(''); } }}
        onAddSite={handleAddSite}
        onRenameSite={handleRenameSite}
        onSaveSiteAddress={handleSaveSiteAddress}
        onDeleteSite={handleDeleteSite}
        onSetSiteStatus={handleSetSiteStatus}
        archives={archives}
        archiveError={archiveError}
        canRestore={!isSupabase}
        onRestoreSite={handleRestoreSite}
      />
      <ConfirmHost />
    </div>
  );
}
