'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { difference, gap, shortDate } from '@/lib/date-only';
import { previousStageId } from '@/lib/progress-schedule';
import { ShortDateInput } from './ShortDateInput';
import { askConfirm } from './ConfirmDialog';
import { ProgressPrint } from './ProgressPrint';
import { ProgressStructure } from './ProgressStructure';
import { ExportMenu } from './ExportMenu';
import { NavBuilding, ProgressBuildingNav, ProgressFloatingHeader } from './ProgressBuildingNav';
import { inlineDateRecord } from '@/lib/inline-date';
import { applyMonthColor, clearProgressColor, fillMonthColors, progressColor, recentProgressColors, setProgressColor } from '@/lib/progress-color';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { Site } from '@/lib/types';
import { buildingLabel, completedStages, computeProgressRowSnapDelta, downloadFile, emptyProgress, ProgressDocument, validDate } from '@/lib/pouring-progress';
import { reorderBuildings } from '@/lib/progress-structure';
import { parsePourDateList, pourDates, pourDatesLabel, PROGRESS_COLUMNS, progressSheetOptions, progressSheetRows, setPourDates } from '@/lib/progress-entries';
import { fetchCloudProgress, isProgressConflictError, isProgressMismatchError, loadProgress, ProgressSnapshot, readCachedProgress, saveProgressWithRebase } from '@/lib/progress-storage';
import { rebaseCellChanges } from '@/lib/progress-rebase';
import { describeError, isPageLeaving, logEvent, tracked } from '@/lib/event-log';
import { cloudStorageEnabled } from '@/lib/cloud-storage';
import { XLSX_TYPE, xlsxFile } from '@/lib/xlsx';
import { progressImage } from '@/lib/progress-image';

import { progressEditor, visibleSelection } from '@/lib/progress-editor';
import { prefetchSite3DLayout } from '@/lib/progress-3d';

const loadProgress3DModal = (): Promise<typeof import('./Progress3DModal')> => import('./Progress3DModal');
const Progress3DModal = dynamic(() => loadProgress3DModal().then(m => m.Progress3DModal), { ssr: false });

