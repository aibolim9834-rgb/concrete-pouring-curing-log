'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, SlidersHorizontal, X } from 'lucide-react';
import { shortDate } from '@/lib/date-only';
import type { ProgressBuilding } from '@/lib/pouring-progress';
import type { Site } from '@/lib/types';
import {
  build3DTimeline,
  compute3DKpi,
  getCachedSite3DLayout,
  hasOnlyBasementPours,
  loadSite3DLayout,
  Progress3DMode,
  Progress3DSun,
  Progress3DTheme,
  resolve3DScene,
  Site3DLayout,
} from '@/lib/progress-3d';
import {
  CameraPreset,
  mountProgress3DScene,
  Progress3DController,
  Progress3DHoverInfo,
} from '@/lib/progress-3d-scene';

export interface Progress3DModalProps {
  site: Site;
  buildings: ProgressBuilding[];
  initialBasis: string;
  onClose: () => void;
}

const CAMERA_PRESETS: readonly { key: CameraPreset; label: string }[] = [
  { key: 'hero', label: '남서 조감' },
  { key: 'se', label: '남동 조감' },
  { key: 'focus', label: '주동 근접' },
  { key: 'top', label: '단지 평면' },
];

function Progress3DTooltip({ info }: { info: Progress3DHoverInfo }): React.ReactElement {
  const diffText = info.diffDays === null
    ? ''
    : info.diffDays === 0
      ? '일치'
      : info.diffDays < 0
        ? `${Math.abs(info.diffDays)}일 빠름`
        : `${info.diffDays}일 늦음`;
  const left = typeof window !== 'undefined' ? Math.min(window.innerWidth - 205, Math.max(12, info.x + 14)) : info.x + 14;
  const top = typeof window !== 'undefined' ? Math.min(window.innerHeight - 135, Math.max(12, info.y - 12)) : info.y - 12;

  return (
    <div className="p3d-tooltip" style={{ left, top }} role="status">
      <div className="p3d-tt-head">
        <i className="p3d-tt-dot" style={{ background: info.poured ? info.color : 'transparent' }} />
        <span>{`${info.buildingLabel} ${info.stageName}`}</span>
      </div>
      <div className="p3d-tt-row">
        <span>상태</span>
        <strong>{info.poured ? (info.simulated ? '완공 시뮬레이션' : '타설 완료') : '미타설'}</strong>
      </div>
      <div className="p3d-tt-row">
        <span>타설일</span>
        <strong>{info.poured ? shortDate(info.date, '.') : '-'}</strong>
      </div>
      {info.plannedDate && (
        <div className="p3d-tt-row">
          <span>예정일</span>
          <strong>{shortDate(info.plannedDate, '.')}</strong>
        </div>
      )}
      {diffText && (
        <div className="p3d-tt-row">
          <span>예정 대비</span>
          <strong className={info.diffDays! <= 0 ? 'is-fast' : 'is-late'}>{diffText}</strong>
        </div>
      )}
    </div>
  );
}

interface ViewControlsProps {
  mode: Progress3DMode;
  theme: Progress3DTheme;
  sun: Progress3DSun;
  xray: boolean;
  showContext: boolean;
  hasContext: boolean;
  showWire: boolean;
  showLabels: boolean;
  onMode: (m: Progress3DMode) => void;
  onTheme: (t: Progress3DTheme) => void;
  onSun: (s: Progress3DSun) => void;
  onCamera: (p: CameraPreset) => void;
  onToggleXray: () => void;
  onToggleContext: () => void;
  onToggleWire: () => void;
  onToggleLabels: () => void;
}

