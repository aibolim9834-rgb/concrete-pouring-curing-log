'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Pause, Play, RotateCw, Share2, SlidersHorizontal, X } from 'lucide-react';
import type { ProgressBuilding } from '@/lib/pouring-progress';
import type { Site } from '@/lib/types';
import { triggerUrlDownload } from '@/lib/browser-files';
import {
  build3DTimeline,
  CameraPose3D,
  compute3DKpi,
  dataUrlToPngBytes,
  detect3DPngShareSupport,
  getCachedSite3DLayout,
  getCachedSite3DSurroundings,
  hasSite3DSurroundings,
  loadProgress3DPrefs,
  loadSite3DLayout,
  loadSite3DSurroundings,
  Progress3DMode,
  Progress3DSun,
  Progress3DTheme,
  resolve3DScene,
  resolve3DShortcutAction,
  resolvePreservedTimelineIndex,
  sanitize3DPngFilename,
  saveProgress3DPrefs,
  share3DPngFile,
  Site3DLayout,
  Site3DSurroundings,
} from '@/lib/progress-3d';
import {
  preloadProgress3DPngFonts,
} from '@/lib/progress-3d-export';
import {
  CameraPreset,
  mountProgress3DScene,
  Progress3DController,
  Progress3DViewState,
} from '@/lib/progress-3d-scene';

function sameUsedMonths(a: readonly [string, string][], b: readonly [string, string][]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1]) return false;
  }
  return true;
}