/** 3D 모달 열림 상태를 격리해 버튼 클릭 시 타설현황 표 전체가 리렌더링되지 않게 한다. */
function Progress3DLauncher({
  site,
  buildings,
  basis,
  disabled,
  canOpen,
}: {
  site: Site;
  buildings: ProgressDocument['buildings'];
  basis: string;
  disabled: boolean;
  canOpen: boolean;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [site.id]);
  const prefetch = (): void => {
    if (!canOpen) return;
    void loadProgress3DModal();
    prefetchSite3DLayout(site.id);
  };
  return (
    <>
      <button
        type="button"
        className="ui-button progress-3d-trigger"
        disabled={disabled}
        onPointerEnter={prefetch}
        onFocus={prefetch}
        onClick={() => setOpen(true)}
      >3D 보기</button>
      {open && canOpen && (
        <Progress3DModal site={site} buildings={buildings} initialBasis={basis} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

const cn = (...values: (string | false | null | undefined)[]) => twMerge(clsx(values));
const defaultColor = '#ffffff';
// The five standard colors the sites actually use (2026-11-11 count); any other color shows among the recent ones.
const standardColors = [
  { name: '주황', value: '#FFC000' },
  { name: '노랑', value: '#FFFF00' },
  { name: '연두', value: '#92D050' },
  { name: '파랑', value: '#0070C0' },
  { name: '보라', value: '#7030A0' },
];
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const ink = (hex: string) => {
  const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  const luminance = channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  return (luminance + .05) / .05 >= 1.05 / (luminance + .05) ? '#000000' : '#ffffff';
};
const panelKey = 'cp_progress_structure_panel';
// onPrint: the app checks that the data loaded and nothing is mid-edit, then prints this table.
interface Props { site: Site; readOnly?: boolean; onWorkPending?: (pending: boolean) => void; onPrint?: () => void }
export function PouringProgress({ site, readOnly = false, onWorkPending, onPrint }: Props) {
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(() => (
    cloudStorageEnabled() && typeof readCachedProgress === 'function' ? readCachedProgress(site.id) : null
  ));
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [imaging, setImaging] = useState(false);
  const [stale, setStale] = useState(false);
  const lock = useRef(false);
  const [basis, setBasis] = useState(today);
  const [filter, setFilter] = useState('all');
  // PC에서는 동·층 관리 패널을 기본 열림으로 시작하고, 사용자가 닫거나 연 상태를 브라우저에 기억합니다.
  const [panel, setPanel] = useState<'structure' | null>(() => {
    try {
      const saved = localStorage.getItem(panelKey);
      if (saved === 'closed') return null;
      if (saved === 'open') return 'structure';
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 760px)').matches) return null;
      return 'structure';
    } catch {
      return 'structure';
    }
  });
  useEffect(() => { try { localStorage.setItem(panelKey, panel ? 'open' : 'closed'); } catch { /* the panel still works without storage */ } }, [panel]);
  const [multiple, setMultiple] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [pourDraft, setPourDraft] = useState('');
  const [inlineEdit, setInlineEdit] = useState<{key:string;bid:string;sid:string;field:'actual'|'planned';value:string;error:string;add?:boolean;list?:boolean}|null>(null);
  const workPending = saving || !!inlineEdit;
  useEffect(() => {
    onWorkPending?.(workPending);
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    if (workPending) window.addEventListener('beforeunload', prevent);
    return () => { onWorkPending?.(false); if (workPending) window.removeEventListener('beforeunload', prevent); };
  }, [workPending, onWorkPending]);
  const inlineDateRef = useRef<HTMLInputElement>(null);
  const inlineKeyRef = useRef<string|null>(null);
  const inlineSavingRef = useRef(false);
  const inlineAutoSaveRef = useRef<ReturnType<typeof setTimeout>|null>(null);
  function clearInlineAutoSave() { if(inlineAutoSaveRef.current!==null){clearTimeout(inlineAutoSaveRef.current);inlineAutoSaveRef.current=null;} }
  useEffect(()=>()=>{clearInlineAutoSave();inlineKeyRef.current=null;},[]);
  const cellNodes = useRef(new Map<string,HTMLButtonElement>());
  const colorToolsRef = useRef<HTMLDivElement>(null);
  const colorInputRef = useRef<HTMLInputElement>(null);
  const pendingPickedColorRef = useRef<string | null>(null);
  const chooseColorRef = useRef<(nextColor: string) => Promise<void>>(async () => {});
  const stickyRef = useRef<HTMLDivElement>(null), tableWrapRef = useRef<HTMLDivElement>(null);
  // The caret goes to the end, so a typed first digit is followed by the next one and F2 edits from the end as in a spreadsheet.
  const inlineEditKey = inlineEdit?.key;
  useEffect(() => {
    const field = inlineDateRef.current;
    if (!inlineEditKey || !field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [inlineEditKey]);
  const [color, setColor] = useState(defaultColor);
  const [history, setHistory] = useState<ProgressDocument[]>([]);
  const [buildingId, setBuildingId] = useState('');
  const [addingBuilding, setAddingBuilding] = useState(false);
  const [stageId, setStageId] = useState('');
  const [isPhone, setIsPhone] = useState(false);
  const [mobileEditorOpen, setMobileEditorOpen] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 760px)');
    const sync = () => setIsPhone(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);
  const structureEditingRef = useRef(false);
  const handleStructureEditing = useCallback((editing: boolean) => { structureEditingRef.current = editing; }, []);
  const lastSyncAtRef = useRef(0);
  const snapshotRef = useRef<ProgressSnapshot | null>(null); snapshotRef.current = snapshot;
  const staleRef = useRef(false); staleRef.current = stale;
  const filterRef = useRef('all'); filterRef.current = filter;
  const selectedRef = useRef<string[]>([]); selectedRef.current = selected;
  const buildingIdRef = useRef(''); buildingIdRef.current = buildingId;
  const stageIdRef = useRef(''); stageIdRef.current = stageId;
  const document = snapshot?.document || emptyProgress();
  const filteredBuildings = document.buildings.filter(b => filter === 'all' || b.id === filter);
  const activeMobileBuildingId = isPhone && document.buildings.length > 1
    ? (filter !== 'all' && document.buildings.some(b => b.id === filter)
      ? filter
      : (document.buildings.some(b => b.id === buildingId) ? buildingId : document.buildings[0].id))
    : undefined;
  const visible = activeMobileBuildingId ? document.buildings.filter(b => b.id === activeMobileBuildingId) : filteredBuildings;
  const activeMobileLabel = activeMobileBuildingId
    ? (buildingLabel(visible[0]?.name || '').replace(/\s*[(（].*$/, '') || buildingLabel(visible[0]?.name || ''))
    : '';
  const [selectedBuildingId, selectedStageId] = selected.length === 1 ? selected[0].split(':') : [];
  const selectedBuilding = document.buildings.find(b => b.id === selectedBuildingId);
  const selectedStage = selectedBuilding?.stages.find(s => s.id === selectedStageId);
  const selectedRecord = selectedBuilding?.records[selectedStageId];
  const previousStage = (next: ProgressDocument,bid:string,sid:string) => { const b=next.buildings.find(b=>b.id===bid); return b ? previousStageId(b,sid) : ''; };
  const entryReport = visible.flatMap(b => b.stages.flatMap(s => {
    const r = b.records[s.id];
    return r?.date ? (r.entries || []).map(e => ({ b: buildingLabel(b.name), s: s.name, date: r.date, entry: e })) : [];
  }));

  useEffect(() => {
    // The selection bar sticks under the app header, whose height changes when it wraps.
    // In a short window the header scrolls away instead of sticking, so it then counts as 0.
    const header = window.document.querySelector<HTMLElement>('.concrete-app > header'), bar = stickyRef.current;
    if (!header || !bar) return;
    const root = window.document.documentElement.style;
    // The toolbar block stops sticking when it would take over half the window (an open 구역 내역, a short window).
    const update = () => {
      const isSidebar = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 761px)').matches;
      root.setProperty('--app-header-height', `${!isSidebar && getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0}px`);
      bar.toggleAttribute('data-tall', bar.offsetHeight > window.innerHeight * 0.5);
      root.setProperty('--selection-bar-height', `${getComputedStyle(bar).position === 'sticky' ? bar.offsetHeight : 0}px`);
    };
    const observer = new ResizeObserver(update); observer.observe(header); observer.observe(bar); update();
    window.addEventListener('resize', update);
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, []);
  const editingCell = !!inlineEdit;
  useEffect(() => {
    if (!editingCell) return;
    // Pressing outside the cell editor closes or saves it on blur, which re-enables the toolbars at once.
    // The click that follows must not then act on a button that was disabled when it was pressed (a color swatch, say).
    const press = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(':disabled')) return;
      const swallow = (c: MouseEvent) => { c.preventDefault(); c.stopPropagation(); };
      window.document.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => window.document.removeEventListener('click', swallow, true), 1000);
    };
    // 입력란이 비활성화(충돌 등)되거나 포커스가 빠져도 Esc로 인라인 입력을 닫을 수 있게 한다.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || lock.current) return;
      e.preventDefault();
      clearInlineAutoSave(); inlineKeyRef.current = null;
      setInlineEdit(null);
      setNotice('셀 입력을 취소했습니다.');
    };
    window.document.addEventListener('pointerdown', press, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.document.removeEventListener('pointerdown', press, true);
      window.removeEventListener('keydown', esc);
    };
  }, [editingCell]);
  useEffect(() => {
    // When the one-row color strip overflows, a plain mouse wheel scrolls it sideways; at either end the page scrolls as usual.
    const strip = colorToolsRef.current;
    if (!strip) return;
    const wheel = (e: WheelEvent) => {
      if (e.deltaX || e.shiftKey || e.ctrlKey || strip.scrollWidth <= strip.clientWidth) return;
      const before = strip.scrollLeft; strip.scrollLeft += e.deltaY;
      if (strip.scrollLeft !== before) e.preventDefault();
    };
    strip.addEventListener('wheel', wheel, { passive: false });
    return () => strip.removeEventListener('wheel', wheel);
  }, []);

  function resetEditor(next: ProgressDocument, preferredId?: string) {
    clearInlineAutoSave(); inlineKeyRef.current = null; pendingPickedColorRef.current = null;
    const editor = progressEditor(next, preferredId);
    setBuildingId(editor.buildingId);
    setStageId(editor.stageId); setSelected([]);
    setInlineEdit(null);
  }
  const resetEditorRef = useRef(resetEditor);
  resetEditorRef.current = resetEditor;

  useEffect(() => {
    let active = true;
    const cached = cloudStorageEnabled() && typeof readCachedProgress === 'function' ? readCachedProgress(site.id) : null;
    if (cached) {
      setSnapshot(cached); setStale(false); resetEditorRef.current(cached.document);
      const first = cached.document.buildings[0];
      if (first) { const stage = completedStages(first, today())[0] || first.stages.find(s => s.id === 'f1') || first.stages[0]; if (stage) { selectRecord(cached.document, first.id, stage.id); revealCell(`${first.id}:${stage.id}:actual`); } }
    }
    // Preserve local originals when importing existing records into cloud storage.
    loadProgress(site.id, cloudStorageEnabled()).then(value => { if (active) {
      lastSyncAtRef.current = Date.now();
      // 캐시 화면에서 이미 편집·저장을 시작했다면 진행 중인 편집을 덮어쓰지 않고 저장 시점의 버전 검사에 맡긴다.
      if (cached && (lock.current || inlineKeyRef.current || structureEditingRef.current)) return;
      if (cached && value.mode === cached.mode && value.revision === cached.revision) return;
      setSnapshot(value); setStale(false); resetEditorRef.current(value.document);
      const first = value.document.buildings[0];
      if (first) { const stage = completedStages(first, today())[0] || first.stages.find(s => s.id === 'f1') || first.stages[0]; if (stage) { selectRecord(value.document, first.id, stage.id); revealCell(`${first.id}:${stage.id}:actual`); } }
    } }).catch(e => { if (!active || isPageLeaving()) return; const d = describeError(e); logEvent({ page: '타설현황', action: '타설현황 불러오기', outcome: isProgressMismatchError(e) ? 'warn' : 'error', siteId: site.id, message: d.message, code: d.code, detail: d.detail }); setStale(true); setError(e instanceof Error ? e.message : '현황을 불러오지 못했습니다. 원본은 유지됩니다. 새로 불러오기를 눌러주세요.'); });
    const changed = (e: StorageEvent) => { if (e.key === null || e.key === `cp_pouring_progress_v1:${site.id}`) { setStale(true); setError('다른 탭에서 현황을 변경했습니다. 새로 불러온 뒤 다시 입력해주세요.'); } };
    window.addEventListener('storage', changed);
    return () => { active = false; clearInlineAutoSave(); inlineKeyRef.current=null; window.removeEventListener('storage', changed); };
  }, [site.id]);

  // 다른 창·탭에서 돌아왔을 때 편집 중이 아니면 서버 최신본을 조용히 확인해 반영한다.
  useEffect(() => {
    if (!cloudStorageEnabled()) return;
    let active = true;
    const refreshOnReturn = () => {
      if (window.document.visibilityState === 'hidden') return;
      const current = snapshotRef.current;
      if (!current || current.mode !== 'cloud' || lock.current || staleRef.current || inlineKeyRef.current || structureEditingRef.current) return;
      if (Date.now() - lastSyncAtRef.current < 5000) return;
      lastSyncAtRef.current = Date.now();
      void fetchCloudProgress(site.id).then(latest => {
        if (!active || lock.current || staleRef.current || inlineKeyRef.current || structureEditingRef.current) return;
        const now = snapshotRef.current;
        if (!now || latest.revision <= now.revision) return;
        lastSyncAtRef.current = Date.now();
        setSnapshot(latest); setHistory([]); setError('');
        const doc = latest.document;
        if (filterRef.current !== 'all' && !doc.buildings.some(b => b.id === filterRef.current)) setFilter('all');
        const keptSelected = selectedRef.current.filter(key => {
          const [bid, sid] = key.split(':');
          return doc.buildings.some(b => b.id === bid && b.stages.some(s => s.id === sid));
        });
        if (keptSelected.length) {
          setSelected(keptSelected);
          if (keptSelected.length === 1) {
            const [bid, sid] = keptSelected[0].split(':');
            setBuildingId(bid); setStageId(sid);
            setColor(doc.buildings.find(b => b.id === bid)?.records[sid]?.color || defaultColor);
          } else if (!doc.buildings.some(b => b.id === buildingIdRef.current)) {
            const [bid, sid] = keptSelected[0].split(':');
            setBuildingId(bid); setStageId(sid);
          }
        } else if (!doc.buildings.some(b => b.id === buildingIdRef.current)) {
          resetEditorRef.current(doc);
        } else {
          setSelected([]);
          if (!doc.buildings.find(b => b.id === buildingIdRef.current)?.stages.some(s => s.id === stageIdRef.current)) setStageId('');
        }
        setNotice('다른 화면의 최신 변경을 반영했습니다.');
      }).catch(() => { /* 백그라운드 복귀 확인 실패는 무시하고 실제 저장 시점에 검증한다. */ });
    };
    window.document.addEventListener('visibilitychange', refreshOnReturn);
    window.addEventListener('focus', refreshOnReturn);
    return () => {
      active = false;
      window.document.removeEventListener('visibilitychange', refreshOnReturn);
      window.removeEventListener('focus', refreshOnReturn);
    };
  }, [site.id]);

  async function commitDoc(
    next: ProgressDocument,
    remember = true,
    rebase?: (base: ProgressDocument, latest: ProgressDocument) => ProgressDocument | null,
  ): Promise<{ document: ProgressDocument; rebased: boolean } | null> {
    if (!snapshot || lock.current) return null;
    if (readOnly) { setError('종료된 현장은 읽기 전용입니다. 고치려면 먼저 "다시 진행"으로 바꿔주세요.'); return null; }
    if (stale) { logEvent({ page: '타설현황', action: '타설현황 저장', outcome: 'warn', siteId: site.id, message: '다른 탭에서 변경되어 저장을 막음' }); setError('다른 탭에서 변경되었습니다. 새로 불러온 뒤 다시 입력해주세요.'); return null; }
    lock.current = true; setSaving(true); setError(''); setNotice('');
    try {
      const { snapshot: saved, rebased } = await tracked(
        { page: '타설현황', action: '타설현황 저장', siteId: site.id, target: `revision ${snapshot.revision ?? '-'}` },
        () => saveProgressWithRebase(site.id, snapshot, next, rebase),
        value => `revision ${value.snapshot.revision}${value.rebased ? ' (재적용)' : ''}`,
      );
      lastSyncAtRef.current = Date.now();
      if (remember) setHistory(h => rebased ? [] : [...h.slice(-19), snapshot.document]);
      setSnapshot(saved);
      setNotice(rebased ? '최신 현황에 반영해 저장했습니다.' : '저장했습니다.');
      return { document: saved.document, rebased };
    } catch (e) {
      if (isProgressConflictError(e)) {
        setStale(true);
        setInlineEdit(cur => cur ? { ...cur, error: '다른 화면에서 변경되었습니다. 위쪽 ‘새로 불러오기’를 눌러주세요.' } : null);
      }
      setError(e instanceof Error ? e.message : '저장에 실패했습니다. 브라우저 저장 공간과 연결 상태를 확인해주세요.');
      return null;
    } finally { lock.current = false; setSaving(false); }
  }
  async function reload() {
    if (lock.current) return;
    try { const value = await (snapshot?.mode === 'cloud' ? fetchCloudProgress(site.id) : loadProgress(site.id, cloudStorageEnabled())); lastSyncAtRef.current = Date.now(); setSnapshot(value); setStale(false); setHistory([]); setSelected([]); setFilter('all'); resetEditor(value.document); setError(''); setNotice('최신 현황을 불러왔습니다.'); }
    catch(e) { const d = describeError(e); logEvent({ page: '타설현황', action: '타설현황 새로 불러오기', outcome: isProgressMismatchError(e) ? 'warn' : 'error', siteId: site.id, message: d.message, code: d.code, detail: d.detail }); setStale(true); setError(e instanceof Error ? e.message : '불러오기에 실패했습니다. 연결 또는 저장 데이터를 확인해주세요.'); }
  }
  function selectRecord(next: ProgressDocument, bid: string, sid: string) {
    setBuildingId(bid); setStageId(sid);
    const record = next.buildings.find(b => b.id === bid)?.records[sid];
    setColor(record?.color || defaultColor);
    setSelected([`${bid}:${sid}`]);
  }
  function selectCell(bid: string, sid: string) {
    clearInlineAutoSave();inlineKeyRef.current=null;pendingPickedColorRef.current=null;
    setInlineEdit(null);
    const key = `${bid}:${sid}`;
    const nextSelection = multiple ? selected.includes(key) ? selected.filter(x => x !== key) : [...selected, key] : [key];
    setSelected(nextSelection);
    setMobileEditorOpen(nextSelection.length > 0);
    const [editBuilding, editStage] = nextSelection.length === 1 ? nextSelection[0].split(':') : [bid, sid];
    setBuildingId(editBuilding); setStageId(editStage);
    const record = document.buildings.find(b => b.id === editBuilding)?.records[editStage];
    setColor(record?.color || defaultColor);
    setError('');
  }
  // `typed` is the digit that started the edit from a selected cell; it replaces the old date like a spreadsheet does.
  function beginInline(bid:string,sid:string,field:'actual'|'planned',add=false,typed?:string) {
    if (saving || stale || readOnly || lock.current) return;
    const b=document.buildings.find(b=>b.id===bid),r=b?.records[sid];
    if (!b?.stages.some(s=>s.id===sid)) return;
    setMultiple(false); selectRecord(document,bid,sid);
    clearInlineAutoSave();inlineKeyRef.current=bid+':'+sid+':'+field;
    // Multi-date cells edit all dates as one comma-separated line.
    const list=field==='actual' && !!r?.dates && !add;
    setInlineEdit({key:bid+':'+sid+':'+field,bid,sid,field,value:list?pourDates(r).map(d=>shortDate(d)).join(', '):typed ?? (add?'':(field==='planned'?r?.plannedDate:r?.date)||''),error:'',add,list});
    setNotice(list?'날짜를 쉼표로 구분해 고치거나 지우고 Enter로 저장합니다. · Esc로 입력 취소':add?'추가할 타설일을 입력하면 자동 저장됩니다. · Esc로 입력 취소':'날짜 입력을 마치면 자동 저장됩니다. · Esc로 입력 취소');
  }
  function setInlineValue(value:string) {
    clearInlineAutoSave();
    if (!inlineEdit || inlineSavingRef.current) return;
    setInlineEdit({...inlineEdit,value,error:''});
  }
  function focusCell(key:string) { requestAnimationFrame(()=>cellNodes.current.get(key)?.focus({preventScroll:true})); }
  // On opening, the latest poured floor is selected but sits below the first screen in a tall table (roof rows come first).
  // It is brought to the middle of the screen when it is out of view, and takes the cursor so typing a date starts there.
  // The cell exists only after the loaded table renders, so the request waits here for the effect below.
  const revealRef = useRef<string|null>(null);
  function revealCell(key:string) { revealRef.current=key; }
  useEffect(()=>{
    const node=revealRef.current && cellNodes.current.get(revealRef.current);
    if(!node)return;
    revealRef.current=null;
    const bar=stickyRef.current, wrap=tableWrapRef.current;
    const head=wrap?.querySelector('thead');
    const preSticky=bar && getComputedStyle(bar).position==='sticky' ? bar.getBoundingClientRect().bottom : 0;
    const preFloatBottom=preSticky + (head ? head.getBoundingClientRect().height : 0);
    const box=node.getBoundingClientRect();
    if(box.top<preFloatBottom || box.bottom>window.innerHeight || box.left<0 || box.right>window.innerWidth) {
      node.scrollIntoView({block:'center',inline:'center'});
    }
    const snapToRowBoundary = () => {
      if (!bar || !wrap || !head || getComputedStyle(bar).position !== 'sticky') return;
      const postSticky = bar.getBoundingClientRect().bottom;
      if (head.getBoundingClientRect().bottom >= postSticky + 1) return;
      const floatHeader = wrap.parentElement?.querySelector<HTMLElement>('.progress-float-header');
      const floatBottom = floatHeader ? floatHeader.getBoundingClientRect().bottom : postSticky + head.getBoundingClientRect().height;
      const rows = Array.from(wrap.querySelectorAll<HTMLTableRowElement>('tbody > tr')).map(tr => {
        // rowSpan이 걸린 상단 하늘 셀(progress-sky)이 tr 높이를 부풀리지 않도록 단일 행 층 셀(th) 기준으로 측정한다.
        const r = (tr.querySelector<HTMLElement>('th.progress-floor-cell') ?? tr).getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      });
      const maxDown = Math.max(0, window.document.documentElement.scrollHeight - window.innerHeight - window.scrollY);
      const delta = computeProgressRowSnapDelta(floatBottom, rows, maxDown);
      if (delta !== 0) window.scrollBy({ top: delta, behavior: 'auto' });
    };
    snapToRowBoundary();
    // 가로 스크롤바·플로팅 헤더가 ResizeObserver·rAF로 안착한 직후 실제 하단 경계에 맞춰 최종 정렬한다.
    let cancelled = false;
    const cancelSnap = () => { cancelled = true; };
    window.addEventListener('wheel', cancelSnap, { passive: true, once: true });
    window.addEventListener('pointerdown', cancelSnap, { passive: true, once: true });
    window.addEventListener('keydown', cancelSnap, { passive: true, once: true });
    const runSnap = () => { if (!cancelled) snapToRowBoundary(); };
    requestAnimationFrame(() => requestAnimationFrame(runSnap));
    const timer = window.setTimeout(() => {
      runSnap();
      window.removeEventListener('wheel', cancelSnap);
      window.removeEventListener('pointerdown', cancelSnap);
      window.removeEventListener('keydown', cancelSnap);
    }, 160);
    node.focus({preventScroll:true});
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('wheel', cancelSnap);
      window.removeEventListener('pointerdown', cancelSnap);
      window.removeEventListener('keydown', cancelSnap);
    };
  });
  // Arrow keys move up/down within the building's own stages, and left/right across planned/actual and adjacent buildings.
  function moveCell(e: React.KeyboardEvent<HTMLButtonElement>, bid: string, sid: string, field: 'planned' | 'actual') {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
    const bIdx = visible.findIndex(b => b.id === bid);
    const b = visible[bIdx];
    if (!b) return;
    const stages = [...b.stages].sort((a, c) => c.order - a.order || a.id.localeCompare(c.id));
    const sIdx = stages.findIndex(s => s.id === sid);
    let nextBid = bid, nextSid = sid, nextField: 'planned' | 'actual' = field;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const target = stages[sIdx + (e.key === 'ArrowUp' ? -1 : 1)];
      if (!target) return;
      nextSid = target.id;
    } else if (e.key === 'ArrowRight') {
      if (field === 'planned') nextField = 'actual';
      else {
        const nextB = visible[bIdx + 1];
        if (!nextB) return;
        const nextStages = [...nextB.stages].sort((a, c) => c.order - a.order || a.id.localeCompare(c.id));
        const match = nextStages.find(s => s.id === sid) || nextStages[Math.min(sIdx, nextStages.length - 1)];
        if (!match) return;
        nextBid = nextB.id; nextSid = match.id; nextField = 'planned';
      }
    } else {
      if (field === 'actual') nextField = 'planned';
      else {
        const prevB = visible[bIdx - 1];
        if (!prevB) return;
        const prevStages = [...prevB.stages].sort((a, c) => c.order - a.order || a.id.localeCompare(c.id));
        const match = prevStages.find(s => s.id === sid) || prevStages[Math.min(sIdx, prevStages.length - 1)];
        if (!match) return;
        nextBid = prevB.id; nextSid = match.id; nextField = 'actual';
      }
    }
    const node = cellNodes.current.get(`${nextBid}:${nextSid}:${nextField}`);
    if (!node || node.disabled) return;
    e.preventDefault();
    if (!multiple) selectCell(nextBid, nextSid);
    node.focus({ preventScroll: true }); node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function cancelInline() {
    if(!inlineEdit || lock.current)return;
    clearInlineAutoSave();inlineKeyRef.current=null;
    const edit=inlineEdit;setInlineEdit(null);selectRecord(document,edit.bid,edit.sid);setNotice('셀 입력을 취소했습니다.');focusCell(edit.key);
  }
  function queueInlineSave(value:string,source:'input'|'blur'|'calendar') {
    clearInlineAutoSave();
    if(!inlineEdit || inlineKeyRef.current!==inlineEdit.key || inlineSavingRef.current || lock.current || stale)return;
    if(value && !validDate(value)){if(source==='blur')setInlineEdit(current=>current?{...current,error:'올바른 날짜를 입력해주세요.'}:null);return;}
    const record=document.buildings.find(b=>b.id===inlineEdit.bid)?.records[inlineEdit.sid];
    const previous=inlineEdit.add?'':(inlineEdit.field==='planned'?record?.plannedDate:record?.date)||'';
    // Leaving an unchanged cell (an empty one opened by mistake, say) closes it instead of keeping the table locked.
    if(previous===value){if(source==='blur'){inlineKeyRef.current=null;setInlineEdit(null);selectRecord(document,inlineEdit.bid,inlineEdit.sid);}return;}
    if(inlineEdit.add && pourDates(record).includes(value)){setInlineEdit(current=>current?{...current,error:'이미 넣은 타설일입니다.'}:null);return;}
    if(source==='input'){inlineAutoSaveRef.current=setTimeout(()=>{inlineAutoSaveRef.current=null;void saveInline(value);},400);}
    else void saveInline(value);
  }
  async function saveInline(value?: string): Promise<void> {
    clearInlineAutoSave();
    if (!inlineEdit || inlineKeyRef.current !== inlineEdit.key || inlineSavingRef.current || lock.current) return;
    const edit = { ...inlineEdit, value: value ?? inlineEdit.value }, b = document.buildings.find(b => b.id === edit.bid), record = b?.records[edit.sid];
    if (!b) return;
    inlineSavingRef.current = true;
    try {
      const parsedDates = edit.list ? parsePourDateList(edit.value) : null;
      if (parsedDates && parsedDates.join() === pourDates(record).join()) { inlineKeyRef.current = null; setInlineEdit(null); focusCell(edit.key); return; }
      if (edit.add) {
        if (!validDate(edit.value)) throw Error('추가할 타설일을 올바르게 입력해주세요.');
        if (pourDates(record).includes(edit.value)) throw Error('이미 넣은 타설일입니다.');
      }
      const applyInline = (doc: ProgressDocument): void => {
        const target = doc.buildings.find(x => x.id === edit.bid);
        if (!target) throw Error('동을 찾을 수 없습니다.');
        const cur = target.records[edit.sid];
        if (edit.list && parsedDates) {
          const updated = setPourDates(cur, parsedDates, cur?.color || defaultColor);
          target.records[edit.sid] = { ...updated, comparisonStage: updated.comparisonStage ?? previousStage(doc, edit.bid, edit.sid) };
        } else if (edit.add) {
          const updated = setPourDates(cur, [...pourDates(cur), edit.value], cur?.color || defaultColor);
          target.records[edit.sid] = { ...updated, comparisonStage: updated.comparisonStage ?? previousStage(doc, edit.bid, edit.sid) };
        } else {
          target.records[edit.sid] = inlineDateRecord(cur, edit.field, edit.value, cur?.color || defaultColor, previousStage(doc, edit.bid, edit.sid));
        }
        applyMonthColor(doc, edit.bid, edit.sid, cur);
      };
      const next = structuredClone(document);
      applyInline(next);
      const nextDate = next.buildings.find(x => x.id === edit.bid)?.records[edit.sid]?.date;
      if (record?.entries?.length && ((edit.list || edit.add) ? record.date !== nextDate : edit.field === 'actual' && record.date !== edit.value)) {
        const message = edit.add || edit.list
          ? '마지막 타설일이 바뀌어 구역 내역의 공통 타설일도 함께 바뀝니다. 계속하시겠습니까?'
          : '이 층·단계의 모든 구역에 공통으로 적용되는 타설일을 변경하시겠습니까?';
        if (!await askConfirm({ title: '타설일 변경', message, confirmLabel: '변경' })) return;
      }
      const res = await commitDoc(next, true, (base, latest) => rebaseCellChanges(base, latest, [`${edit.bid}:${edit.sid}`], applyInline));
      if (res) {
        inlineKeyRef.current = null; setInlineEdit(null); selectRecord(res.document, edit.bid, edit.sid);
        if (!res.rebased) setNotice(buildingLabel(b.name) + ' ' + (b.stages.find(s => s.id === edit.sid)?.name || '') + ' ' + (edit.list ? '타설일을 저장했습니다.' : edit.add ? '타설일 ' + shortDate(edit.value, '.') + '을 추가했습니다.' : (edit.field === 'planned' ? '예정일' : '타설일') + '을 저장했습니다.'));
        focusCell(edit.key);
      }
    } catch (e) { setInlineEdit(current => current ? { ...current, error: e instanceof Error ? e.message : '날짜를 확인해주세요.' } : null); }
    finally { inlineSavingRef.current = false; }
  }
  function renderInlineDate() {
    if(!inlineEdit)return null;
    const field=inlineEdit.field==='planned'?'예정일':inlineEdit.add?'추가할 타설일':'타설일';
    return <div className={cn('inline-cell-overlay', (inlineEdit.add || inlineEdit.list) && 'is-wide')}><form className="inline-cell-edit" aria-label={field+' 셀 직접 편집'} onSubmit={e=>{e.preventDefault();void saveInline();}} onKeyDown={e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancelInline();}
      if(e.key==='Enter' && e.target===inlineDateRef.current){e.preventDefault();e.stopPropagation();if(e.nativeEvent.isComposing || e.nativeEvent.keyCode===229)return;void saveInline();}
    }}>
      <span id="inline-cell-help" className="sr-only">올바른 날짜 입력 완료 후 자동 저장됩니다. Enter로 바로 저장, Escape로 입력을 취소합니다.</span><label className="sr-only" htmlFor="inline-cell-date">셀 {field}</label>
      {inlineEdit.add && <span className="inline-add-prev"><span className="sr-only">기존 타설일 </span>{pourDatesLabel(document.buildings.find(b=>b.id===inlineEdit.bid)?.records[inlineEdit.sid])},</span>}
      {inlineEdit.list ? <input id="inline-cell-date" ref={inlineDateRef} type="text" className="inline-date-list" inputMode="numeric" autoComplete="off" spellCheck={false} aria-label="셀 타설일 목록, 쉼표로 구분" aria-describedby={inlineEdit.error?'inline-cell-error':'inline-cell-help'} aria-invalid={!!inlineEdit.error} disabled={saving || stale} value={inlineEdit.value} onChange={e=>setInlineEdit(current=>current?{...current,value:e.target.value,error:''}:null)} onBlur={()=>{void saveInline();}}/>
        : <ShortDateInput id="inline-cell-date" inputRef={inlineDateRef} label={'셀 '+field} value={inlineEdit.value} onChange={setInlineValue} onCommit={queueInlineSave} disabled={saving || stale} describedBy={inlineEdit.error?'inline-cell-error':'inline-cell-help'} invalid={!!inlineEdit.error}/>}
    </form>{inlineEdit.error && <p id="inline-cell-error" role="alert" className="inline-cell-error">{inlineEdit.error}</p>}</div>;
  }
  async function chooseColor(nextColor: string) {
    if (!snapshot || stale || !selected.length) return;
    if (lock.current) {
      pendingPickedColorRef.current = nextColor;
      return;
    }
    if (await applyRecords('color', nextColor)) setColor(nextColor);
  }
  chooseColorRef.current = chooseColor;

  // <input type="color">는 드래그 중 input/onChange가 연속 발생하므로, 확정 시 1회 발생하는 네이티브 change 이벤트에서만 저장한다.
  useEffect(() => {
    const input = colorInputRef.current;
    if (!input) return;
    const onCommitColor = (): void => {
      void chooseColorRef.current(input.value);
    };
    input.addEventListener('change', onCommitColor);
    return () => input.removeEventListener('change', onCommitColor);
  }, []);

  useEffect(() => {
    if (saving || lock.current) return;
    const queued = pendingPickedColorRef.current;
    if (!queued) return;
    pendingPickedColorRef.current = null;
    void chooseColorRef.current(queued);
  }, [saving]);
  async function applyRecords(action: 'color' | 'clear-color' | 'clear', selectedColor = color): Promise<boolean> {
    const targets = visibleSelection(document, selected, filter);
    if (targets.length !== selected.length) { setSelected(targets); setError('표시 범위가 바뀌었습니다. 칸을 다시 선택해주세요.'); return false; }
    if (!targets.length) { setError('표에서 입력할 칸을 선택해주세요.'); return false; }
    const applyAction = (doc: ProgressDocument): number => {
      let count = 0;
      for (const key of targets) {
        const [bid, sid] = key.split(':'); const b = doc.buildings.find(x => x.id === bid);
        if (!b || !b.stages.some(s => s.id === sid)) continue;
        if (action === 'clear') { if (b.records[sid]) { delete b.records[sid]; count++; } }
        else if (action === 'clear-color') {
          const rec = b.records[sid], cleared = clearProgressColor(rec);
          if (cleared && cleared !== rec) { b.records[sid] = cleared; count++; }
        }
        else { b.records[sid] = setProgressColor(b.records[sid], selectedColor); count++; }
      }
      return count;
    };
    const next = structuredClone(document);
    const changed = applyAction(next);
    if (!changed) { setNotice(action === 'clear-color' ? '지울 색상이 없습니다.' : '변경할 기록이 없습니다.'); return false; }
    if (action === 'clear' && !await askConfirm({ title: '타설 기록 지우기', message: `선택한 ${changed}개 타설 기록을 지우시겠습니까? 동과 층은 유지됩니다.`, confirmLabel: '지우기', danger: true })) return false;
    const rebase = action === 'clear' ? undefined : (base: ProgressDocument, latest: ProgressDocument): ProgressDocument | null =>
      rebaseCellChanges(base, latest, targets, doc => { applyAction(doc); });
    const res = await commitDoc(next, true, rebase);
    if (res && !res.rebased && action === 'clear-color') setNotice(`${changed}칸의 색상만 지웠습니다.`);
    return !!res;
  }
  async function fillMonths(): Promise<void> {
    const next = structuredClone(document), changed = fillMonthColors(next);
    if (!changed) { setNotice('채울 칸이 없습니다.'); return; }
    if (await commitDoc(next)) setNotice(`${changed}칸을 월별 색으로 채웠습니다.`);
  }
  // Below 1200px the panel sits under the table, so opening it brings it into view after React commits the DOM.
  function showPanel() {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 1200px)').matches) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        window.document.getElementById('structure-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }));
    }
  }
  function openBuildingForm() {
    if (saving || stale || inlineEdit) return;
    setPanel('structure'); setAddingBuilding(true); showPanel();
  }
  function toggleStructurePanel() {
    if (saving || !snapshot || inlineEdit) return;
    if (panel) { setPanel(null); setAddingBuilding(false); }
    else { setPanel('structure'); setAddingBuilding(false); showPanel(); }
  }
  function selectStructure(next: ProgressDocument, bid: string, sid = '') {
    if (filter !== 'all' && filter !== bid) setFilter('all');
    if (sid) { setMultiple(false); selectRecord(next,bid,sid); }
    else resetEditor(next,bid);
  }
  async function undo(): Promise<void> {
    const previous = history[history.length - 1];
    if (previous && await commitDoc(previous, false)) {
      setHistory(h => h.slice(0,-1)); setFilter('all'); resetEditor(previous);
      setAddingBuilding(false); setPanel('structure'); setNotice('이전 상태로 되돌렸습니다.');
    }
  }
  async function reorderBuilding(fromId: string, toIndex: number): Promise<void> {
    if (!snapshot || lock.current || stale || readOnly || !!inlineEdit || filter !== 'all') return;
    const next = reorderBuildings(document, fromId, toIndex);
    if (!next) return;
    const moved = document.buildings.find(b => b.id === fromId);
    if (await commitDoc(next)) {
      setNotice(`${buildingLabel(moved?.name || '')} 순서를 변경했습니다.`);
    }
  }
  function exportExcel() {
    if (!snapshot) { setError('타설현황을 불러온 뒤 엑셀로 내보내주세요.'); return; }
    const rows = progressSheetRows(document, filter);
    downloadFile(`${site.name}_타설현황.xlsx`, xlsxFile('타설현황', PROGRESS_COLUMNS, rows, progressSheetOptions(site.name, document, filter, rows)), XLSX_TYPE);
  }
  // The printed sheet (same buildings, 기준일 and colors) saved as a JPG instead of going through the print dialog.
  async function saveImage() {
    if (!snapshot || !filteredBuildings.length) { setError('타설현황을 불러온 뒤 JPG로 저장해주세요.'); return; }
    setImaging(true);
    try { downloadFile(`${site.name}_타설현황_${shortDate(basis)}.jpg`, await progressImage(filteredBuildings, site.name, basis, ink), 'image/jpeg'); }
    catch (e) { setError(e instanceof Error ? e.message : 'JPG 이미지를 만들지 못했습니다.'); }
    finally { setImaging(false); }
  }

  // Each extra pour date shown on one line widens that building's actual-date column.
  function extraDateWidth(b: ProgressDocument['buildings'][number]) {
    return Math.max(0, ...Object.values(b.records).map(r => pourDates(r).length - 1)) * 50;
  }
  // While adding a pour date the existing dates stay visible in front of the input, so that column grows instead.
  function actualExtraWidth(b: ProgressDocument['buildings'][number]) {
    return inlineEdit?.add && inlineEdit.bid === b.id ? pourDates(b.records[inlineEdit.sid]).length * 50 + 8 : extraDateWidth(b);
  }
  async function changePourDates(next: string[]): Promise<void> {
    if (!snapshot || lock.current || stale || inlineEdit || !selectedBuilding || !selectedStage) return;
    try {
      const record = selectedBuilding.records[selectedStageId], updated = setPourDates(record, next, color);
      if (record?.entries?.length && record.date !== updated.date && !await askConfirm({title:'타설일 변경',message:'마지막 타설일이 바뀌어 구역 내역의 공통 타설일도 함께 바뀝니다. 계속하시겠습니까?',confirmLabel:'변경'})) return;
      const applyDates = (doc: ProgressDocument): void => {
        const target = doc.buildings.find(b => b.id === selectedBuildingId);
        if (!target) throw Error('동을 찾을 수 없습니다.');
        const cur = target.records[selectedStageId];
        const nextRec = setPourDates(cur, next, color);
        target.records[selectedStageId] = { ...nextRec, comparisonStage: nextRec.comparisonStage ?? previousStage(doc, selectedBuildingId, selectedStageId) };
        applyMonthColor(doc, selectedBuildingId, selectedStageId, cur);
      };
      const doc = structuredClone(document);
      applyDates(doc);
      const res = await commitDoc(doc, true, (base, latest) => rebaseCellChanges(base, latest, [`${selectedBuildingId}:${selectedStageId}`], applyDates));
      if (res) {
        selectRecord(res.document, selectedBuildingId, selectedStageId);
        setPourDraft('');
        if (!res.rebased) setNotice(`${buildingLabel(selectedBuilding.name)} ${selectedStage.name} 타설일을 저장했습니다.`);
      }
    } catch (e) { setError(e instanceof Error ? e.message : '타설일을 확인해주세요.'); }
  }
  function renderCellEditor() {
    const single = selected.length === 1;
    const recentColors = recentProgressColors(document, standardColors.map(c => c.value), 5);
    const swatch = (value: string, label: string, title: string) => <button key={value} type="button" disabled={!selected.length} style={{ background: value }} aria-label={label} title={title} aria-pressed={!!selected.length && selected.every(key => { const [bid,sid] = key.split(':'); return progressColor(document.buildings.find(b=>b.id===bid)?.records[sid])?.toUpperCase() === value; })} onClick={() => { void chooseColor(value); }} />;
    return <>
      <div className="progress-selection-row">
        <h3 className="ui-label">선택 항목</h3><span className="progress-selection-name" title={single ? `${buildingLabel(selectedBuilding?.name || '')} · ${selectedStage?.name}` : undefined}>{single ? `${buildingLabel(selectedBuilding?.name || '')} · ${selectedStage?.name}` : selected.length ? `${selected.length}칸 선택` : '선택한 칸 없음'}</span>
        <button type="button" className="ui-button progress-mobile-editor-close" onClick={() => setMobileEditorOpen(false)}>접기</button>
        <div ref={colorToolsRef} className="progress-color-tools" role="group" aria-label="칸 배경색">
          <label htmlFor="progress-cell-color" className="progress-color-picker"><span className="sr-only">사용자 지정 배경색</span><input ref={colorInputRef} id="progress-cell-color" type="color" value={color} disabled={!selected.length} onChange={e => setColor(e.currentTarget.value)} /></label>
          <div className="progress-swatches" role="group" aria-label="표준색">{standardColors.map(c => swatch(c.value, `표준색 ${c.name}`, `${c.name} (${c.value})`))}</div>
          {recentColors.length > 0 && <div className="progress-swatches progress-recent-swatches" role="group" aria-label="최근 사용 색"><span className="progress-recent-label" aria-hidden="true">최근</span>{recentColors.map(c => swatch(c, `최근 사용 색 ${c}`, c))}</div>}
        </div>
        <button type="button" className="ui-button" disabled={!selected.length} title="선택한 칸의 배경색만 지웁니다." onClick={() => applyRecords('clear-color')}>색 지움</button>
        <button type="button" className="ui-button ui-danger progress-clear-record" disabled={!selected.length} title="선택한 칸의 타설일·색상 기록을 모두 지웁니다." onClick={() => applyRecords('clear')}>기록 지우기</button>
      </div>
      {single && <div className="progress-pour-dates" role="group" aria-label="타설일 목록">
        <span className="ui-label">타설일</span>
        {pourDates(selectedRecord).map(d => <span key={d} className="progress-pour-chip">{shortDate(d, '.')}<button type="button" aria-label={`${shortDate(d, '.')} 타설일 삭제`} onClick={() => { void changePourDates(pourDates(selectedRecord).filter(x => x !== d)); }}>×</button></span>)}
        {!pourDates(selectedRecord).length && <span className="ui-note">미입력</span>}
        <form className="progress-pour-add" onSubmit={e => { e.preventDefault(); if (!validDate(pourDraft)) { setError('추가할 타설일을 올바르게 입력해주세요.'); return; } if (pourDates(selectedRecord).includes(pourDraft)) { setError('이미 넣은 타설일입니다.'); return; } void changePourDates([...pourDates(selectedRecord), pourDraft]); }}>
          <ShortDateInput label="추가할 타설일" value={pourDraft} onChange={setPourDraft}/><button type="submit" className="ui-button">+ 타설일 추가</button>
        </form>
        {(selectedRecord?.dates?.length || 0) > 1 && <span className="ui-note">차이·작업일은 마지막 날짜 기준</span>}
      </div>}
    </>;
  }

  const toNavBuilding = (b: ProgressDocument['buildings'][number]): NavBuilding => { const done = completedStages(b, basis); return { id: b.id, label: buildingLabel(b.name), summary: `최고 ${done[0]?.name || '미타설'} · ${done.length}/${b.stages.length}단계 완료` }; };
  const navBuildings: NavBuilding[] = (activeMobileBuildingId ? document.buildings : visible).map(toNavBuilding);
  const floatBuildings: NavBuilding[] = visible.map(toNavBuilding);
  // Option 1: 1F-anchored elevation alignment — each building stacks its own stages upward (roof/penthouse directly on top) and basement downward, leaving clean sky above shorter buildings.
  const elevationData = visible.map(b => {
    const sorted = [...b.stages].sort((a, c) => c.order - a.order || a.id.localeCompare(c.id));
    return { b, above: sorted.filter(s => s.order >= 1), below: sorted.filter(s => s.order < 1) };
  });
  const maxAbove = elevationData.reduce((m, e) => Math.max(m, e.above.length), 0);
  const maxBelow = elevationData.reduce((m, e) => Math.max(m, e.below.length), 0);
  const totalElevationRows = maxAbove + maxBelow;
  const elevationSlots = elevationData.map(({ b, above, below }) => {
    const topPad = maxAbove - above.length;
    const bottomPad = maxBelow - below.length;
    return {
      b,
      topPad,
      bottomPad,
      rows: [
        ...Array<null>(topPad).fill(null),
        ...above,
        ...below,
        ...Array<null>(bottomPad).fill(null),
      ],
    };
  });
  const statusMessage = saving ? '저장 중…' : notice;
  return <section className="progress-page" aria-label="타설현황">
    {/* Everything above the table stays in view while the table scrolls ("틀 고정"). */}
    <div ref={stickyRef} className="progress-sticky">
    <div className="progress-heading"><div className="progress-title-row"><h2 className="ui-page-title">동별 타설현황</h2><p className="progress-floor-note print:hidden">※ 타설일은 각 층 바닥 슬래브를 타설한 날로 입력합니다(예: 5F = 5층 바닥 타설일).</p></div>
      <div className="progress-actions progress-heading-actions print:hidden">
        {statusMessage && <span className="progress-status-notice" title={statusMessage}>{statusMessage}</span>}
        <button className="ui-button" disabled={!history.length || saving || readOnly || !!inlineEdit} onClick={undo}>실행 취소</button>
        <button type="button" className={cn('ui-button progress-structure-top-btn', panel && 'is-panel-open')} aria-expanded={!!panel} aria-controls="structure-panel" disabled={!snapshot || saving || !!inlineEdit} onClick={toggleStructurePanel}>동·층 관리</button>
        <button type="button" className="ui-button ui-primary progress-add-trigger" disabled={!snapshot || saving || stale || readOnly || !!inlineEdit} aria-expanded={addingBuilding} aria-controls="structure-panel" onClick={openBuildingForm}>+ 동 추가</button>
        <span className="progress-heading-divider" aria-hidden="true" />
        <Progress3DLauncher
          site={site}
          buildings={document.buildings}
          basis={basis}
          disabled={!snapshot || !document.buildings.length || saving || !!inlineEdit}
          canOpen={Boolean(snapshot && document.buildings.length > 0)}
        />
        <ExportMenu className="page-output-button" busy={imaging ? '이미지 만드는 중…' : undefined} items={[
          ...(onPrint ? [{ text: '인쇄', run: onPrint }] : []),
          { text: '이미지', run: () => { void saveImage(); }, disabled: !snapshot || !visible.length, title: '인쇄 양식 그대로 JPG 이미지로 저장합니다.' },
          { text: '엑셀', run: exportExcel },
        ]} />
        {/* Phones hide 인쇄 and 엑셀, so 이미지 (sent on from the site) stays a button of its own there. */}
        <button type="button" className="ui-button phone-output-button" disabled={!snapshot || !visible.length || imaging} title="인쇄 양식 그대로 JPG 이미지로 저장합니다." onClick={() => { void saveImage(); }}>{imaging ? '이미지 만드는 중…' : '이미지'}</button>
      </div></div>
    {(error || stale) && <div className="progress-error"><p role="alert">{error || '저장된 현황을 다시 불러와주세요.'}</p>{stale && <button type="button" className="ui-button" disabled={saving} onClick={reload}>새로 불러오기</button>}</div>}<p className="sr-only" role="status">{saving ? '저장 중입니다.' : notice}</p>
    <div className="progress-toolbar-row print:hidden">
      <fieldset disabled={!snapshot || saving || stale || !!inlineEdit} className="progress-controls"><label>기준일<ShortDateInput label="기준일" value={basis} onChange={v=>{if(validDate(v))setBasis(v);}}/></label><label className="progress-building-filter">표시할 동<select value={filter} onChange={e => { setFilter(e.target.value); setSelected([]); setMobileEditorOpen(false); setNotice('표시할 동이 바뀌어 선택을 해제했습니다.'); }}><option value="all">전체 동</option>{document.buildings.map(b => <option key={b.id} value={b.id}>{buildingLabel(b.name)}</option>)}</select></label><label className="progress-check"><input type="checkbox" checked={multiple} onChange={e => { setMultiple(e.target.checked); setSelected([]); setMobileEditorOpen(false); }} />여러 칸 선택</label><span className="ui-note">{activeMobileBuildingId ? `${document.buildings.length}개 동 중 ${activeMobileLabel} · ${selected.length}칸 선택` : `${visible.length}개 동 표시 · ${selected.length}칸 선택`}</span>{!readOnly && <button type="button" className="ui-button progress-fill-months-btn" disabled={!snapshot || saving || stale || !!inlineEdit} title="타설일이 있는데 색이 없는 모든 칸을 그 달의 색으로 일괄 채웁니다." onClick={() => { void fillMonths(); }}>전체 월별 색 채우기</button>}</fieldset>
      <span className="progress-toolbar-divider" aria-hidden="true" />
      <section className={cn('progress-selection-tools', !mobileEditorOpen && 'is-mobile-collapsed')} aria-label="선택 항목 설정"><fieldset disabled={!snapshot || saving || stale || readOnly || !!inlineEdit}>{renderCellEditor()}</fieldset></section>
    </div>
    <div className="progress-extra-row">
    {/* The 동·층 관리 panel switches to the building picked here; on phones tapping a chip switches the single visible building. */}
    <ProgressBuildingNav wrapRef={tableWrapRef} buildings={navBuildings}
      activeId={activeMobileBuildingId}
      selectedId={!activeMobileBuildingId ? (selectedBuildingId || buildingId) : undefined}
      layoutKey={panel ?? ''}
      canReorder={!activeMobileBuildingId && !!snapshot && !saving && !stale && !readOnly && !inlineEdit && filter === 'all' && visible.length > 1}
      onReorder={(fromId, toIndex) => { void reorderBuilding(fromId, toIndex); }}
      onPick={id => { if (activeMobileBuildingId) { if (filter !== 'all') setFilter('all'); setBuildingId(id); setStageId(''); setSelected([]); setMobileEditorOpen(false); } else if (id !== buildingId) { setBuildingId(id); setStageId(''); } }}/>
    </div>
    </div>
    <ProgressPrint buildings={filteredBuildings} siteName={site.name} basis={basis} ink={ink}/>
    <div className={cn('progress-work', panel && 'has-panel')}>
      <div><ProgressFloatingHeader wrapRef={tableWrapRef} buildings={floatBuildings} layoutKey={panel ?? ''}/>{!document.buildings.length ? <div className="progress-empty"><h3 className="ui-section-title">등록된 동이 없습니다</h3><p>동 이름과 지상·지하 층수를 입력하면 버림·기초·PH1·PH2를 포함한 표가 만들어집니다.</p><button className="ui-button ui-primary" disabled={!snapshot || readOnly} onClick={openBuildingForm}>+ 첫 동 추가</button></div> : <div ref={tableWrapRef} className="progress-table-wrap progress-comparison-wrap" tabIndex={0} role="region" aria-label="동별 입면 정렬 예정일 타설일 비교표">
        <table className="progress-table progress-comparison-table progress-elevation-table" data-mobile-fit={isPhone && visible.length === 1 && actualExtraWidth(visible[0]) === 0 ? 'true' : undefined} style={{ '--progress-building-count': visible.length || 1, '--progress-editor-count': 0, '--progress-extra-width': `${visible.reduce((sum, b) => sum + actualExtraWidth(b), 0)}px` } as React.CSSProperties}>
          <caption>{site.name} 타설현황 · {shortDate(basis)} 기준 · 동별 입면 정렬(층·예정일·타설일·차이)</caption>
          {visible.map(b => <colgroup key={b.id}><col className="comparison-floor-col"/><col className={cn('comparison-date-col',inlineEdit?.bid === b.id && inlineEdit.field === 'planned' && 'is-editing')}/><col data-col-field="actual" className={cn('comparison-date-col',inlineEdit?.bid === b.id && inlineEdit.field === 'actual' && 'is-editing')} style={actualExtraWidth(b) ? { width: `calc(var(${inlineEdit?.bid === b.id && inlineEdit.field === 'actual' ? '--progress-edit-width' : '--progress-date-width'}) + ${actualExtraWidth(b)}px)` } : undefined}/><col className="comparison-gap-col"/></colgroup>)}
          <thead>
            <tr>{visible.map(b => { const done = completedStages(b, basis); return <th scope="colgroup" colSpan={4} key={b.id} className="comparison-building-header"><span>{buildingLabel(b.name)}</span><small>최고 {done[0]?.name || '미타설'} · {done.length}/{b.stages.length}단계 완료</small></th>; })}</tr>
            <tr>{visible.map(b => <React.Fragment key={b.id}><th scope="col">층</th><th scope="col">예정일</th><th scope="col">타설일</th><th scope="col" className="comparison-group-end">차이</th></React.Fragment>)}</tr>
          </thead>
          <tbody>{Array.from({ length: totalElevationRows }, (_, rowIdx) => {
            const isGroundLine = maxAbove > 0 && maxBelow > 0 && rowIdx === maxAbove;
            return <tr key={rowIdx} className={isGroundLine ? 'is-ground-row' : undefined}>{elevationSlots.map(({ b, topPad, bottomPad, rows: slotRows }) => {
              if (rowIdx < topPad) {
                if (rowIdx !== 0) return null;
                return <td key={b.id} colSpan={4} rowSpan={topPad} className="progress-sky comparison-group-end"/>;
              }
              if (bottomPad > 0 && rowIdx >= totalElevationRows - bottomPad) {
                if (rowIdx !== totalElevationRows - bottomPad) return null;
                return <td key={b.id} colSpan={4} rowSpan={bottomPad} className="progress-earth comparison-group-end"/>;
              }
              const stage = slotRows[rowIdx];
              if (!stage) return null;
              const record = b.records[stage.id], recordKey = `${b.id}:${stage.id}`, background = progressColor(record);
              const variance = difference(record?.plannedDate || '', record?.date || '');
              const isRoof = stage.id === 'roof' || stage.id === 'penthouse' || stage.name.trim() === 'PH1' || stage.name.trim() === 'PH2';
              return <React.Fragment key={b.id}>
                <th scope="row" className={cn('progress-floor-cell', isRoof && 'is-roof')}>{stage.name}</th>
                {(['planned','actual'] as const).map(field => {
                  const key = `${recordKey}:${field}`, fieldName = field === 'planned' ? '예정일' : '타설일';
                  const value = (field === 'planned' ? record?.plannedDate : record?.date) || '', label = field === 'actual' && record?.dates ? pourDatesLabel(record) : value ? shortDate(value,'.') : '';
                  return <td key={field} data-date-field={field} className={inlineEdit?.key === key ? 'is-inline-editing' : undefined}>{inlineEdit?.key === key ? <><span className="progress-cell progress-cell-spacer" aria-hidden="true">{label || '—'}</span>{renderInlineDate()}</> : <button
                    ref={node => { if (node) cellNodes.current.set(key,node); else cellNodes.current.delete(key); }}
                    disabled={saving || stale} title={(field === 'actual' ? '타설일(층 바닥 기준)' : fieldName)+' · 더블클릭, Enter 또는 숫자 입력으로 직접 수정'}
                    onDoubleClick={() => beginInline(b.id,stage.id,field)}
                    onKeyDown={e => {
                      const composing = e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229;
                      if ((e.key === 'Enter' || e.key === 'F2') && !composing) { e.preventDefault(); beginInline(b.id,stage.id,field); }
                      // A digit starts the date right away; a cell holding several 타설일 keeps Enter/F2, which edits the whole list.
                      else if (/^[0-9]$/.test(e.key) && !composing && !e.ctrlKey && !e.metaKey && !e.altKey && !(field === 'actual' && record?.dates)) { e.preventDefault(); beginInline(b.id,stage.id,field,false,e.key); }
                      else moveCell(e,b.id,stage.id,field);
                    }}
                    className={cn('progress-cell',selected.includes(recordKey) && 'is-selected')}
                    style={background ? { background, '--progress-cell-background': background, '--progress-cell-ink': ink(background) } as React.CSSProperties : undefined}
                    onClick={() => selectCell(b.id,stage.id)} aria-pressed={selected.includes(recordKey)}
                    aria-label={`${buildingLabel(b.name)} ${stage.name} ${fieldName} ${label || '미입력'}`}>
                    <span className="progress-cell-date">{label || '—'}</span>{field === 'actual' && !!record?.entries?.length && <span className="progress-cell-detail progress-entry-count">{record.entries.length}구역</span>}
                  </button>}{field === 'actual' && !inlineEdit && !readOnly && record?.date && selected.length === 1 && selected[0] === recordKey && <button type="button" className="progress-cell-add" disabled={saving || stale}
                    aria-label={`${buildingLabel(b.name)} ${stage.name} 타설일 추가`} title="타설일 추가" onClick={() => beginInline(b.id,stage.id,'actual',true)}>+</button>}</td>;
                })}
                <td className="comparison-gap comparison-group-end" data-variance={variance === null ? 'missing' : variance}>
                  <span className={cn(variance !== null && variance > 0 && 'is-late',variance !== null && variance < 0 && 'is-early')} title="타설일 − 예정일 · 두 날짜가 있어야 계산됩니다.">{!record?.date && !record?.plannedDate ? '—' : gap(variance)}</span>
                </td>
              </React.Fragment>;
            })}</tr>;
          })}</tbody>
        </table></div>}
      <p className="sr-only">예정일·타설일은 더블클릭, Enter 또는 숫자 입력으로 수정하고, 올바른 날짜 입력 완료 후 자동 저장됩니다. 차이는 타설일에서 예정일을 뺀 일수입니다. 완료 단계는 기준일 기준이며 전체 공정률이 아닙니다.</p></div>
      {panel && <ProgressStructure document={document} buildingId={buildingId} stageId={stageId}
        disabled={saving || !snapshot || stale || readOnly || !!inlineEdit} stale={stale} adding={addingBuilding} onAdding={setAddingBuilding}
        onEditingChange={handleStructureEditing}
        onClose={() => {setPanel(null);setAddingBuilding(false);}} onSelect={selectStructure}
        commit={(next, rebase) => commitDoc(next, true, rebase).then(res => (res ? res.document : false))} canUndo={!!history.length} onUndo={undo}/>}

    </div>
    <button type="button" className={cn('progress-edge-handle print:hidden', panel && 'is-open')}
      aria-expanded={!!panel} aria-controls="structure-panel"
      aria-label={panel ? '동·층 관리 패널 접기' : '동·층 관리 패널 열기'}
      title={panel ? '동·층 관리 패널 접기' : '동·층 관리 패널 열기'}
      disabled={!snapshot || saving || !!inlineEdit}
      onClick={toggleStructurePanel}>
      <span aria-hidden="true">{panel ? '▶' : '◀'}</span>
      <span>{panel ? '접기' : '동·층 관리'}</span>
    </button>
    {!!entryReport.length && <section className="progress-entry-report" aria-label="구역별 타설 내역 출력"><h3 className="ui-section-title">같은 날 부위·구역별 타설 내역</h3><table className="progress-table"><thead><tr>{['동', '층·단계', '공통 타설일', '구조부위', '구역', '물량(m³)', '비고'].map(name => <th scope="col" key={name}>{name}</th>)}</tr></thead><tbody>{entryReport.map(({ b, s, date, entry }) => <tr key={`${b}:${s}:${entry.id}`}><td>{b}</td><td>{s}</td><td>{date}</td><td>{entry.member}</td><td>{entry.zone}</td><td>{entry.volume ?? '미입력'}</td><td>{entry.remarks}</td></tr>)}</tbody></table></section>}
  </section>;
}