function Progress3DViewControls(props: ViewControlsProps): React.ReactElement {
  return (
    <div className="p3d-controls-grid">
      <div className="p3d-seg" role="group" aria-label="공정 모드">
        <button type="button" className={props.mode === 'actual' ? 'is-active' : undefined} onClick={() => props.onMode('actual')}>실제 현황</button>
        <button type="button" className={props.mode === 'sim' ? 'is-active' : undefined} onClick={() => props.onMode('sim')}>완공 시뮬레이션</button>
      </div>
      <div className="p3d-seg" role="group" aria-label="3D 테마">
        <button type="button" className={props.theme === 'dark' ? 'is-active' : undefined} onClick={() => props.onTheme('dark')}>다크 스튜디오</button>
        <button type="button" className={props.theme === 'maquette' ? 'is-active' : undefined} onClick={() => props.onTheme('maquette')}>건축 모형</button>
        <button type="button" className={props.theme === 'month' ? 'is-active' : undefined} onClick={() => props.onTheme('month')}>월별 색</button>
      </div>
      <div className="p3d-seg" role="group" aria-label="태양 각도">
        <button type="button" className={props.sun === 'morning' ? 'is-active' : undefined} onClick={() => props.onSun('morning')}>오전</button>
        <button type="button" className={props.sun === 'noon' ? 'is-active' : undefined} onClick={() => props.onSun('noon')}>오후</button>
        <button type="button" className={props.sun === 'golden' ? 'is-active' : undefined} onClick={() => props.onSun('golden')}>노을</button>
      </div>
      <div className="p3d-preset-row" role="group" aria-label="카메라 시점">
        {CAMERA_PRESETS.map(p => (
          <button key={p.key} type="button" className="p3d-btn" onClick={() => props.onCamera(p.key)}>{p.label}</button>
        ))}
      </div>
      <div className="p3d-toggle-row" role="group" aria-label="표시 옵션">
        <button type="button" className={`p3d-btn${props.xray ? ' is-on' : ''}`} onClick={props.onToggleXray}>지하 투시</button>
        {props.hasContext && (
          <button type="button" className={`p3d-btn${props.showContext ? ' is-on' : ''}`} onClick={props.onToggleContext}>인접 동</button>
        )}
        <button type="button" className={`p3d-btn${props.showWire ? ' is-on' : ''}`} onClick={props.onToggleWire}>미타설 유리</button>
        <button type="button" className={`p3d-btn${props.showLabels ? ' is-on' : ''}`} onClick={props.onToggleLabels}>동 라벨</button>
      </div>
    </div>
  );
}