function sameTimeline(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export interface Progress3DModalProps {
  site: Site;
  buildings: ProgressBuilding[];
  initialBasis: string;
  onClose?: () => void;
  embedded?: boolean;
}

const CAMERA_PRESETS: readonly { key: CameraPreset; label: string }[] = [
  { key: 'hero', label: '정면' },
  { key: 'se', label: '조감' },
  { key: 'top', label: '평면' },
];

interface DisplayPopoverProps {
  sun: Progress3DSun;
  showContext: boolean;
  hasContext: boolean;
  hasSurroundings: boolean;
  showSurroundRoads: boolean;
  showSurroundBuildings: boolean;
  showWire: boolean;
  showLabels: boolean;
  open: boolean;
  popoverRef?: React.RefObject<HTMLDivElement | null>;
  onToggleOpen: () => void;
  onSun: (s: Progress3DSun) => void;
  onToggleContext: () => void;
  onToggleSurroundRoads: () => void;
  onToggleSurroundBuildings: () => void;
  onToggleWire: () => void;
  onToggleLabels: () => void;
}

const Progress3DDisplayPopover = React.memo(function Progress3DDisplayPopover(props: DisplayPopoverProps): React.ReactElement {
  return (
    <div ref={props.popoverRef} className="p3d-popover-wrap">
      <button
        type="button"
        className={`p3d-btn${props.open ? ' is-on' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={props.open}
        onClick={props.onToggleOpen}
      >
        <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
        <span>표시</span>
      </button>
      {props.open && (
        <div className="p3d-popover" role="dialog" aria-label="표시 및 태양 설정">
          <div className="p3d-popover-sec" role="group" aria-label="표시 항목">
            <span className="p3d-popover-label">표시 항목</span>
            {props.hasContext && (
              <button type="button" role="switch" aria-checked={props.showContext} className={`p3d-popover-toggle${props.showContext ? ' is-on' : ''}`} onClick={props.onToggleContext}>
                <span>인접 동</span>
                <span className="p3d-switch" aria-hidden="true" />
              </button>
            )}
            {props.hasSurroundings && (
              <>
                <button type="button" role="switch" aria-checked={props.showSurroundRoads} className={`p3d-popover-toggle${props.showSurroundRoads ? ' is-on' : ''}`} onClick={props.onToggleSurroundRoads}>
                  <span>주변 도로</span>
                  <span className="p3d-switch" aria-hidden="true" />
                </button>
                <button type="button" role="switch" aria-checked={props.showSurroundBuildings} className={`p3d-popover-toggle${props.showSurroundBuildings ? ' is-on' : ''}`} onClick={props.onToggleSurroundBuildings}>
                  <span>주변 건물</span>
                  <span className="p3d-switch" aria-hidden="true" />
                </button>
              </>
            )}
            <button type="button" role="switch" aria-checked={props.showWire} className={`p3d-popover-toggle${props.showWire ? ' is-on' : ''}`} onClick={props.onToggleWire}>
              <span>미타설 층</span>
              <span className="p3d-switch" aria-hidden="true" />
            </button>
            <button type="button" role="switch" aria-checked={props.showLabels} className={`p3d-popover-toggle${props.showLabels ? ' is-on' : ''}`} onClick={props.onToggleLabels}>
              <span>동 표시</span>
              <span className="p3d-switch" aria-hidden="true" />
            </button>
          </div>
          <div className="p3d-popover-sec">
            <span className="p3d-popover-label">태양 각도</span>
            <div className="p3d-seg" role="group" aria-label="태양 각도">
              <button type="button" className={props.sun === 'morning' ? 'is-active' : undefined} aria-pressed={props.sun === 'morning'} onClick={() => props.onSun('morning')}>오전</button>
              <button type="button" className={props.sun === 'noon' ? 'is-active' : undefined} aria-pressed={props.sun === 'noon'} onClick={() => props.onSun('noon')}>오후</button>
              <button type="button" className={props.sun === 'golden' ? 'is-active' : undefined} aria-pressed={props.sun === 'golden'} onClick={() => props.onSun('golden')}>노을</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

interface ViewControlsProps {
  variant: 'pc' | 'mobile';
  mode: Progress3DMode;
  theme: Progress3DTheme;
  sun: Progress3DSun;
  activeCamera: CameraPreset | null;
  xray: boolean;
  showContext: boolean;
  hasContext: boolean;
  hasSurroundings: boolean;
  showSurroundRoads: boolean;
  showSurroundBuildings: boolean;
  showWire: boolean;
  showLabels: boolean;
  displayOpen?: boolean;
  popoverRef?: React.RefObject<HTMLDivElement | null>;
  onToggleDisplay?: () => void;
  onMode: (m: Progress3DMode) => void;
  onTheme: (t: Progress3DTheme) => void;
  onSun: (s: Progress3DSun) => void;
  onCamera: (p: CameraPreset) => void;
  onToggleXray: () => void;
  onToggleContext: () => void;
  onToggleSurroundRoads: () => void;
  onToggleSurroundBuildings: () => void;
  onToggleWire: () => void;
  onToggleLabels: () => void;
}

const Progress3DViewControls = React.memo(function Progress3DViewControls(props: ViewControlsProps): React.ReactElement {
  return (
    <div className="p3d-controls-grid">
      <div className="p3d-seg" role="group" aria-label="공정 모드">
        <button type="button" className={props.mode === 'actual' ? 'is-active' : undefined} aria-pressed={props.mode === 'actual'} onClick={() => props.onMode('actual')}>실제 현황</button>
        <button type="button" className={props.mode === 'sim' ? 'is-active' : undefined} aria-pressed={props.mode === 'sim'} onClick={() => props.onMode('sim')}>완공 시뮬레이션</button>
      </div>
      <div className="p3d-seg" role="group" aria-label="3D 테마">
        <button type="button" className={props.theme === 'maquette' ? 'is-active' : undefined} aria-pressed={props.theme === 'maquette'} onClick={() => props.onTheme('maquette')}>건축 모형</button>
        <button type="button" className={props.theme === 'dark' ? 'is-active' : undefined} aria-pressed={props.theme === 'dark'} onClick={() => props.onTheme('dark')}>다크 모형</button>
        <button type="button" className={props.theme === 'month' ? 'is-active' : undefined} aria-pressed={props.theme === 'month'} onClick={() => props.onTheme('month')}>월별 색</button>
      </div>
      <div className="p3d-seg" role="group" aria-label="카메라 시점">
        {CAMERA_PRESETS.map(p => (
          <button
            key={p.key}
            type="button"
            className={props.activeCamera === p.key ? 'is-active' : undefined}
            aria-pressed={props.activeCamera === p.key}
            onClick={() => props.onCamera(p.key)}
          >
            {p.label}
          </button>
        ))}
      </div>
      {props.variant === 'pc' ? (
        <div className="p3d-toggle-row" role="group" aria-label="표시 옵션">
          <button type="button" className={`p3d-btn${props.xray ? ' is-on' : ''}`} aria-pressed={props.xray} onClick={props.onToggleXray}>지하 투시</button>
          <Progress3DDisplayPopover
            sun={props.sun}
            showContext={props.showContext}
            hasContext={props.hasContext}
            hasSurroundings={props.hasSurroundings}
            showSurroundRoads={props.showSurroundRoads}
            showSurroundBuildings={props.showSurroundBuildings}
            showWire={props.showWire}
            showLabels={props.showLabels}
            open={Boolean(props.displayOpen)}
            popoverRef={props.popoverRef}
            onToggleOpen={props.onToggleDisplay ?? (() => {})}
            onSun={props.onSun}
            onToggleContext={props.onToggleContext}
            onToggleSurroundRoads={props.onToggleSurroundRoads}
            onToggleSurroundBuildings={props.onToggleSurroundBuildings}
            onToggleWire={props.onToggleWire}
            onToggleLabels={props.onToggleLabels}
          />
        </div>
      ) : (
        <>
          <div className="p3d-seg" role="group" aria-label="태양 각도">
            <button type="button" className={props.sun === 'morning' ? 'is-active' : undefined} aria-pressed={props.sun === 'morning'} onClick={() => props.onSun('morning')}>오전</button>
            <button type="button" className={props.sun === 'noon' ? 'is-active' : undefined} aria-pressed={props.sun === 'noon'} onClick={() => props.onSun('noon')}>오후</button>
            <button type="button" className={props.sun === 'golden' ? 'is-active' : undefined} aria-pressed={props.sun === 'golden'} onClick={() => props.onSun('golden')}>노을</button>
          </div>
          <div className="p3d-toggle-row" role="group" aria-label="표시 옵션">
            <button type="button" className={`p3d-btn${props.xray ? ' is-on' : ''}`} aria-pressed={props.xray} onClick={props.onToggleXray}>지하 투시</button>
            {props.hasContext && (
              <button type="button" className={`p3d-btn${props.showContext ? ' is-on' : ''}`} aria-pressed={props.showContext} onClick={props.onToggleContext}>인접 동</button>
            )}
            {props.hasSurroundings && (
              <>
                <button type="button" className={`p3d-btn${props.showSurroundRoads ? ' is-on' : ''}`} aria-pressed={props.showSurroundRoads} onClick={props.onToggleSurroundRoads}>주변 도로</button>
                <button type="button" className={`p3d-btn${props.showSurroundBuildings ? ' is-on' : ''}`} aria-pressed={props.showSurroundBuildings} onClick={props.onToggleSurroundBuildings}>주변 건물</button>
              </>
            )}
            <button type="button" className={`p3d-btn${props.showWire ? ' is-on' : ''}`} aria-pressed={props.showWire} onClick={props.onToggleWire}>미타설 층</button>
            <button type="button" className={`p3d-btn${props.showLabels ? ' is-on' : ''}`} aria-pressed={props.showLabels} onClick={props.onToggleLabels}>동 표시</button>
          </div>
        </>
      )}
    </div>
  );
});

export function Progress3DModal({ site, buildings, initialBasis, onClose, embedded = false }: Progress3DModalProps): React.ReactElement {
  const overlayRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const compassDialRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<Progress3DController | null>(null);
  const savedCameraPoseRef = useRef<CameraPose3D | null>(null);
  const keyboardFocusRef = useRef<boolean>(false);
  const prefsMountedRef = useRef<boolean>(false);
  const displayOpenRef = useRef<boolean>(false);

  const cachedInitial = getCachedSite3DLayout(site.id);
  const [layout, setLayout] = useState<Site3DLayout | null>(() => cachedInitial ?? null);
  const [layoutLoaded, setLayoutLoaded] = useState<boolean>(() => cachedInitial !== undefined);
  const [webglError, setWebglError] = useState('');
  const [contextLost, setContextLost] = useState(false);
  const [sceneRetryKey, setSceneRetryKey] = useState(0);
  const [canSharePng] = useState<boolean>(detect3DPngShareSupport);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [initialPrefs] = useState(() => loadProgress3DPrefs(typeof window !== 'undefined' ? window.localStorage : null));
  const [mode, setMode] = useState<Progress3DMode>('actual');
  // 저장된 설정이 없을 때는 건축 모형을 기본 테마로 시작한다.
  const [theme, setTheme] = useState<Progress3DTheme>(initialPrefs.theme);
  const [sun, setSun] = useState<Progress3DSun>(initialPrefs.sun);
  const [activeCamera, setActiveCamera] = useState<CameraPreset | null>('hero');
  // 지상 주변 도로·건물이 첫 진입부터 바로 보이도록 지하 투시는 기본 꺼짐으로 시작한다(필요 시 사용자가 수동 전환).
  const [xray, setXray] = useState<boolean>(false);
  // 단지 전체 맥락이 첫 진입부터 보이도록 인접 동은 저장값과 무관하게 항상 켜짐으로 시작한다(필요 시 사용자가 수동 전환).
  const [showContext, setShowContext] = useState<boolean>(true);
  const [showSurroundRoads, setShowSurroundRoads] = useState(initialPrefs.showSurroundRoads);
  const [showSurroundBuildings, setShowSurroundBuildings] = useState(initialPrefs.showSurroundBuildings);
  const [surroundings, setSurroundings] = useState<Site3DSurroundings | null>(
    () => getCachedSite3DSurroundings(site.id) ?? null,
  );
  const surroundingsRef = useRef<Site3DSurroundings | null>(surroundings);
  const [showWire, setShowWire] = useState(initialPrefs.showWire);
  const [showLabels, setShowLabels] = useState(initialPrefs.showLabels);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(2);
  const [usedMonths, setUsedMonths] = useState<[string, string][]>([]);

  // 사용자가 테마·태양·표시 옵션을 바꿀 때만 브라우저 저장소에 기록한다(초기 마운트 재기록 생략).
  useEffect(() => {
    if (!prefsMountedRef.current) {
      prefsMountedRef.current = true;
      return;
    }
    if (typeof window === 'undefined') return;
    saveProgress3DPrefs(window.localStorage, {
      theme,
      sun,
      showContext: true,
      showWire,
      showLabels,
      showSurroundRoads,
      showSurroundBuildings,
    });
  }, [theme, sun, showWire, showLabels, showSurroundRoads, showSurroundBuildings]);

  // PC 표시 팝오버 바깥 클릭 시 자동으로 닫는다.
  useEffect(() => {
    displayOpenRef.current = displayOpen;
    if (!displayOpen) return;
    const onDocPointerDown = (e: PointerEvent): void => {
      const wrap = popoverRef.current;
      if (wrap && e.target instanceof Node && wrap.contains(e.target)) return;
      setDisplayOpen(false);
    };
    document.addEventListener('pointerdown', onDocPointerDown, true);
    return () => document.removeEventListener('pointerdown', onDocPointerDown, true);
  }, [displayOpen]);

  // PNG 내보내기 실패 경고는 4초 뒤 자동으로 닫는다.
  useEffect(() => {
    if (!exportError) return;
    const timer = window.setTimeout(() => setExportError(''), 4000);
    return () => window.clearTimeout(timer);
  }, [exportError]);

  // 현장이 바뀌면 이전 현장의 저장된 카메라 시점을 비운다.
  useEffect(() => {
    savedCameraPoseRef.current = null;
    setActiveCamera('hero');
  }, [site.id]);

  // 현장 실측 3D JSON을 메모리 캐시 우선으로 로드하고, 미등록 현장은 조용히 자동 격자 폴백으로 전환한다.
  useEffect(() => {
    const cached = getCachedSite3DLayout(site.id);
    if (cached !== undefined) {
      setLayout(cached);
      setLayoutLoaded(true);
      return undefined;
    }
    let alive = true;
    setLayout(null);
    setLayoutLoaded(false);
    const loadLayout = async (): Promise<void> => {
      try {
        const loaded = await loadSite3DLayout(site.id);
        if (alive) {
          setLayout(loaded);
          setLayoutLoaded(true);
        }
      } catch {
        if (alive) {
          setLayout(null);
          setLayoutLoaded(true);
        }
      }
    };
    void loadLayout();
    return () => { alive = false; };
  }, [site.id]);

  // 검증된 9개 현장의 주변 OSM 도로·건물 JSON을 비동기 로드해 3D 씬에 부착한다(초기 오픈 지연 없음).
  useEffect(() => {
    if (!hasSite3DSurroundings(site.id)) {
      surroundingsRef.current = null;
      setSurroundings(null);
      controllerRef.current?.setSurroundings(null);
      return undefined;
    }
    const cached = getCachedSite3DSurroundings(site.id);
    if (cached !== undefined) {
      surroundingsRef.current = cached;
      setSurroundings(cached);
      controllerRef.current?.setSurroundings(cached);
      return undefined;
    }
    let alive = true;
    surroundingsRef.current = null;
    setSurroundings(null);
    const load = async (): Promise<void> => {
      try {
        const loaded = await loadSite3DSurroundings(site.id);
        if (!alive) return;
        surroundingsRef.current = loaded;
        setSurroundings(loaded);
        controllerRef.current?.setSurroundings(loaded);
      } catch {
        if (!alive) return;
        surroundingsRef.current = null;
        setSurroundings(null);
      }
    };
    void load();
    return () => { alive = false; };
  }, [site.id]);

  const sceneData = useMemo(
    () => resolve3DScene(buildings, layout, initialBasis),
    [buildings, layout, initialBasis],
  );

  // PNG 저장·공유 클릭 시 사용자 제스처 만료 없이 Pretendard Variable을 바로 쓰도록 모달 진입 시 백그라운드 예열한다.
  useEffect(() => {
    const sample = [
      site.name,
      ...sceneData.buildings.map(b => b.pinLabel),
      ...sceneData.contextBuildings.map(c => c.dong),
    ].join('');
    void preloadProgress3DPngFonts(sample);
  }, [site.name, sceneData]);

  const timeline = useMemo(
    () => build3DTimeline(sceneData.buildings, mode, initialBasis),
    [sceneData.buildings, mode, initialBasis],
  );

  const [dateIdx, setDateIdx] = useState<number>(() => Math.max(0, timeline.length - 1));
  const prevTimelineRef = useRef<string[]>(timeline);
  const prevModeRef = useRef<Progress3DMode>(mode);
  const dateIdxRef = useRef<number>(dateIdx);

  const activeBasis = timeline[Math.min(dateIdx, Math.max(0, timeline.length - 1))] ?? initialBasis;
  const kpi = useMemo(() => compute3DKpi(sceneData.buildings, activeBasis, mode), [sceneData.buildings, activeBasis, mode]);

  const latestViewRef = useRef<Progress3DViewState>({
    basis: activeBasis,
    mode,
    theme,
    sun,
    xray,
    showContext,
    showWire,
    showLabels,
    showSurroundRoads,
    showSurroundBuildings,
    playing,
  });

  useEffect(() => {
    dateIdxRef.current = dateIdx;
  }, [dateIdx]);

  useEffect(() => {
    latestViewRef.current = {
      basis: activeBasis,
      mode,
      theme,
      sun,
      xray,
      showContext,
      showWire,
      showLabels,
      showSurroundRoads,
      showSurroundBuildings,
      playing,
    };
  }, [activeBasis, mode, theme, sun, xray, showContext, showWire, showLabels, showSurroundRoads, showSurroundBuildings, playing]);

  const togglePlay = useCallback((): void => {
    if (!latestViewRef.current.playing) {
      setDateIdx(idx => (idx >= timeline.length - 1 ? 0 : idx));
    }
    setPlaying(prev => !prev);
  }, [timeline.length]);

  // 모달 열림 시 키보드 포커스를 내부로 이동하고 닫힐 때 원래 버튼으로 복원한다(인라인 페이지에서는 생략).
  useEffect(() => {
    if (embedded) return undefined;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    overlayRef.current?.focus({ preventScroll: true });
    return () => {
      if (prevFocused && prevFocused.isConnected) {
        prevFocused.focus({ preventScroll: true });
      }
    };
  }, [embedded]);

  // 키보드 단축키 및 모달 내부 Tab 포커스 순환: Esc(닫기), Space(재생·일시정지), ←/→(기준일 이동), N(정북 정렬)
  useEffect(() => {
    const onPointerDown = (): void => {
      keyboardFocusRef.current = false;
    };
    const onKey = (e: KeyboardEvent): void => {
      if (!embedded && e.key === 'Tab' && overlayRef.current) {
        keyboardFocusRef.current = true;
        const focusables = Array.from(
          overlayRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'),
        ).filter(el => el.offsetParent !== null && !el.hidden);
        if (focusables.length === 0) {
          e.preventDefault();
          overlayRef.current.focus({ preventScroll: true });
          return;
        }
        const active = document.activeElement as HTMLElement | null;
        const idx = active ? focusables.indexOf(active) : -1;
        if (e.shiftKey) {
          if (idx <= 0) {
            e.preventDefault();
            focusables[focusables.length - 1].focus();
          }
        } else if (idx === -1 || idx >= focusables.length - 1) {
          e.preventDefault();
          focusables[0].focus();
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      if (embedded && target && target !== document.body && !overlayRef.current?.contains(target)) {
        return;
      }
      let targetFocusVisible = false;
      if (target && keyboardFocusRef.current) {
        try {
          targetFocusVisible = target.matches(':focus-visible');
        } catch {
          targetFocusVisible = true;
        }
      }
      const action = resolve3DShortcutAction({
        key: e.key,
        code: e.code,
        repeat: e.repeat,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        isComposing: e.isComposing,
        targetTag: target?.tagName,
        targetType: target instanceof HTMLInputElement ? target.type : undefined,
        targetFocusVisible,
      });
      if (!action) return;
      if (action === 'close') {
        if (displayOpenRef.current) {
          setDisplayOpen(false);
          return;
        }
        if (drawerOpen) {
          setDrawerOpen(false);
          return;
        }
        onClose?.();
        return;
      }
      if (action === 'alignNorth') {
        e.preventDefault();
        setActiveCamera(null);
        controllerRef.current?.alignNorth();
        return;
      }
      if (timeline.length <= 1) return;
      e.preventDefault();
      if (action === 'togglePlay') {
        togglePlay();
      } else if (action === 'stepPrev') {
        setPlaying(false);
        setDateIdx(idx => Math.max(0, idx - 1));
      } else if (action === 'stepNext') {
        setPlaying(false);
        setDateIdx(idx => Math.min(timeline.length - 1, idx + 1));
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [drawerOpen, embedded, onClose, timeline.length, togglePlay]);

  useEffect(() => {
    const prevTimeline = prevTimelineRef.current;
    const modeChanged = prevModeRef.current !== mode;
    if (prevTimeline === timeline && !modeChanged) return;
    prevTimelineRef.current = timeline;
    prevModeRef.current = mode;

    if (modeChanged) {
      setPlaying(false);
      setDateIdx(Math.max(0, timeline.length - 1));
      return;
    }
    if (sameTimeline(prevTimeline, timeline)) return;

    const prevIdx = Math.min(dateIdxRef.current, Math.max(0, prevTimeline.length - 1));
    const prevBasis = prevTimeline[prevIdx] ?? '';
    const wasAtEnd = prevTimeline.length <= 1 || prevIdx >= prevTimeline.length - 1;
    const nextIdx = resolvePreservedTimelineIndex(timeline, prevBasis, wasAtEnd);
    setDateIdx(nextIdx);
  }, [timeline, mode]);

  // 모달 오버레이·HUD를 1프레임 먼저 페인트한 뒤 Three.js WebGL 씬을 마운트해 클릭 즉각 반응성을 확보한다.
  useEffect(() => {
    if (!layoutLoaded || !viewportRef.current) return;
    setWebglError('');
    setContextLost(false);
    let cancelled = false;
    let ctrl: Progress3DController | null = null;
    const mountRaf = requestAnimationFrame(() => {
      if (cancelled || !viewportRef.current) return;
      try {
        const restoredPose = savedCameraPoseRef.current;
        ctrl = mountProgress3DScene(viewportRef.current, sceneData, {
          initialCameraPose: restoredPose,
          tooltipElement: tooltipRef.current,
          labelsContainer: labelsRef.current,
          compassElement: compassDialRef.current,
          onManualCamera: () => setActiveCamera(prev => (prev === null ? prev : null)),
          onContextLost: () => {
            setPlaying(false);
            setContextLost(true);
          },
          onContextRestored: () => {
            setContextLost(false);
          },
        });
        if (!restoredPose) setActiveCamera('hero');
        controllerRef.current = ctrl;
        if (surroundingsRef.current) {
          ctrl.setSurroundings(surroundingsRef.current);
        }
        const res = ctrl.update(latestViewRef.current);
        setUsedMonths(prev => (sameUsedMonths(prev, res.usedMonths) ? prev : res.usedMonths));
      } catch {
        setWebglError('이 기기에서 WebGL 3D 화면을 표시할 수 없습니다.');
      }
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(mountRaf);
      if (ctrl) {
        savedCameraPoseRef.current = ctrl.getCameraPose();
        ctrl.dispose();
        controllerRef.current = null;
      }
    };
  }, [layoutLoaded, sceneData, sceneRetryKey]);

  // 상태 변경 시 씬 머티리얼·조명·층 표시 갱신
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const res = ctrl.update({
      basis: activeBasis,
      mode,
      theme,
      sun,
      xray,
      showContext,
      showWire,
      showLabels,
      showSurroundRoads,
      showSurroundBuildings,
      playing,
    });
    setUsedMonths(prev => (sameUsedMonths(prev, res.usedMonths) ? prev : res.usedMonths));
  }, [layoutLoaded, sceneData, activeBasis, mode, theme, sun, xray, showContext, showWire, showLabels, showSurroundRoads, showSurroundBuildings, playing]);

  // 타임라인 자동 재생을 requestAnimationFrame에 맞춰 프레임 지터 없이 진행한다.
  useEffect(() => {
    if (!playing) return;
    const stepMs = 135 / speed;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const tick = (now: number): void => {
      acc += Math.min(120, Math.max(0, now - last));
      last = now;
      if (acc >= stepMs) {
        const steps = Math.floor(acc / stepMs);
        acc -= steps * stepMs;
        setDateIdx(prev => Math.min(timeline.length - 1, prev + steps));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, timeline.length]);

  // 재생 중 타임라인 끝에 도달하면 상태 업데이터 밖에서 안전하게 재생을 멈춘다.
  useEffect(() => {
    if (playing && dateIdx >= timeline.length - 1) {
      setPlaying(false);
    }
  }, [playing, dateIdx, timeline.length]);

  const handleCamera = useCallback((preset: CameraPreset): void => {
    setActiveCamera(preset);
    controllerRef.current?.setCameraPreset(preset);
  }, []);
  const handleAlignNorth = useCallback((): void => {
    setActiveCamera(null);
    controllerRef.current?.alignNorth();
  }, []);
  const handleMobileCamera = useCallback((preset: CameraPreset): void => {
    setActiveCamera(preset);
    controllerRef.current?.setCameraPreset(preset);
    setDrawerOpen(false);
  }, []);
  const toggleXray = useCallback((): void => setXray(v => !v), []);
  const toggleDisplay = useCallback((): void => setDisplayOpen(v => !v), []);
  const toggleContext = useCallback((): void => setShowContext(v => !v), []);
  const toggleSurroundRoads = useCallback((): void => setShowSurroundRoads(v => !v), []);
  const toggleSurroundBuildings = useCallback((): void => setShowSurroundBuildings(v => !v), []);
  const toggleWire = useCallback((): void => setShowWire(v => !v), []);
  const toggleLabels = useCallback((): void => setShowLabels(v => !v), []);

  const sceneUnavailable = Boolean(webglError) || contextLost;

  const handleRetryScene = (): void => {
    setWebglError('');
    setContextLost(false);
    setSceneRetryKey(k => k + 1);
  };

  const capturePngData = (): { url: string; filename: string; title: string } | null => {
    const ctrl = controllerRef.current;
    if (!ctrl || sceneUnavailable) return null;
    try {
      const topSuffix = kpi.topLabel && kpi.topLabel !== '-' ? `  |  최고 ${kpi.topLabel}` : '';
      const title = `${site.name} · 3D 타설현황`;
      const url = ctrl.exportPng({
        title,
        subtitle: `${activeBasis} 기준  |  완료 ${kpi.done}/${kpi.total}층 (${kpi.percent.toFixed(1)}%)${topSuffix}`,
        dark: theme === 'dark',
        badge: sceneData.hasCadLayout ? '실측 도면' : '자동 배치',
        badgeIsCad: sceneData.hasCadLayout,
        usedMonths,
        basis: activeBasis,
        done: kpi.done,
        total: kpi.total,
        percent: kpi.percent,
        topLabel: kpi.topLabel,
        hasOsmAttribution: Boolean(surroundings && !xray && (showSurroundRoads || showSurroundBuildings)),
      });
      if (!url) {
        setExportError('PNG 이미지를 만들지 못했습니다. 다시 시도해주세요.');
        return null;
      }
      setExportError('');
      return { url, filename: sanitize3DPngFilename(site.name, activeBasis), title };
    } catch {
      setExportError('PNG 이미지를 만들지 못했습니다. 다시 시도해주세요.');
      return null;
    }
  };

  const handleExportPng = (): void => {
    const captured = capturePngData();
    if (!captured) return;
    triggerUrlDownload(captured.url, captured.filename);
    setDisplayOpen(false);
    setDrawerOpen(false);
  };

  const handleSharePng = async (): Promise<void> => {
    if (exporting) return;
    const captured = capturePngData();
    if (!captured) return;
    const bytes = dataUrlToPngBytes(captured.url);
    if (!bytes || typeof File === 'undefined') {
      triggerUrlDownload(captured.url, captured.filename);
      setDrawerOpen(false);
      return;
    }
    const file = new File([bytes], captured.filename, { type: 'image/png' });
    setExporting(true);
    try {
      const result = await share3DPngFile(file, captured.title);
      if (result === 'unsupported') {
        triggerUrlDownload(captured.url, captured.filename);
      }
    } catch {
      triggerUrlDownload(captured.url, captured.filename);
    } finally {
      setExporting(false);
      setDrawerOpen(false);
    }
  };

  const isDark = theme === 'dark';

  const content = (
    <div
      ref={overlayRef}
      tabIndex={embedded ? undefined : -1}
      className={`p3d-overlay${embedded ? ' is-embedded' : ''}${isDark ? ' is-dark' : ''}`}
      role={embedded ? 'region' : 'dialog'}
      aria-modal={embedded ? undefined : true}
      aria-label={`${site.name} 3D 타설현황`}
    >
      <div ref={viewportRef} className="p3d-viewport" />

      {sceneUnavailable && (
        <div className="p3d-error-box" role="alert">
          <p>{webglError || '3D 그래픽 연결이 끊어졌습니다.'}</p>
          <div className="p3d-error-actions">
            {(contextLost || !onClose) && (
              <button type="button" className="p3d-btn is-accent" onClick={handleRetryScene}>
                <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>다시 불러오기</span>
              </button>
            )}
            {onClose && (
              <button type="button" className={`p3d-btn${contextLost ? '' : ' is-accent'}`} onClick={onClose}>닫기</button>
            )}
          </div>
        </div>
      )}

      <div ref={labelsRef} className="p3d-labels-layer" hidden={!showLabels || sceneUnavailable} />

      <div ref={tooltipRef} className="p3d-tooltip" role="status" hidden />

      <div className="p3d-top-stack">
        <header className="p3d-top-hud">
          <div className="p3d-card p3d-title-card">
            <span className={`p3d-badge${sceneData.hasCadLayout ? ' is-cad' : ''}`}>
              {sceneData.hasCadLayout ? '실측 도면' : '자동 배치'}
            </span>
            <h2 className="p3d-title">{site.name}</h2>
            <span className="p3d-kpi">완료 <strong className="is-accent">{kpi.done}/{kpi.total}층</strong></span>
            <span className="p3d-kpi"><strong>{kpi.percent.toFixed(1)}%</strong></span>
            <span className="p3d-kpi p3d-pc-only">최고 <strong>{kpi.topLabel}</strong></span>
          </div>

          <div className="p3d-card p3d-pc-controls">
            <Progress3DViewControls
              variant="pc"
              mode={mode} theme={theme} sun={sun} activeCamera={activeCamera} xray={xray}
              showContext={showContext} hasContext={sceneData.contextBuildings.length > 0}
              hasSurroundings={Boolean(surroundings)}
              showSurroundRoads={showSurroundRoads}
              showSurroundBuildings={showSurroundBuildings}
              showWire={showWire} showLabels={showLabels}
              displayOpen={displayOpen} popoverRef={popoverRef} onToggleDisplay={toggleDisplay}
              onMode={setMode} onTheme={setTheme} onSun={setSun}
              onCamera={handleCamera}
              onToggleXray={toggleXray}
              onToggleContext={toggleContext}
              onToggleSurroundRoads={toggleSurroundRoads}
              onToggleSurroundBuildings={toggleSurroundBuildings}
              onToggleWire={toggleWire}
              onToggleLabels={toggleLabels}
            />
            <button type="button" className="p3d-btn is-accent" onClick={handleExportPng} disabled={sceneUnavailable || exporting}>
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>PNG</span>
            </button>
            {onClose && (
              <button type="button" className="p3d-btn p3d-close-btn" aria-label="3D 닫기" onClick={onClose}>
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="p3d-card p3d-mob-actions">
            <button
              type="button"
              className={`p3d-btn${drawerOpen ? ' is-on' : ''}`}
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(o => !o)}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>보기 설정</span>
            </button>
            <button
              type="button"
              className="p3d-btn is-accent p3d-icon-btn"
              aria-label={canSharePng ? 'PNG 공유' : 'PNG 저장'}
              title={canSharePng ? 'PNG 공유' : 'PNG 저장'}
              disabled={sceneUnavailable || exporting}
              onClick={() => {
                if (canSharePng) void handleSharePng();
                else handleExportPng();
              }}
            >
              {canSharePng
                ? <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                : <Download className="w-3.5 h-3.5" aria-hidden="true" />}
            </button>
            {onClose && (
              <button type="button" className="p3d-btn p3d-close-btn" aria-label="3D 닫기" onClick={onClose}>
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </header>

        {exportError && (
          <div
            className="p3d-card"
            role="alert"
            style={{ alignSelf: 'flex-end', fontSize: '12px', fontWeight: 700, color: '#EA580C' }}
          >
            <span>{exportError}</span>
          </div>
        )}

        {drawerOpen && (
          <div className="p3d-mob-drawer" role="region" aria-label="3D 보기 설정">
            <Progress3DViewControls
              variant="mobile"
              mode={mode} theme={theme} sun={sun} activeCamera={activeCamera} xray={xray}
              showContext={showContext} hasContext={sceneData.contextBuildings.length > 0}
              hasSurroundings={Boolean(surroundings)}
              showSurroundRoads={showSurroundRoads}
              showSurroundBuildings={showSurroundBuildings}
              showWire={showWire} showLabels={showLabels}
              onMode={setMode} onTheme={setTheme} onSun={setSun}
              onCamera={handleMobileCamera}
              onToggleXray={toggleXray}
              onToggleContext={toggleContext}
              onToggleSurroundRoads={toggleSurroundRoads}
              onToggleSurroundBuildings={toggleSurroundBuildings}
              onToggleWire={toggleWire}
              onToggleLabels={toggleLabels}
            />
            <div className="p3d-mob-export-row">
              {canSharePng && (
                <button
                  type="button"
                  className="p3d-btn is-accent"
                  disabled={sceneUnavailable || exporting}
                  onClick={() => void handleSharePng()}
                >
                  <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>PNG 공유</span>
                </button>
              )}
              <button
                type="button"
                className={`p3d-btn${canSharePng ? '' : ' is-accent'}`}
                disabled={sceneUnavailable || exporting}
                onClick={handleExportPng}
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>PNG 저장</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {surroundings && !xray && !sceneUnavailable && (showSurroundRoads || showSurroundBuildings) && (
        <span className="p3d-osm-credit" aria-hidden="true">© OpenStreetMap</span>
      )}

      <button
        type="button"
        className="p3d-compass"
        onClick={handleAlignNorth}
        hidden={sceneUnavailable}
        title="정북 정렬 (N)"
        aria-label="방위 나침반 (정북 정렬)"
      >
        <span ref={compassDialRef} className="p3d-compass-dial" aria-hidden="true">
          <svg viewBox="0 0 48 48">
            <circle cx="24" cy="24" r="21" fill="none" stroke="currentColor" strokeOpacity="0.18" strokeWidth="1.2" />
            <line x1="24" y1="3" x2="24" y2="7" stroke="#EA580C" strokeWidth="1.8" />
            <line x1="24" y1="41" x2="24" y2="45" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.2" />
            <line x1="3" y1="24" x2="7" y2="24" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.2" />
            <line x1="41" y1="24" x2="45" y2="24" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.2" />
            <polygon points="24,10 28.2,24 24,21.5 19.8,24" fill="#EA580C" />
            <polygon points="24,38 28.2,24 24,26.5 19.8,24" fill="currentColor" fillOpacity="0.28" />
            <text x="24" y="13.5" textAnchor="middle" fontSize="7.5" fontWeight="800" fill="#EA580C" dy="-4.2">N</text>
          </svg>
        </span>
      </button>

      <footer className="p3d-bottom-hud">
        <button
          type="button"
          className="p3d-btn is-primary"
          onClick={togglePlay}
          disabled={timeline.length <= 1}
          aria-pressed={playing}
          aria-label={playing ? '일시정지' : '재생'}
          title={playing ? '일시정지 (Space)' : '재생 (Space)'}
        >
          {playing ? <Pause className="w-3.5 h-3.5" aria-hidden="true" /> : <Play className="w-3.5 h-3.5" aria-hidden="true" />}
          <span className="p3d-pc-only">{playing ? '일시정지' : '재생'}</span>
        </button>
        <div className="p3d-seg p3d-pc-only" role="group" aria-label="재생 속도">
          {([1, 2, 4] as const).map(s => (
            <button key={s} type="button" className={speed === s ? 'is-active' : undefined} aria-pressed={speed === s} onClick={() => setSpeed(s)}>{`${s}x`}</button>
          ))}
        </div>
        <span className="p3d-date-pill">{activeBasis}</span>
        <div className="p3d-slider-box">
          <input
            id="p3d-timeline-slider"
            name="timelineIndex"
            type="range"
            min={0}
            max={Math.max(0, timeline.length - 1)}
            value={Math.min(dateIdx, Math.max(0, timeline.length - 1))}
            disabled={timeline.length <= 1}
            aria-label="3D 기준일"
            aria-valuetext={activeBasis}
            onChange={e => { setPlaying(false); setDateIdx(Number(e.target.value)); }}
          />
          <div className="p3d-slider-meta">
            <span>{timeline[0] ?? '-'}</span>
            {timeline.length >= 3 && (
              <span className="p3d-pc-only">{timeline[Math.floor(timeline.length / 2)]}</span>
            )}
            {timeline.length >= 2 && (
              <span>{timeline[timeline.length - 1]}</span>
            )}
          </div>
        </div>
        <div className="p3d-legend p3d-pc-only">
          {theme === 'month' ? (
            <>
              {usedMonths.map(([ym, col]) => (
                <span key={ym} className="p3d-legend-item">
                  <i className="p3d-swatch" style={{ background: col }} />
                  {`${ym.slice(2, 4)}.${ym.slice(5, 7)}월`}
                </span>
              ))}
              <span className="p3d-legend-item"><i className="p3d-swatch is-glass" />미타설</span>
            </>
          ) : (
            <>
              <span className="p3d-legend-item"><i className="p3d-swatch" style={{ background: '#EA580C' }} />최근 타설</span>
              <span className="p3d-legend-item"><i className="p3d-swatch" style={{ background: isDark ? '#D6D9E0' : '#EFECE4' }} />타설 완료</span>
              <span className="p3d-legend-item"><i className="p3d-swatch is-glass" />미타설</span>
            </>
          )}
        </div>
      </footer>
    </div>
  );

  return !embedded && typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