export function Progress3DModal({ site, buildings, initialBasis, onClose }: Progress3DModalProps): React.ReactElement {
  const viewportRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<Progress3DController | null>(null);

  const cachedInitial = getCachedSite3DLayout(site.id);
  const [layout, setLayout] = useState<Site3DLayout | null>(() => cachedInitial ?? null);
  const [layoutLoaded, setLayoutLoaded] = useState<boolean>(() => cachedInitial !== undefined);
  const [webglError, setWebglError] = useState('');
  const [mode, setMode] = useState<Progress3DMode>('actual');
  // 사용자 요청에 따라 다크 스튜디오를 기본 테마로 시작한다.
  const [theme, setTheme] = useState<Progress3DTheme>('dark');
  const [sun, setSun] = useState<Progress3DSun>('noon');
  // 지상 타설 없이 지하(버림·기초·B1F~)만 완료된 초기 현장은 열자마자 타설 상태가 보이도록 지하 투시를 기본 활성화한다.
  const [xray, setXray] = useState<boolean>(() => hasOnlyBasementPours(buildings, initialBasis));
  const [showContext, setShowContext] = useState(true);
  const [showWire, setShowWire] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(2);
  const [dateIdx, setDateIdx] = useState(0);
  const [hoverInfo, setHoverInfo] = useState<Progress3DHoverInfo | null>(null);
  const [usedMonths, setUsedMonths] = useState<[string, string][]>([]);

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

  // Esc 닫기 (배경 스크롤 차단은 .p3d-overlay의 overscroll-behavior로 처리해 body 전체 레이아웃 재계산을 피한다)
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const sceneData = useMemo(
    () => resolve3DScene(buildings, layout, initialBasis),
    [buildings, layout, initialBasis],
  );

  const timeline = useMemo(
    () => build3DTimeline(sceneData.buildings, mode, initialBasis),
    [sceneData.buildings, mode, initialBasis],
  );

  useEffect(() => {
    setPlaying(false);
    setDateIdx(Math.max(0, timeline.length - 1));
  }, [timeline]);

  const activeBasis = timeline[Math.min(dateIdx, Math.max(0, timeline.length - 1))] ?? initialBasis;
  const kpi = useMemo(() => compute3DKpi(sceneData.buildings, activeBasis, mode), [sceneData.buildings, activeBasis, mode]);

  // Three.js WebGL 씬 마운트 및 언마운트 시 GPU 리소스 완전 해제
  useEffect(() => {
    if (!layoutLoaded || !viewportRef.current) return;
    setWebglError('');
    try {
      const ctrl = mountProgress3DScene(viewportRef.current, sceneData, {
        onHover: setHoverInfo,
        labelsContainer: labelsRef.current,
      });
      controllerRef.current = ctrl;
      return () => {
        ctrl.dispose();
        controllerRef.current = null;
      };
    } catch {
      setWebglError('이 기기에서 WebGL 3D 화면을 표시할 수 없습니다.');
      return undefined;
    }
  }, [layoutLoaded, sceneData]);

  // 상태 변경 시 씬 머티리얼·조명·층 표시 갱신
  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const res = ctrl.update({ basis: activeBasis, mode, theme, sun, xray, showContext, showWire, showLabels });
    setUsedMonths(res.usedMonths);
  }, [layoutLoaded, sceneData, activeBasis, mode, theme, sun, xray, showContext, showWire, showLabels]);

  // 타임라인 자동 재생
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setDateIdx(prev => {
        if (prev >= timeline.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, Math.round(135 / speed));
    return () => clearInterval(timer);
  }, [playing, speed, timeline.length]);

  const togglePlay = (): void => {
    if (!playing && dateIdx >= timeline.length - 1) setDateIdx(0);
    setPlaying(p => !p);
  };

  const handleExportPng = (): void => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const url = ctrl.exportPng(
      `${site.name} · 3D 타설현황`,
      `${activeBasis} 기준  |  완료 ${kpi.done}/${kpi.total}층 (${kpi.percent.toFixed(1)}%)`,
      theme === 'dark',
    );
    const a = document.createElement('a');
    a.download = `${site.name}_3D타설현황_${activeBasis}.png`;
    a.href = url;
    a.click();
  };

  const isDark = theme === 'dark';

  return (
    <div className={`p3d-overlay${isDark ? ' is-dark' : ''}`} role="dialog" aria-modal="true" aria-label={`${site.name} 3D 타설현황`}>
      <div ref={viewportRef} className="p3d-viewport" />

      {webglError && (
        <div className="p3d-error-box" role="alert">
          <p>{webglError}</p>
          <button type="button" className="p3d-btn is-accent" onClick={onClose}>닫기</button>
        </div>
      )}

      <div ref={labelsRef} className="p3d-labels-layer" hidden={!showLabels || !!webglError} aria-hidden="true" />

      {hoverInfo && <Progress3DTooltip info={hoverInfo} />}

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
              mode={mode} theme={theme} sun={sun} xray={xray}
              showContext={showContext} hasContext={sceneData.contextBuildings.length > 0}
              showWire={showWire} showLabels={showLabels}
              onMode={setMode} onTheme={setTheme} onSun={setSun}
              onCamera={preset => controllerRef.current?.setCameraPreset(preset)}
              onToggleXray={() => setXray(v => !v)}
              onToggleContext={() => setShowContext(v => !v)}
              onToggleWire={() => setShowWire(v => !v)}
              onToggleLabels={() => setShowLabels(v => !v)}
            />
            <button type="button" className="p3d-btn is-accent" onClick={handleExportPng} disabled={!!webglError}>
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>PNG</span>
            </button>
            <button type="button" className="p3d-btn p3d-close-btn" aria-label="3D 닫기" onClick={onClose}>
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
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
            <button type="button" className="p3d-btn p3d-close-btn" aria-label="3D 닫기" onClick={onClose}>
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {drawerOpen && (
          <div className="p3d-mob-drawer" role="region" aria-label="3D 보기 설정">
            <Progress3DViewControls
              mode={mode} theme={theme} sun={sun} xray={xray}
              showContext={showContext} hasContext={sceneData.contextBuildings.length > 0}
              showWire={showWire} showLabels={showLabels}
              onMode={setMode} onTheme={setTheme} onSun={setSun}
              onCamera={preset => { controllerRef.current?.setCameraPreset(preset); setDrawerOpen(false); }}
              onToggleXray={() => setXray(v => !v)}
              onToggleContext={() => setShowContext(v => !v)}
              onToggleWire={() => setShowWire(v => !v)}
              onToggleLabels={() => setShowLabels(v => !v)}
            />
          </div>
        )}
      </div>

      <footer className="p3d-bottom-hud">
        <button type="button" className="p3d-btn is-primary" onClick={togglePlay} disabled={timeline.length <= 1}>
          {playing ? <Pause className="w-3.5 h-3.5" aria-hidden="true" /> : <Play className="w-3.5 h-3.5" aria-hidden="true" />}
          <span className="p3d-pc-only">{playing ? '일시정지' : '재생'}</span>
        </button>
        <div className="p3d-seg p3d-pc-only" role="group" aria-label="재생 속도">
          {([1, 2, 4] as const).map(s => (
            <button key={s} type="button" className={speed === s ? 'is-active' : undefined} onClick={() => setSpeed(s)}>{`${s}x`}</button>
          ))}
        </div>
        <span className="p3d-date-pill">{activeBasis}</span>
        <div className="p3d-slider-box">
          <input
            type="range"
            min={0}
            max={Math.max(0, timeline.length - 1)}
            value={Math.min(dateIdx, Math.max(0, timeline.length - 1))}
            disabled={timeline.length <= 1}
            aria-label="3D 기준일"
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
        <button type="button" className="p3d-btn is-accent p3d-mob-only" onClick={handleExportPng} disabled={!!webglError} aria-label="PNG 저장">
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </footer>
    </div>
  );
}
