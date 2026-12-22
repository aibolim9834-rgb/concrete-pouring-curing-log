'use client';

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { PouringLog, PouringLogInput, Site } from '@/lib/types';
import { emptyLogFilters, findLogInputIssue, isTempRangeInverted, LogValidationField, newLog, filterLogs, localToday, logFieldSuggestions, LogFilters, LogSort, LogSortKey, PERIOD_PRESETS, PeriodPresetKey, periodPresetRange, TEMP_RANGE_ERROR_MESSAGE, volumeText } from '@/lib/log-data';
import { remiconTrucks, volumeTruckPreview } from '@/lib/remicon';
import { shortDate, shortDateDay } from '@/lib/date-only';
import { WateringSelect } from './WateringSelect';
import { MobileLogSheet } from './MobileLogSheet';
import { ShortDateInput } from './ShortDateInput';
import { DailyReportDialog } from './DailyReportDialog';
import { VolumeSummaryDialog } from './VolumeSummaryDialog';
import { LogAuditDialog } from './LogAuditDialog';
import type { AuditUnifyField } from '@/lib/log-audit';
import { ExportMenu } from './ExportMenu';
import { ReportOptions } from '@/lib/daily-report';
import { validDate } from '@/lib/pouring-progress';
import { normalizeProtection, normalizeWatering } from '@/lib/watering';
import { normalizeStrength } from '@/lib/strength';
import { nextFloorLabel } from '@/lib/floor';
import type { TodayWeather } from '@/lib/kma-weather';
import type { SiteWarnings } from '@/lib/kma-warning';
import { canFillTodayWeather, CuringSuggestion, toggleProtectionText, toggleWateringValue } from '@/lib/curing-guide';
import { fetchSiteDayWeather, useSelectedDateWeather } from '@/lib/use-site-weather';
import { LogWeatherHelperBar } from './WeatherCuringHelper';
import { 
  Search, 
  Plus,
  Check,
  X,
  ClipboardCopy,
  ClipboardCheck,
  ArrowUp,
  BarChart3
} from 'lucide-react';

const INITIAL_DESKTOP_ROWS = 40;
const BATCH_DESKTOP_ROWS = 50;

type RowIconId =
  | 'log-icon-sun'
  | 'log-icon-cloud'
  | 'log-icon-rain'
  | 'log-icon-snow'
  | 'log-icon-copy'
  | 'log-icon-edit'
  | 'log-icon-trash';

/** 타설일지 행에서 반복되는 Lucide 아이콘 7종의 원본 SVG 심볼을 표당 1회만 정의합니다. */
const LOG_ROW_ICON_SPRITE: React.ReactElement = (
  <svg aria-hidden="true" width={0} height={0} className="sr-only">
    <defs>
      <symbol id="log-icon-sun" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2" />
        <path d="M12 20v2" />
        <path d="m4.93 4.93 1.41 1.41" />
        <path d="m17.66 17.66 1.41 1.41" />
        <path d="M2 12h2" />
        <path d="M20 12h2" />
        <path d="m6.34 17.66-1.41 1.41" />
        <path d="m19.07 4.93-1.41 1.41" />
      </symbol>
      <symbol id="log-icon-cloud" viewBox="0 0 24 24">
        <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
      </symbol>
      <symbol id="log-icon-rain" viewBox="0 0 24 24">
        <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
        <path d="M16 14v6" />
        <path d="M8 14v6" />
        <path d="M12 16v6" />
      </symbol>
      <symbol id="log-icon-snow" viewBox="0 0 24 24">
        <line x1="2" x2="22" y1="12" y2="12" />
        <line x1="12" x2="12" y1="2" y2="22" />
        <path d="m20 16-4-4 4-4" />
        <path d="m4 8 4 4-4 4" />
        <path d="m16 4-4 4-4-4" />
        <path d="m8 20 4-4 4 4" />
      </symbol>
      <symbol id="log-icon-copy" viewBox="0 0 24 24">
        <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
        <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
      </symbol>
      <symbol id="log-icon-edit" viewBox="0 0 24 24">
        <path d="M12 20h9" />
        <path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" />
      </symbol>
      <symbol id="log-icon-trash" viewBox="0 0 24 24">
        <path d="M3 6h18" />
        <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
        <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
        <line x1="10" x2="10" y1="11" y2="17" />
        <line x1="14" x2="14" y1="11" y2="17" />
      </symbol>
    </defs>
  </svg>
);

function renderRowIcon(id: RowIconId, className: string): React.ReactElement {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <use href={`#${id}`} />
    </svg>
  );
}

function renderWeatherIcon(weather: string): React.ReactElement | null {
  switch (weather) {
    case '맑음':
      return renderRowIcon('log-icon-sun', 'w-3.5 h-3.5 text-slate-400 inline mr-1');
    case '흐림':
      return renderRowIcon('log-icon-cloud', 'w-3.5 h-3.5 text-slate-400 inline mr-1');
    case '비':
      return renderRowIcon('log-icon-rain', 'w-3.5 h-3.5 text-blue-400 inline mr-1');
    case '눈':
      return renderRowIcon('log-icon-snow', 'w-3.5 h-3.5 text-blue-400 inline mr-1');
    default:
      return null;
  }
}

interface RecordTableProps {
  logs: PouringLog[];
  site: Site | undefined;
  onDeleteLog: (id: string, options?: { rethrow?: boolean }) => void | Promise<boolean | void>;
  onQuickAddLog?: (data: PouringLogInput) => Promise<void>;
  onQuickUpdateLog?: (id: string, data: PouringLogInput) => Promise<void>;
  onBulkUnifyLogs?: (logIds: string[], field: AuditUnifyField, nextValue: string) => Promise<void>;
  filters: LogFilters; onFiltersChange: (filters: LogFilters) => void;
  sort: LogSort; onSortChange: (sort: LogSort) => void;
  busy?: boolean; blocked?: boolean;
  // A 종료 site: the table, search and filters still work; adding, editing and deleting do not.
  readOnly?: boolean;
  onWorkPending?: (pending: boolean) => void;
  // Keeps the 일일 보고 문구 format and items on the site.
  onSaveReportOptions?: (options: ReportOptions | null) => Promise<void>;
  // 인쇄/보고서 서식 and Excel file of the logs the table shows; shown on the PC toolbar only.
  onPrint?: () => void;
  onExportExcel?: (targetLogs?: PouringLog[], periodSuffix?: string) => void;
  // 오늘 날씨 및 기상특보 (ConcreteApp에서 1회 조회해 공유)
  todayWeather?: TodayWeather | null;
  weatherError?: string;
  weatherWarnings?: SiteWarnings | null;
}

type NumericFieldDraft = Partial<Record<'min_temp' | 'max_temp' | 'volume', string>>;
const MEMBER_TYPE_OPTIONS: readonly string[] = ['슬라브', '벽체', '기둥/보', '기초(MAT)', '계단/기타'];
const WEATHER_OPTIONS: readonly string[] = ['', '맑음', '흐림', '비', '눈'];

function resolveNumericDraft(base: PouringLogInput, draft: NumericFieldDraft): PouringLogInput {
  let min_temp = base.min_temp;
  let max_temp = base.max_temp;
  let volume = base.volume;
  if (draft.min_temp !== undefined) {
    const raw = draft.min_temp.trim();
    if (raw === '') min_temp = null;
    else {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error('최저온도는 숫자로 입력해주세요.');
      min_temp = n;
    }
  }
  if (draft.max_temp !== undefined) {
    const raw = draft.max_temp.trim();
    if (raw === '') max_temp = null;
    else {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error('최고온도는 숫자로 입력해주세요.');
      max_temp = n;
    }
  }
  if (draft.volume !== undefined) {
    const raw = draft.volume.trim();
    if (raw === '') volume = '';
    else {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw new Error('타설물량은 숫자로 입력해주세요.');
      volume = n;
    }
  }
  return { ...base, min_temp, max_temp, volume };
}

function parseOptionalTemp(base: number | null, draft: string | undefined): number | null {
  if (draft === undefined) return base;
  const trimmed = draft.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

function clearTempDraft(draft: NumericFieldDraft): NumericFieldDraft {
  if (draft.min_temp === undefined && draft.max_temp === undefined) return draft;
  const next = { ...draft };
  delete next.min_temp;
  delete next.max_temp;
  return next;
}

// The editable fields of a log, as the edit row holds them.
const logDraft = (log: PouringLog): PouringLogInput => ({
  site_id: log.site_id, category: log.category, date: log.date, building: log.building, floor: log.floor, member_type: log.member_type,
  min_temp: log.min_temp, max_temp: log.max_temp, weather: log.weather, remicon_company: log.remicon_company,
  strength: log.strength || '', volume: log.volume ?? '', curing_watering: log.curing_watering, curing_protection: log.curing_protection, remarks: log.remarks || '',
});
// Phones have no column headers to sort by, so the common orders sit in one select; an order chosen on the PC shows as its own entry.
const sortLabels: Record<LogSortKey, string> = { date: '일자', building: '동(구역)', floor: '층', member_type: '부위', min_temp: '최저온도', max_temp: '최고온도', weather: '기상', remicon_company: '레미콘사', strength: '타설강도', volume: '타설물량', curing_watering: '살수', curing_protection: '보양' };
const phoneSorts: [string, LogSort][] = [['최신순', { key: 'date', direction: 'desc' }], ['오래된순', { key: 'date', direction: 'asc' }], ['동(구역)순', { key: 'building', direction: 'asc' }], ['물량순', { key: 'volume', direction: 'desc' }]];
const editButtonOf = (table: HTMLTableElement | null, id: string) => table?.querySelector<HTMLElement>(`[data-log-edit="${CSS.escape(id)}"]`);
// Keys shared by the new-entry row and the row being edited: Enter in a field saves, Esc cancels.
// An Enter that confirms Korean input, or a held-down Enter, is left alone.
function rowKeys(event: React.KeyboardEvent, save: () => void, cancel?: () => void) {
  const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
  if (event.key === 'Escape' && cancel && !composing) { event.preventDefault(); cancel(); return; }
  if (event.key !== 'Enter' || !(event.target as HTMLElement).matches('input, select')) return;
  event.preventDefault();
  if (composing || event.repeat) return;
  save();
}

export const RecordTable: React.FC<RecordTableProps> = ({
  logs,
  site,
  onDeleteLog,
  onQuickAddLog,
  onQuickUpdateLog,
  onBulkUnifyLogs, filters, onFiltersChange, sort, onSortChange, busy = false, blocked = false, readOnly = false, onWorkPending, onSaveReportOptions, onPrint, onExportExcel, todayWeather = null, weatherError = '', weatherWarnings = null,
}) => {
  const searchQuery = filters.search;
  const setSearchQuery = (search: string): void => onFiltersChange({ ...filters, search });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  // Inline editing state for existing row
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [editingRowData, setEditingRowData] = useState<PouringLogInput | null>(null);
  const editingRowRef = useRef<HTMLTableRowElement>(null);
  const tableRef = useRef<HTMLTableElement>(null), newBuildingRef = useRef<HTMLInputElement>(null);
  const newFloorRef = useRef<HTMLInputElement>(null), newVolumeRef = useRef<HTMLInputElement>(null);
  const tableDisabled = busy || pending || blocked || !site;
  // Saving disables the whole table, which drops keyboard focus, so where focus lands next waits here until the table is usable again.
  const focusNext = useRef<(() => HTMLElement | null | undefined) | null>(null);
  useEffect(() => {
    if (tableDisabled || !focusNext.current) return;
    const target = focusNext.current(); focusNext.current = null;
    target?.focus();
  });

  // Quick New Row State (Always available empty input row above existing records)
  const [newRowData, setNewRowData] = useState<PouringLogInput>(() => newLog(site?.id, String(logs.length + 1)));
  // Phones start with the filter block folded so the table is reachable without scrolling past it.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilterCount = [filters.from, filters.to, filters.building, filters.floor, filters.member].filter(Boolean).length;
  // Phones enter and edit logs in a full-screen sheet: undefined = closed, null = new log.
  const [sheetLog, setSheetLog] = useState<PouringLog | null | undefined>(undefined);
  const isPhone = () => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 760px)').matches;
  const [reportOpen, setReportOpen] = useState(false);
  const [weatherFill, setWeatherFill] = useState<{ date: string; loading: boolean; notice: string; error: string }>({ date: '', loading: false, notice: '', error: '' });
  const selectedDayWeather = useSelectedDateWeather(site?.weather_area?.nx, site?.weather_area?.ny, newRowData.date, todayWeather?.date ?? localToday(), todayWeather);
  const autoFilledWeatherRef = useRef<{ min: number | null; max: number | null; weather: string } | null>(null);
  const activeWeatherFill = weatherFill.date === newRowData.date ? weatherFill : { date: newRowData.date, loading: false, notice: '', error: '' };
  // 기존 테스트의 state 인덱스 호환을 위해 스크롤 UI 상태는 훅 뒤에 둔다.
  const [showBackTop, setShowBackTop] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const pendingAuditJumpRef = useRef<{ log: PouringLog; column: number } | null>(null);
  // 초기 렌더·테스트는 'both'로 하이드레이션 불일치를 막고, 클라이언트 마운트 후 현재 뷰포트에 필요한 트리만 유지한다.
  const [viewportMode, setViewportMode] = useState<'both' | 'desktop' | 'mobile'>('both');
  // PC 온도·물량 입력 중 '-', '12.0' 같은 중간 문자열을 보존하기 위한 문자열 드래프트(기존 훅 인덱스 호환을 위해 맨 뒤에 배치)
  const [newNumDraft, setNewNumDraft] = useState<NumericFieldDraft>({});
  const [editNumDraft, setEditNumDraft] = useState<NumericFieldDraft>({});
  // 대용량 현장 전환·필터 직후 첫 페인트 지연을 줄이기 위해 초기 40행만 즉시 마운트하고 나머지는 다음 프레임에 이어 붙인다.
  const [progressiveRows, setProgressiveRows] = useState<{ key: string; count: number }>({ key: '', count: INITIAL_DESKTOP_ROWS });
  const searchInputRef = useRef<HTMLInputElement>(null);
  const rowNodeCacheRef = useRef<Map<string, { log: PouringLog; index: number; readOnly: boolean; node: React.ReactElement }>>(new Map());
  // 기존 테스트의 훅 인덱스 호환을 위해 빠른 입력 검증 상태·참조는 맨 뒤에 배치한다.
  const [quickInvalidFields, setQuickInvalidFields] = useState<LogValidationField[]>([]);
  const newMemberRef = useRef<HTMLSelectElement>(null);
  const newMinTempRef = useRef<HTMLInputElement>(null);
  const newMaxTempRef = useRef<HTMLInputElement>(null);

  const clearQuickInvalid = (...fields: LogValidationField[]): void => {
    setQuickInvalidFields(prev => (prev.length && fields.some(f => prev.includes(f)) ? prev.filter(f => !fields.includes(f)) : prev));
  };
  const focusQuickField = (field: LogValidationField | null): HTMLElement | null => {
    if (field === 'building') return newBuildingRef.current;
    if (field === 'floor') return newFloorRef.current;
    if (field === 'member_type') return newMemberRef.current;
    if (field === 'min_temp') return newMinTempRef.current;
    if (field === 'max_temp') return newMaxTempRef.current;
    if (field === 'volume') return newVolumeRef.current;
    return null;
  };

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 760px)');
    const sync = (): void => setViewportMode(mq.matches ? 'mobile' : 'desktop');
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onScroll = (): void => {
      setShowBackTop((window.scrollY || 0) >= 360);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // 선택한 일자의 날씨(오늘 예보 또는 미리 조회된 ASOS 실측·예보)를 새 일지 행에 채운다.
  const handleFillRowWeather = (): void => {
    const targetDate = newRowData.date;
    if (todayWeather && canFillTodayWeather(targetDate, todayWeather)) {
      const nextMin = todayWeather.min ?? newRowData.min_temp;
      const nextMax = todayWeather.max ?? newRowData.max_temp;
      const nextWeather = todayWeather.condition ?? newRowData.weather;
      autoFilledWeatherRef.current = { min: nextMin, max: nextMax, weather: nextWeather };
      setNewRowData(current => ({ ...current, min_temp: nextMin, max_temp: nextMax, weather: nextWeather }));
      setNewNumDraft(clearTempDraft);
      setWeatherFill({ date: targetDate, loading: false, notice: '', error: '' });
      return;
    }
    const preloaded = selectedDayWeather.data && selectedDayWeather.data.date === targetDate ? selectedDayWeather.data : null;
    if (preloaded) {
      const nextMin = preloaded.min ?? newRowData.min_temp;
      const nextMax = preloaded.max ?? newRowData.max_temp;
      const nextWeather = preloaded.condition ?? newRowData.weather;
      autoFilledWeatherRef.current = { min: nextMin, max: nextMax, weather: nextWeather };
      setNewRowData(current => ({ ...current, min_temp: nextMin, max_temp: nextMax, weather: nextWeather }));
      setNewNumDraft(clearTempDraft);
      const src = preloaded.source === 'asos' && preloaded.station ? `${preloaded.station} 관측소 실측값` : '기상청 예보';
      setWeatherFill({ date: targetDate, loading: false, notice: `${shortDate(targetDate, '.')} ${src}을 채웠습니다.`, error: '' });
      return;
    }
    const area = site?.weather_area;
    if (!area || !validDate(targetDate)) return;
    setWeatherFill({ date: targetDate, loading: true, notice: '', error: '' });
    void (async () => {
      try {
        const result = await fetchSiteDayWeather(area.nx, area.ny, targetDate, todayWeather);
        let applied = false;
        setNewRowData(current => {
          if (current.date !== targetDate) return current;
          applied = true;
          const nextMin = result.min ?? current.min_temp;
          const nextMax = result.max ?? current.max_temp;
          const nextWeather = result.condition ?? current.weather;
          autoFilledWeatherRef.current = { min: nextMin, max: nextMax, weather: nextWeather };
          return { ...current, min_temp: nextMin, max_temp: nextMax, weather: nextWeather };
        });
        if (applied) setNewNumDraft(clearTempDraft);
        const src = result.source === 'asos' && result.station ? `${result.station} 관측소 실측값` : '기상청 예보';
        setWeatherFill({ date: targetDate, loading: false, notice: `${shortDate(targetDate, '.')} ${src}을 채웠습니다.`, error: '' });
      } catch (e) {
        setWeatherFill({ date: targetDate, loading: false, notice: '', error: e instanceof Error ? e.message : '해당 날짜 날씨를 불러오지 못했습니다.' });
      }
    })();
  };
  const copyLogToQuickAdd = (source: PouringLog): void => {
    if (readOnly || tableDisabled) return;
    const next = nextFloorLabel(source.floor);
    setError('');
    setQuickInvalidFields([]);
    setNewRowData(current => ({
      ...current,
      building: source.building,
      floor: next.value,
      member_type: source.member_type,
      remicon_company: source.remicon_company,
      strength: source.strength || '',
      volume: '',
      curing_watering: source.curing_watering,
      curing_protection: source.curing_protection,
      remarks: '',
    }));
    setNewNumDraft(draft => {
      if (draft.volume === undefined) return draft;
      const nextDraft = { ...draft };
      delete nextDraft.volume;
      return nextDraft;
    });
    const target = next.incremented ? newVolumeRef.current : newFloorRef.current;
    target?.scrollIntoView?.({ block: 'nearest' });
    target?.focus?.();
  };

  const workPending = pending || editingRowId !== null || sheetLog !== undefined;
  useEffect(() => {
    onWorkPending?.(workPending);
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    if (workPending) window.addEventListener('beforeunload', prevent);
    return () => { onWorkPending?.(false); if (workPending) window.removeEventListener('beforeunload', prevent); };
  }, [workPending, onWorkPending]);
  const filteredLogs = useMemo(() => filterLogs(logs, filters), [logs, filters]);
  // The (N대) part of 타설물량 gets one width for the whole table, so every volume ends at the same place.
  const truckDigits = useMemo(
    () => Math.max(1, ...filteredLogs.map(log => String(remiconTrucks(Number(log.volume) || 0)).length)),
    [filteredLogs],
  );
  const sortState = (key: LogSortKey) => sort.key === key ? sort.direction === 'asc' ? 'ascending' as const : 'descending' as const : undefined;
  function sortButton(label: string, key: LogSortKey) {
    const active = sort.key === key, next = active && sort.direction === 'asc' ? 'desc' : 'asc';
    return <button type="button" className="log-sort-button" onClick={() => onSortChange({ key, direction: next })} title={`${label} ${next === 'asc' ? '오름차순' : '내림차순'}으로 정렬`}>
      <span>{label}</span><span className="log-sort-icon" aria-hidden="true">{active ? sort.direction === 'asc' ? '▲' : '▼' : '↕'}</span>
    </button>;
  }

  // Handle Quick Add submit from the empty row
  const handleQuickAddSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (lock.current) return;
    const from = document.activeElement as HTMLElement | null;
    lock.current = true; setPending(true); setError(''); setQuickInvalidFields([]);
    let submitted: PouringLogInput | null = null;
    try {
      if (!onQuickAddLog) throw new Error('등록 경로를 확인해주세요.');
      submitted = resolveNumericDraft({ ...newRowData, site_id: site?.id || '' }, newNumDraft);
      await onQuickAddLog(submitted);
      // 같은 날 연속 입력 편의를 위해 일자·기온·기상은 유지하고, 다른 날짜로 바꾸면 자동으로 비워지도록 기록한다.
      autoFilledWeatherRef.current =
        submitted.min_temp !== null || submitted.max_temp !== null || submitted.weather
          ? { min: submitted.min_temp, max: submitted.max_temp, weather: submitted.weather }
          : null;
      setNewRowData({
        ...newLog(site?.id, String(logs.length + 2)),
        date: submitted.date,
        min_temp: submitted.min_temp,
        max_temp: submitted.max_temp,
        weather: submitted.weather,
      });
      setNewNumDraft({});
      setQuickInvalidFields([]);
      // The next log usually starts from its place, so the cursor waits in 동(구역).
      focusNext.current = () => newBuildingRef.current;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '저장에 실패했습니다. 입력은 유지됩니다.';
      setError(msg);
      const issue = submitted ? findLogInputIssue(submitted) : null;
      if (issue) {
        setQuickInvalidFields(issue.fields);
        focusNext.current = () => focusQuickField(issue.focusField) ?? (from?.isConnected ? from : newBuildingRef.current);
      } else if (!submitted && msg.includes('최저온도')) {
        setQuickInvalidFields(['min_temp']);
        focusNext.current = () => newMinTempRef.current ?? newBuildingRef.current;
      } else if (!submitted && msg.includes('최고온도')) {
        setQuickInvalidFields(['max_temp']);
        focusNext.current = () => newMaxTempRef.current ?? newBuildingRef.current;
      } else if (!submitted && msg.includes('타설물량')) {
        setQuickInvalidFields(['volume']);
        focusNext.current = () => newVolumeRef.current ?? newBuildingRef.current;
      } else {
        focusNext.current = () => from?.isConnected ? from : newBuildingRef.current;
      }
    }
    finally { lock.current = false; setPending(false); }
  };

  // Start inline edit for a row; the cursor goes to the double-clicked column, or to 일자 from the edit button.
  const startInlineEdit = (log: PouringLog, column = 1) => {
    if (editingRowId || lock.current || busy || blocked || readOnly) return;
    focusNext.current = () => editingRowRef.current?.cells[column]?.querySelector<HTMLElement>('input:not([type="date"]), select');
    setEditingRowId(log.id);
    setEditingRowData(logDraft(log));
    setEditNumDraft({});
  };

  useEffect(() => {
    if (auditOpen || !pendingAuditJumpRef.current) return;
    const target = pendingAuditJumpRef.current;
    pendingAuditJumpRef.current = null;
    const frame = requestAnimationFrame(() => {
      if (isPhone()) {
        setSheetLog(target.log);
        return;
      }
      rowActionsRef.current.startInlineEdit(target.log, target.column);
      requestAnimationFrame(() => {
        editingRowRef.current?.scrollIntoView({ block: 'center', behavior: 'auto' });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [auditOpen]);

  // Save inline edit. A save from the keyboard or the save button puts the cursor back on the row's edit button;
  // a save from clicking elsewhere leaves focus where the click put it.
  const saveInlineEdit = useCallback(async (id: string, returnFocus = false) => {
    if (!editingRowData || lock.current) return;
    let resolved: PouringLogInput;
    try {
      resolved = resolveNumericDraft(editingRowData, editNumDraft);
    } catch (e) {
      setError(e instanceof Error ? e.message : '숫자 입력을 확인해주세요.');
      return;
    }
    // Nothing changed (an accidental double-click, or Enter without typing): close quietly instead of writing the same log again.
    const original = logs.find(item => item.id === id), base = original && logDraft(original);
    if (base && (Object.keys(base) as (keyof PouringLogInput)[]).every(key => base[key] === resolved[key])) {
      setEditingRowId(null); setEditingRowData(null); setEditNumDraft({});
      if (returnFocus) focusNext.current = () => editButtonOf(tableRef.current, id);
      return;
    }
    const from = document.activeElement as HTMLElement | null;
    lock.current = true; setPending(true); setError('');
    try {
      if (!onQuickUpdateLog) throw new Error('수정 경로를 확인해주세요.');
      await onQuickUpdateLog(id, resolved);
      setEditingRowId(null); setEditingRowData(null); setEditNumDraft({});
      if (returnFocus) focusNext.current = () => editButtonOf(tableRef.current, id);
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장에 실패했습니다. 입력은 유지됩니다.');
      if (returnFocus) focusNext.current = () => from?.isConnected ? from : null;
    }
    finally { lock.current = false; setPending(false); }
  }, [editingRowData, editNumDraft, onQuickUpdateLog, logs]);
  const cancelInlineEdit = (id: string) => {
    setEditingRowId(null); setEditingRowData(null); setEditNumDraft({});
    if (error === TEMP_RANGE_ERROR_MESSAGE) setError('');
    focusNext.current = () => editButtonOf(tableRef.current, id);
  };

  useEffect(() => {
    if (!editingRowId) return;
    const saveOutsideRow = (event: PointerEvent) => {
      if (event.target instanceof Node && editingRowRef.current && !editingRowRef.current.contains(event.target)) {
        void saveInlineEdit(editingRowId);
      }
    };
    document.addEventListener('pointerdown', saveOutsideRow, true);
    return () => document.removeEventListener('pointerdown', saveOutsideRow, true);
  }, [editingRowId, saveInlineEdit]);

  const showDesktopTable = viewportMode !== 'mobile';
  const showMobileCards = viewportMode !== 'desktop';
  const quickTempInverted = isTempRangeInverted(
    parseOptionalTemp(newRowData.min_temp, newNumDraft.min_temp),
    parseOptionalTemp(newRowData.max_temp, newNumDraft.max_temp),
  );
  const editTempInverted = editingRowData !== null && isTempRangeInverted(
    parseOptionalTemp(editingRowData.min_temp, editNumDraft.min_temp),
    parseOptionalTemp(editingRowData.max_temp, editNumDraft.max_temp),
  );
  const liveTempInverted = quickTempInverted || editTempInverted;
  const rowActionsRef = useRef({
    busy,
    pending,
    blocked,
    readOnly,
    hasSite: Boolean(site),
    editingRowId,
    copyLogToQuickAdd,
    startInlineEdit,
    onDeleteLog,
    setSheetLog,
  });
  rowActionsRef.current = {
    busy,
    pending,
    blocked,
    readOnly,
    hasSite: Boolean(site),
    editingRowId,
    copyLogToQuickAdd,
    startInlineEdit,
    onDeleteLog,
    setSheetLog,
  };

  const filterOptions = useMemo(() => {
    const sortKo = (values: string[]): string[] =>
      Array.from(new Set(values.filter(Boolean))).sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
    return {
      building: sortKo(logs.map(log => log.building)),
      floor: sortKo(logs.map(log => log.floor)),
      member: sortKo(logs.map(log => log.member_type)),
    };
  }, [logs]);

  const rowListKey = `${site?.id || ''}|${filters.from}|${filters.to}|${filters.building}|${filters.floor}|${filters.member}|${filters.search}|${sort.key}:${sort.direction}`;
  const visibleDesktopCount =
    typeof window === 'undefined' || !showDesktopTable || filteredLogs.length <= INITIAL_DESKTOP_ROWS || Boolean(editingRowId)
      ? filteredLogs.length
      : progressiveRows.key === rowListKey
        ? Math.min(filteredLogs.length, progressiveRows.count)
        : Math.min(filteredLogs.length, INITIAL_DESKTOP_ROWS);

  useEffect(() => {
    if (!showDesktopTable) return;
    if (visibleDesktopCount >= filteredLogs.length) {
      if (progressiveRows.key !== rowListKey) {
        setProgressiveRows({ key: rowListKey, count: INITIAL_DESKTOP_ROWS });
      }
      return;
    }
    const frame = requestAnimationFrame(() => {
      setProgressiveRows({
        key: rowListKey,
        count: Math.min(filteredLogs.length, visibleDesktopCount + BATCH_DESKTOP_ROWS),
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [showDesktopTable, rowListKey, progressiveRows.key, filteredLogs.length, visibleDesktopCount]);

  const visibleDesktopLogs = useMemo(
    () => (visibleDesktopCount < filteredLogs.length ? filteredLogs.slice(0, visibleDesktopCount) : filteredLogs),
    [filteredLogs, visibleDesktopCount],
  );

  const displayRowNodes = useMemo(() => {
    const cache = rowNodeCacheRef.current;
    if (cache.size > 600) cache.clear();
    return visibleDesktopLogs.map((log, index) => {
      const cached = cache.get(log.id);
      if (cached && cached.log === log && cached.index === index && cached.readOnly === readOnly) {
        return cached.node;
      }
      const isColdTemp = log.min_temp !== null && log.min_temp <= 0;
      const isHotTemp = log.max_temp !== null && log.max_temp > 30;
      const node = (
        <tr
          key={log.id}
          onClick={(event) => {
            const a = rowActionsRef.current;
            if (!isPhone() || (event.target as HTMLElement).closest('button') || a.busy || a.pending || a.blocked || a.readOnly || !a.hasSite || a.editingRowId) return;
            a.setSheetLog(log);
          }}
          onDoubleClick={(event) => {
            const a = rowActionsRef.current;
            if (a.busy || a.pending || a.blocked || a.readOnly || !a.hasSite || a.editingRowId) return;
            const cell = (event.target as HTMLElement).closest('td');
            if (!cell || cell.cellIndex === 0 || cell.cellIndex >= 13) return;
            a.startInlineEdit(log, cell.cellIndex);
          }}
          className={`record-display-row group ${
            index % 2 === 0 ? 'bg-slate-900/40' : 'bg-slate-900'
          }`}
        >
          <td className="px-2 py-3 text-center border-r border-slate-800/80 font-medium text-slate-400">
            {index + 1}
          </td>
          <td className="px-2 py-3 text-center border-r border-slate-800/80 font-semibold text-slate-200 whitespace-nowrap">
            {shortDateDay(log.date)}
          </td>
          <td className="px-2.5 py-3 border-r border-slate-800/80 text-slate-200 font-semibold whitespace-nowrap">
            {log.building}
          </td>
          <td className="px-2.5 py-3 border-r border-slate-800/80 text-center font-medium text-slate-300 whitespace-nowrap">
            {log.floor}
          </td>
          <td className="px-2.5 py-3 border-r border-slate-800/80 font-medium text-slate-200 whitespace-nowrap">
            <span className="bg-slate-800 border border-slate-700 px-2 py-0.5 rounded text-[11px]">
              {log.member_type}
            </span>
          </td>
          <td className={`log-temperature-cell px-2 py-3 border-r border-slate-800/80 text-center font-semibold ${
            isColdTemp ? 'is-cold text-blue-400' : 'text-slate-300'
          }`} title={isColdTemp ? '최저온도 0℃ 이하' : undefined}>
            {log.min_temp !== null ? `${log.min_temp}°C` : '-'}
          </td>
          <td className={`log-temperature-cell px-2 py-3 border-r border-slate-800/80 text-center font-semibold ${
            isHotTemp ? 'is-hot text-red-400' : 'text-slate-300'
          }`} title={isHotTemp ? '최고온도 30℃ 초과' : undefined}>
            {log.max_temp !== null ? `${log.max_temp}°C` : '-'}
          </td>
          <td className="px-2 py-3 border-r border-slate-800/80 text-center font-medium text-slate-300 whitespace-nowrap">
            {log.weather ? <>{renderWeatherIcon(log.weather)}{log.weather}</> : '-'}
          </td>
          <td className="px-2.5 py-3 border-r border-slate-800/80 font-medium text-slate-300 truncate max-w-[120px]">
            {log.remicon_company || '-'}
          </td>
          <td className="px-2.5 py-3 border-r border-slate-800/80 text-center font-semibold text-slate-200 whitespace-nowrap">
            {normalizeStrength(log.strength) || '-'}
          </td>
          <td className="px-2.5 py-3 border-r border-slate-800/80 text-center font-semibold text-slate-200 whitespace-nowrap">
            {log.volume === null || log.volume === undefined || log.volume === '' ? '-' : <span className="log-volume"><span>{log.volume} m³</span><span className="log-volume-trucks">{Number(log.volume) > 0 ? `(${remiconTrucks(Number(log.volume))}대)` : ''}</span></span>}
          </td>
          <td className="px-2.5 py-3 border-r border-slate-800/80 text-slate-300">
            {/* An empty 살수·보양 reads 없음 on the screen, in print and in Excel; the saved value stays empty. */}
            <span className="log-curing-text block truncate">
              {normalizeWatering(log.curing_watering) || '없음'}
            </span>
          </td>
          <td className="px-2.5 py-3 border-r border-slate-800/80 text-slate-300">
            <span className="log-curing-text block truncate">
              {normalizeProtection(log.curing_protection)}
            </span>
          </td>
          <td className="px-2 py-3 text-center whitespace-nowrap">
            <div className="record-row-actions flex items-center justify-center opacity-90 group-hover:opacity-100">
              <button
                type="button"
                onClick={() => rowActionsRef.current.copyLogToQuickAdd(log)}
                data-log-copy={log.id}
                disabled={readOnly}
                title="이 행 복사 (+1층)" aria-label={`${log.date} ${log.building} ${log.floor} 일지 복사 (+1층)`}
                className="record-copy-button p-1.5 text-slate-400 hover:text-emerald-400 rounded"
              >
                {renderRowIcon('log-icon-copy', 'w-3.5 h-3.5')}
              </button>
              <button
                onClick={() => {
                  const a = rowActionsRef.current;
                  if (isPhone()) a.setSheetLog(log); else a.startInlineEdit(log);
                }}
                data-log-edit={log.id}
                disabled={readOnly}
                title="수정" aria-label={`${log.date} ${log.building} ${log.floor} 일지 수정`}
                className="p-1.5 text-slate-400 hover:text-amber-400 rounded"
              >
                {renderRowIcon('log-icon-edit', 'w-3.5 h-3.5')}
              </button>
              <button
                onClick={() => rowActionsRef.current.onDeleteLog(log.id)}
                disabled={readOnly}
                title="삭제" aria-label={`${log.date} ${log.building} ${log.floor} 일지 삭제`}
                className="p-1.5 text-slate-400 hover:text-red-400 rounded"
              >
                {renderRowIcon('log-icon-trash', 'w-3.5 h-3.5')}
              </button>
            </div>
          </td>
        </tr>
      );
      cache.set(log.id, { log, index, readOnly, node });
      return node;
    });
  }, [visibleDesktopLogs, readOnly]);

  const datalistNodes = useMemo(() => {
    if (readOnly) return null;
    const suggestions = logFieldSuggestions(logs);
    return (
      <>
        <datalist id="log-suggest-building">{suggestions.building.map(v => <option key={v} value={v} />)}</datalist>
        <datalist id="log-suggest-remicon">{suggestions.remicon_company.map(v => <option key={v} value={v} />)}</datalist>
        <datalist id="log-suggest-strength">{suggestions.strength.map(v => <option key={v} value={v} />)}</datalist>
        <datalist id="log-suggest-protection">{suggestions.curing_protection.map(v => <option key={v} value={v} />)}</datalist>
      </>
    );
  }, [logs, readOnly]);

  const mobileCardList = useMemo(() => (
    <ul className="log-card-list" aria-label="타설일지 목록">
      {filteredLogs.map(log => {
        const strength = normalizeStrength(log.strength), volume = volumeText(log.volume);
        const body = <>
          <span className="log-card-line"><span className="log-card-date">{shortDateDay(log.date)}</span><span className="log-card-place">{log.building}</span><span className="log-card-floor">{log.floor}</span></span>
          <span className="log-card-line log-card-meta"><span className="log-card-chip">{log.member_type}</span>{strength && <span>{strength}</span>}{volume && <span>{volume}</span>}</span>
        </>;
        return <li key={log.id}>{readOnly ? <div className="log-card">{body}</div> : <button type="button" className="log-card" onClick={() => rowActionsRef.current.setSheetLog(log)}>{body}</button>}</li>;
      })}
      {!filteredLogs.length && <li className="log-card-empty">{logs.length ? '조회 조건에 맞는 일지가 없습니다.' : readOnly ? '일지가 없습니다.' : '아직 일지가 없습니다. 아래 + 새 일지로 입력하세요.'}</li>}
    </ul>
  ), [filteredLogs, readOnly, logs.length]);

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl shadow-lg log-card-shell">
      
      {showDesktopTable && LOG_ROW_ICON_SPRITE}
      {error && <p className="progress-error" role="alert">{error}</p>}
      <fieldset disabled={tableDisabled}>
      {/* 상단 툴바 + 조회 조건 통합 영역 (PC 1줄 통합, 모바일은 조회 조건 접기/펼치기 유지) */}
      <div className="log-toolbar p-4 border-b border-slate-800 bg-slate-900/80">
        <div className="log-toolbar-heading flex items-baseline gap-2">
          <h2 className="ui-section-title">타설일지</h2>
          <span className="text-xs text-slate-400 font-medium whitespace-nowrap">
            {filteredLogs.length} / {logs.length}건
          </span>
        </div>

        <span className="log-toolbar-divider" aria-hidden="true" />

        <div id="log-filters" className={`log-filters${filtersOpen ? '' : ' is-collapsed'}`}>
          {/* 입력 중간 날짜는 목록이 깜빡이지 않도록 완성된 날짜만 반영한다. */}
          <div className="log-filter-period">
            <label htmlFor="logs-from">기간</label>
            <ShortDateInput id="logs-from" separator="." label="시작일" value={filters.from} onChange={v => { if (!v || validDate(v)) onFiltersChange({ ...filters, from: v }); }} />
            <span className="log-filter-tilde" aria-hidden="true">~</span>
            <ShortDateInput id="logs-to" separator="." label="종료일" value={filters.to} onChange={v => { if (!v || validDate(v)) onFiltersChange({ ...filters, to: v }); }} />
            {(() => {
              const matchedPreset = PERIOD_PRESETS.find(({ key }) => {
                const range = periodPresetRange(key);
                return filters.from === range.from && filters.to === range.to;
              })?.key ?? '';
              const hasCustomRange = !matchedPreset && Boolean(filters.from || filters.to);
              const selectValue = matchedPreset || (hasCustomRange ? 'custom' : '');
              return (
                <select
                  className={`log-period-preset-select${matchedPreset ? ' is-active' : ''}`}
                  aria-label="빠른 기간 선택"
                  value={selectValue}
                  onChange={e => {
                    const value = e.target.value;
                    if (!value) {
                      onFiltersChange({ ...filters, from: '', to: '' });
                      return;
                    }
                    if (value === 'custom') return;
                    const range = periodPresetRange(value as PeriodPresetKey);
                    onFiltersChange({ ...filters, from: range.from, to: range.to });
                  }}
                >
                  <option value="">전체 기간</option>
                  {PERIOD_PRESETS.map(({ key, label }) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                  {hasCustomRange && <option value="custom" disabled>직접 입력</option>}
                </select>
              );
            })()}
          </div>
          {(['building', 'floor', 'member'] as const).map((key, i) => {
            const selectedVal = filters[key];
            const options = selectedVal && !filterOptions[key].includes(selectedVal)
              ? [selectedVal, ...filterOptions[key]]
              : filterOptions[key];
            return (
              <label key={key} htmlFor={`logs-${key}`}>
                {['동(구역)', '층', '부위'][i]}
                <select
                  id={`logs-${key}`}
                  className={`log-filter-${key}`}
                  title={selectedVal || '전체'}
                  value={selectedVal}
                  onChange={e => onFiltersChange({ ...filters, [key]: e.target.value })}
                >
                  <option value="">전체</option>
                  {options.map(value => <option key={value}>{value}</option>)}
                </select>
              </label>
            );
          })}
        </div>

        {/* PC 새 일지 날씨 자동 채우기 및 한중·서중·우천 양생 안내 (평소 2줄 액션 바 좌측에 합쳐 표시) */}
        {!readOnly && (
          <LogWeatherHelperBar
            site={site}
            date={newRowData.date}
            minTemp={newRowData.min_temp}
            maxTemp={newRowData.max_temp}
            weather={newRowData.weather}
            watering={newRowData.curing_watering}
            protection={newRowData.curing_protection}
            todayWeather={todayWeather}
            weatherError={weatherError}
            warnings={weatherWarnings}
            dayWeather={selectedDayWeather.data}
            dayWeatherLoading={selectedDayWeather.loading}
            dayWeatherError={selectedDayWeather.error}
            fillLoading={activeWeatherFill.loading}
            fillNotice={activeWeatherFill.notice}
            fillError={activeWeatherFill.error}
            onFillWeather={handleFillRowWeather}
            onApplyChip={(chip: CuringSuggestion) => {
              setNewRowData(current => (
                chip.field === 'watering'
                  ? { ...current, curing_watering: toggleWateringValue(current.curing_watering, chip.value) }
                  : { ...current, curing_protection: toggleProtectionText(current.curing_protection, chip.value) }
              ));
            }}
          />
        )}

        <div className="log-tools flex items-center gap-2 flex-wrap sm:flex-nowrap">
          {/* 검색창 + 모바일 전용 필터 토글 통합 줄 */}
          <div className="log-search-row">
            <div className="log-search relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                aria-label="일지 검색"
                placeholder="동·층·레미콘사·강도 검색"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && searchQuery) {
                    e.preventDefault();
                    e.stopPropagation();
                    setSearchQuery('');
                  }
                }}
                className={`w-full bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded-lg pl-8 ${searchQuery ? 'pr-7' : 'pr-3'} py-1.5 focus:outline-none focus:ring-2 focus:ring-amber-500 placeholder-slate-500`}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="log-search-clear"
                  aria-label="검색어 지우기"
                  title="검색어 지우기 (Esc)"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            <button type="button" className={`log-filters-toggle ui-button${filtersOpen || activeFilterCount > 0 ? ' is-active' : ''}`}
              aria-expanded={filtersOpen} aria-controls="log-filters"
              aria-label={`조회 조건 ${filtersOpen ? '접기' : '펼치기'}, 적용 ${activeFilterCount}개`}
              onClick={() => setFiltersOpen(open => !open)}>
              <span>필터({activeFilterCount})</span><span aria-hidden="true">{filtersOpen ? '▲' : '▼'}</span>
            </button>
          </div>

          <select className="log-sort-phone" aria-label="정렬" value={`${sort.key}:${sort.direction}`}
            onChange={(e) => { const [key, direction] = e.target.value.split(':'); onSortChange({ key: key as LogSortKey, direction: direction as LogSort['direction'] }); }}>
            {!phoneSorts.some(([, option]) => option.key === sort.key && option.direction === sort.direction) &&
              <option value={`${sort.key}:${sort.direction}`}>{sortLabels[sort.key]} {sort.direction === 'asc' ? '오름차순' : '내림차순'}</option>}
            {phoneSorts.map(([label, option]) => <option key={label} value={`${option.key}:${option.direction}`}>{label}</option>)}
          </select>

          <button type="button" className="ui-button log-summary-button" onClick={() => setSummaryOpen(true)} disabled={!filteredLogs.length}
            title={filteredLogs.length ? '조회된 일지의 월별·레미콘사·강도별 물량 집계 보기' : '조회된 일지가 있어야 집계를 볼 수 있습니다'}>
            <BarChart3 className="w-4 h-4" aria-hidden="true" />
            <span className="log-summary-label-pc">물량 집계</span>
            <span className="log-summary-label-mob">집계</span>
          </button>
          <button type="button" className="ui-button log-report-button" onClick={() => setReportOpen(true)} disabled={!logs.length}
            title={logs.length ? '선택한 날짜의 일지로 카톡·문자용 보고 문구 만들기' : '일지가 있어야 보고 문구를 만들 수 있습니다'}>
            <ClipboardCopy className="w-4 h-4" aria-hidden="true" />
            <span className="log-report-label-pc">보고 문구</span>
            <span className="log-report-label-mob">보고</span>
          </button>
          <button type="button" className="ui-button log-audit-button" onClick={() => setAuditOpen(true)} disabled={!filteredLogs.length}
            title={filteredLogs.length ? '조회된 일지의 누락·오타·양생·표기 점검' : '조회된 일지가 있어야 점검할 수 있습니다'}>
            <ClipboardCheck className="w-4 h-4" aria-hidden="true" />
            <span className="log-audit-label-pc">마감 점검</span>
            <span className="log-audit-label-mob">점검</span>
          </button>
          {(onPrint || onExportExcel) && <ExportMenu className="page-output-button" items={[
            ...(onPrint ? [{ text: '인쇄', run: onPrint }] : []),
            ...(onExportExcel ? [{ text: '엑셀', run: onExportExcel }] : []),
          ]} />}
        </div>
      </div>
      {filters.from && filters.to && filters.from > filters.to && <p className="progress-error log-filter-date-error" role="alert">시작일이 종료일보다 늦습니다.</p>}
      {!readOnly && showDesktopTable && liveTempInverted && error !== TEMP_RANGE_ERROR_MESSAGE && <p className="progress-error log-temp-range-error" role="alert">{TEMP_RANGE_ERROR_MESSAGE}</p>}
      {/* Main Excel-styled Responsive Table */}
      {showDesktopTable && <div className="record-log-wrap overflow-x-auto" role="region" aria-label="타설일지 표" tabIndex={0}>
        <table ref={tableRef} style={{ '--log-truck-digits': truckDigits } as React.CSSProperties} className="record-log-table w-full text-xs text-left text-slate-300 border-collapse">
          <caption className="sr-only">타설일지. 열 제목을 누르면 오름차순 또는 내림차순으로 정렬합니다. 구분은 현재 조회 순서의 자동 번호입니다.</caption>
          <colgroup>
            {/* 번호, 일자, 동, 층, 부위, 최저·최고온도, 기상, 업체, 강도, 물량, 살수·보양, 관리.
                화면 폭별(1280/1440/1600+) 열 너비는 bolim-theme.css에서 관리하며,
                너비를 지정하지 않은 3번 열(동·구역)이 남는 폭을 그대로 받습니다. */}
            {Array.from({ length: 14 }, (_, index) => <col key={index} />)}
          </colgroup>
          <thead>
            {/* Row 1 Headers */}
            <tr className="bg-slate-950 text-slate-300 font-bold border-b border-slate-800 text-center">
              <th rowSpan={2} className="px-2 py-3 border-r border-slate-800 w-12">
                구분
              </th>
              <th scope="col" aria-sort={sortState('date')} rowSpan={2} className="px-2 py-3 border-r border-slate-800 min-w-[80px]">
                {sortButton('일자', 'date')}
              </th>
              <th scope="colgroup" colSpan={3} className="px-3 py-2 border-r border-slate-800 bg-slate-950 text-slate-300">
                타설위치
              </th>
              <th scope="col" aria-sort={sortState('min_temp')} rowSpan={2} className="px-2 py-3 border-r border-slate-800 min-w-[65px]">
                {sortButton('최저온도', 'min_temp')}
              </th>
              <th scope="col" aria-sort={sortState('max_temp')} rowSpan={2} className="px-2 py-3 border-r border-slate-800 min-w-[65px]">
                {sortButton('최고온도', 'max_temp')}
              </th>
              <th scope="col" aria-sort={sortState('weather')} rowSpan={2} className="px-2 py-3 border-r border-slate-800 min-w-[90px]">
                {sortButton('기상', 'weather')}
              </th>
              <th scope="col" aria-sort={sortState('remicon_company')} rowSpan={2} className="px-2 py-3 border-r border-slate-800 min-w-[100px]">
                {sortButton('레미콘사', 'remicon_company')}
              </th>
              <th scope="col" aria-sort={sortState('strength')} rowSpan={2} className="px-2 py-3 border-r border-slate-800 min-w-[85px]">
                {sortButton('타설강도', 'strength')}
              </th>
              <th scope="col" aria-sort={sortState('volume')} rowSpan={2} className="px-2 py-3 border-r border-slate-800 min-w-[85px]">
                {sortButton('타설물량', 'volume')}
              </th>
              <th scope="colgroup" colSpan={2} className="px-3 py-2 border-r border-slate-800 bg-slate-950 text-slate-300">
                양생방법
              </th>
              <th rowSpan={2} className="px-2 py-3 min-w-[92px]">
                관리
              </th>
            </tr>

            {/* Row 2 Headers for Spanned Columns */}
            <tr className="bg-slate-900 text-slate-400 font-bold border-b border-slate-800 text-center">
              <th scope="col" aria-sort={sortState('building')} className="px-2 py-2 border-r border-slate-800 min-w-[85px]">{sortButton('동(구역)', 'building')}</th>
              <th scope="col" aria-sort={sortState('floor')} className="px-2 py-2 border-r border-slate-800 min-w-[60px]">{sortButton('층', 'floor')}</th>
              <th scope="col" aria-sort={sortState('member_type')} className="px-2 py-2 border-r border-slate-800 min-w-[80px]">{sortButton('부위', 'member_type')}</th>
              <th scope="col" aria-sort={sortState('curing_watering')} className="px-2 py-2 border-r border-slate-800 min-w-[120px]">{sortButton('살수', 'curing_watering')}</th>
              <th scope="col" aria-sort={sortState('curing_protection')} className="px-2 py-2 border-r border-slate-800 min-w-[130px]">{sortButton('보양', 'curing_protection')}</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-800">
            
            {/* ✏️ ALWAYS-AVAILABLE BLANK INPUT ROW ABOVE EXISTING RECORDS (직접 입력 빈칸 행) */}
            {!readOnly && <tr className="log-quick-add-row bg-amber-950/20 border-t-2 border-dashed border-amber-500/50 hover:bg-amber-950/30 transition"
              onKeyDown={(event) => rowKeys(event, () => void handleQuickAddSubmit())}>
              {/* 구분 */}
              <td className="p-1.5 border-r border-slate-800 text-center text-slate-400">자동</td>

              {/* 일자 */}
              <td className="p-1.5 border-r border-slate-800">
                <ShortDateInput
                  separator="."
                  label="새 일지 일자"
                  value={newRowData.date}
                  onChange={(date) => {
                    let clearedAuto = false;
                    setNewRowData(current => {
                      if (date === current.date) return current;
                      const auto = autoFilledWeatherRef.current;
                      if (auto && current.min_temp === auto.min && current.max_temp === auto.max && current.weather === auto.weather) {
                        autoFilledWeatherRef.current = null;
                        clearedAuto = true;
                        return { ...current, date, min_temp: null, max_temp: null, weather: '' };
                      }
                      return { ...current, date };
                    });
                    if (clearedAuto) setNewNumDraft(clearTempDraft);
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-1 py-1 text-[11px] text-slate-200 focus:ring-1 focus:ring-amber-500"
                />
              </td>

              {/* 동(구역) */}
              <td className="p-1.5 border-r border-slate-800">
                <input
                  ref={newBuildingRef}
                  type="text"
                  list="log-suggest-building"
                  aria-label="새 일지 동·구역"
                  aria-invalid={quickInvalidFields.includes('building') || undefined}
                  placeholder="동·구역"
                  value={newRowData.building}
                  onChange={(e) => {
                    clearQuickInvalid('building');
                    setNewRowData({ ...newRowData, building: e.target.value });
                  }}
                  className={`w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 placeholder-slate-600 focus:ring-1 focus:ring-amber-500${quickInvalidFields.includes('building') ? ' is-quick-invalid' : ''}`}
                />
              </td>

              {/* 층 */}
              <td className="p-1.5 border-r border-slate-800">
                <input
                  ref={newFloorRef}
                  type="text"
                  aria-label="새 일지 층"
                  aria-invalid={quickInvalidFields.includes('floor') || undefined}
                  placeholder="층"
                  value={newRowData.floor}
                  onChange={(e) => {
                    clearQuickInvalid('floor');
                    setNewRowData({ ...newRowData, floor: e.target.value });
                  }}
                  className={`w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs text-center text-slate-200 placeholder-slate-600 focus:ring-1 focus:ring-amber-500${quickInvalidFields.includes('floor') ? ' is-quick-invalid' : ''}`}
                />
              </td>

              {/* 부위 */}
              <td className="p-1.5 border-r border-slate-800">
                <select
                  ref={newMemberRef}
                  aria-label="새 일지 구조부위"
                  aria-invalid={quickInvalidFields.includes('member_type') || undefined}
                  value={newRowData.member_type}
                  onChange={(e) => {
                    clearQuickInvalid('member_type');
                    setNewRowData({ ...newRowData, member_type: e.target.value });
                  }}
                  className={`w-full bg-slate-900 border border-slate-700 rounded px-1 py-1 text-xs text-slate-200 focus:ring-1 focus:ring-amber-500${quickInvalidFields.includes('member_type') ? ' is-quick-invalid' : ''}`}
                >
                  {(MEMBER_TYPE_OPTIONS.includes(newRowData.member_type) || !newRowData.member_type
                    ? MEMBER_TYPE_OPTIONS
                    : [...MEMBER_TYPE_OPTIONS, newRowData.member_type]
                  ).map(option => <option key={option} value={option}>{option}</option>)}
                </select>
              </td>

              {/* 최저온도 */}
              <td className="p-1.5 border-r border-slate-800">
                <input
                  ref={newMinTempRef}
                  type="text"
                  inputMode="decimal"
                  placeholder="온도"
                  aria-label="새 일지 최저온도"
                  aria-invalid={(quickInvalidFields.includes('min_temp') || quickTempInverted) || undefined}
                  title={quickTempInverted ? TEMP_RANGE_ERROR_MESSAGE : undefined}
                  value={newNumDraft.min_temp ?? (newRowData.min_temp ?? '')}
                  onChange={(e) => {
                    clearQuickInvalid('min_temp', 'max_temp');
                    if (error === TEMP_RANGE_ERROR_MESSAGE) setError('');
                    const raw = e.target.value;
                    setNewNumDraft(d => ({ ...d, min_temp: raw }));
                    const n = raw.trim() === '' ? null : Number(raw);
                    setNewRowData(c => ({ ...c, min_temp: n !== null && Number.isFinite(n) ? n : null }));
                  }}
                  className={`w-full bg-slate-900 border border-slate-700 rounded px-1 py-1 text-xs text-center text-blue-400 font-semibold placeholder-slate-600 focus:ring-1 focus:ring-amber-500${quickInvalidFields.includes('min_temp') || quickTempInverted ? ' is-quick-invalid' : ''}`}
                />
              </td>

              {/* 최고온도 */}
              <td className="p-1.5 border-r border-slate-800">
                <input
                  ref={newMaxTempRef}
                  type="text"
                  inputMode="decimal"
                  placeholder="온도"
                  aria-label="새 일지 최고온도"
                  aria-invalid={(quickInvalidFields.includes('max_temp') || quickTempInverted) || undefined}
                  title={quickTempInverted ? TEMP_RANGE_ERROR_MESSAGE : undefined}
                  value={newNumDraft.max_temp ?? (newRowData.max_temp ?? '')}
                  onChange={(e) => {
                    clearQuickInvalid('min_temp', 'max_temp');
                    if (error === TEMP_RANGE_ERROR_MESSAGE) setError('');
                    const raw = e.target.value;
                    setNewNumDraft(d => ({ ...d, max_temp: raw }));
                    const n = raw.trim() === '' ? null : Number(raw);
                    setNewRowData(c => ({ ...c, max_temp: n !== null && Number.isFinite(n) ? n : null }));
                  }}
                  className={`w-full bg-slate-900 border border-slate-700 rounded px-1 py-1 text-xs text-center text-red-400 font-semibold placeholder-slate-600 focus:ring-1 focus:ring-amber-500${quickInvalidFields.includes('max_temp') || quickTempInverted ? ' is-quick-invalid' : ''}`}
                />
              </td>

              {/* 기상 */}
              <td className="p-1.5 border-r border-slate-800">
                <select
                  aria-label="새 일지 기상"
                  value={newRowData.weather}
                  onChange={(e) => setNewRowData({ ...newRowData, weather: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-1 py-1 text-xs text-slate-200 focus:ring-1 focus:ring-amber-500"
                >
                  <option value="">미입력</option>
                  <option value="맑음">맑음 ☀️</option>
                  <option value="흐림">흐림 ☁️</option>
                  <option value="비">비 🌧️</option>
                  <option value="눈">눈 ❄️</option>
                  {newRowData.weather && !WEATHER_OPTIONS.includes(newRowData.weather) && (
                    <option value={newRowData.weather}>{newRowData.weather}</option>
                  )}
                </select>
              </td>

              {/* 레미콘사 */}
              <td className="p-1.5 border-r border-slate-800">
                <input
                  type="text"
                  list="log-suggest-remicon"
                  placeholder="레미콘사"
                  aria-label="새 일지 레미콘사"
                  value={newRowData.remicon_company}
                  onChange={(e) => setNewRowData({ ...newRowData, remicon_company: e.target.value })}                  className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs text-slate-200 placeholder-slate-600 focus:ring-1 focus:ring-amber-500"
                />
              </td>

              {/* 타설강도 */}
              <td className="p-1.5 border-r border-slate-800">
                <input
                  type="text"
                  list="log-suggest-strength"
                  placeholder="강도"
                  aria-label="새 일지 타설강도"
                  title="숫자만 입력하면 MPa가 자동으로 붙습니다."
                  value={newRowData.strength || ''}
                  onChange={(e) => setNewRowData({ ...newRowData, strength: e.target.value })}
                  onBlur={(e) => { const strength = normalizeStrength(e.target.value); setNewRowData(current => ({ ...current, strength })); }}                  className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs text-center text-slate-200 placeholder-slate-600 focus:ring-1 focus:ring-amber-500"
                />
              </td>

              {/* 타설물량 */}
              <td className="p-1.5 border-r border-slate-800">
                {(() => {
                  const preview = volumeTruckPreview(newRowData.volume);
                  return (
                    <span className={`log-volume-input-wrap${preview ? ' has-trucks' : ''}`}>
                      <input
                        ref={newVolumeRef}
                        type="text"
                        inputMode="decimal"
                        placeholder="물량"
                        aria-label="새 일지 타설물량"
                        aria-invalid={quickInvalidFields.includes('volume') || undefined}
                        value={newNumDraft.volume ?? (newRowData.volume ?? '')}
                        onChange={(e) => {
                          clearQuickInvalid('volume');
                          const raw = e.target.value;
                          setNewNumDraft(d => ({ ...d, volume: raw }));
                          const trimmed = raw.trim();
                          const n = trimmed === '' ? '' : Number(trimmed);
                          setNewRowData(c => ({ ...c, volume: n === '' || (typeof n === 'number' && Number.isFinite(n)) ? n : '' }));
                        }}
                        className={`w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs text-center text-slate-200 placeholder-slate-600 focus:ring-1 focus:ring-amber-500${quickInvalidFields.includes('volume') ? ' is-quick-invalid' : ''}`}
                      />
                      {preview && (
                        <span
                          className={`log-volume-preview${preview.high ? ' is-high' : ''}`}
                          aria-hidden="true"
                          title={preview.high ? '1,000m³ 이상입니다. 입력 물량을 확인하세요.' : `6m³ 기준 약 ${preview.label}`}
                        >
                          {preview.label}
                        </span>
                      )}
                    </span>
                  );
                })()}
              </td>

              {/* 살수 */}
              <td className="p-1.5 border-r border-slate-800">
                <WateringSelect
                  aria-label="새 일지 살수"
                  value={newRowData.curing_watering}
                  onChange={(e) => setNewRowData({ ...newRowData, curing_watering: e.target.value })}
                  className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs text-slate-200 placeholder-slate-600 focus:ring-1 focus:ring-amber-500"
                />
              </td>

              {/* 보양 */}
              <td className="p-1.5 border-r border-slate-800">
                <input
                  type="text"
                  list="log-suggest-protection"
                  placeholder="보양 내용"
                  aria-label="새 일지 보양"
                  value={newRowData.curing_protection}
                  onChange={(e) => setNewRowData({ ...newRowData, curing_protection: e.target.value })}                  className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-xs text-slate-200 placeholder-slate-600 focus:ring-1 focus:ring-amber-500"
                />
              </td>

              {/* 빠른 행 추가 저장 버튼 */}
              <td className="p-1.5 text-center whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => handleQuickAddSubmit()}
                  className="w-full bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold px-2 py-1 rounded-[5px] text-xs flex items-center justify-center gap-1 shadow transition"
                  title="이 행에 기록 입력 추가"
                >
                  <Plus className="w-3.5 h-3.5" /> 추가
                </button>
              </td>
            </tr>}

            {/* Existing Rows */}
            {visibleDesktopLogs.map((log, index) => {
              const isEditing = editingRowId === log.id;

              if (isEditing && editingRowData) {
                // INLINE EDITING ROW
                return (
                    <tr key={log.id} ref={editingRowRef} className="bg-amber-950/30 border-2 border-amber-500/60"
                      onBlur={(event) => {
                        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) void saveInlineEdit(log.id);
                      }}
                      onKeyDown={(event) => rowKeys(event, () => void saveInlineEdit(log.id, true), () => cancelInlineEdit(log.id))}>
                    <td className="p-1 border-r border-slate-800 text-center">{index + 1}</td>
                    <td className="p-1 border-r border-slate-800 text-center">
                      <ShortDateInput
                        separator="."
                        label="수정 일지 일자"
                        value={editingRowData.date}
                        onChange={(date) => setEditingRowData({ ...editingRowData, date })}
                        className="w-full bg-slate-800 border border-amber-500 rounded px-1 py-1 text-[11px] text-white"
                      />
                    </td>
                    <td className="p-1 border-r border-slate-800">
                      <input
                        type="text"
                        list="log-suggest-building"
                        aria-label="수정 일지 동·구역"
                        value={editingRowData.building}
                        onChange={(e) => setEditingRowData({ ...editingRowData, building: e.target.value })}
                        className="w-full bg-slate-800 border border-amber-500 rounded px-1.5 py-1 text-xs text-white"
                      />
                    </td>
                    <td className="p-1 border-r border-slate-800">
                      <input
                        type="text"
                        aria-label="수정 일지 층"
                        value={editingRowData.floor}
                        onChange={(e) => setEditingRowData({ ...editingRowData, floor: e.target.value })}
                        className="w-full bg-slate-800 border border-amber-500 rounded px-1.5 py-1 text-xs text-center text-white"
                      />
                    </td>
                    <td className="p-1 border-r border-slate-800">
                      <select
                        aria-label="수정 일지 구조부위"
                        value={editingRowData.member_type}
                        onChange={(e) => setEditingRowData({ ...editingRowData, member_type: e.target.value })}
                        className="w-full bg-slate-800 border border-amber-500 rounded px-1 py-1 text-xs text-white"
                      >
                        {(MEMBER_TYPE_OPTIONS.includes(editingRowData.member_type) || !editingRowData.member_type
                          ? MEMBER_TYPE_OPTIONS
                          : [...MEMBER_TYPE_OPTIONS, editingRowData.member_type]
                        ).map(option => <option key={option} value={option}>{option}</option>)}
                      </select>
                    </td>
                    <td className="p-1 border-r border-slate-800">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label="수정 일지 최저온도"
                        aria-invalid={editTempInverted || undefined}
                        title={editTempInverted ? TEMP_RANGE_ERROR_MESSAGE : undefined}
                        value={editNumDraft.min_temp ?? (editingRowData.min_temp ?? '')}
                        onChange={(e) => {
                          if (error === TEMP_RANGE_ERROR_MESSAGE) setError('');
                          const raw = e.target.value;
                          setEditNumDraft(d => ({ ...d, min_temp: raw }));
                          const n = raw.trim() === '' ? null : Number(raw);
                          setEditingRowData(c => c ? { ...c, min_temp: n !== null && Number.isFinite(n) ? n : null } : c);
                        }}
                        className={`w-full bg-slate-800 border border-amber-500 rounded px-1 py-1 text-xs text-center text-blue-400 font-semibold${editTempInverted ? ' is-temp-invalid' : ''}`}
                      />
                    </td>
                    <td className="p-1 border-r border-slate-800">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label="수정 일지 최고온도"
                        aria-invalid={editTempInverted || undefined}
                        title={editTempInverted ? TEMP_RANGE_ERROR_MESSAGE : undefined}
                        value={editNumDraft.max_temp ?? (editingRowData.max_temp ?? '')}
                        onChange={(e) => {
                          if (error === TEMP_RANGE_ERROR_MESSAGE) setError('');
                          const raw = e.target.value;
                          setEditNumDraft(d => ({ ...d, max_temp: raw }));
                          const n = raw.trim() === '' ? null : Number(raw);
                          setEditingRowData(c => c ? { ...c, max_temp: n !== null && Number.isFinite(n) ? n : null } : c);
                        }}
                        className={`w-full bg-slate-800 border border-amber-500 rounded px-1 py-1 text-xs text-center text-red-400 font-semibold${editTempInverted ? ' is-temp-invalid' : ''}`}
                      />
                    </td>
                    <td className="p-1 border-r border-slate-800">
                      <select
                        aria-label="수정 일지 기상"
                        value={editingRowData.weather}
                        onChange={(e) => setEditingRowData({ ...editingRowData, weather: e.target.value })}
                        className="w-full bg-slate-800 border border-amber-500 rounded px-1 py-1 text-xs text-white"
                      >
                        <option value="">미입력</option>
                        <option value="맑음">맑음</option>
                        <option value="흐림">흐림</option>
                        <option value="비">비</option>
                        <option value="눈">눈</option>
                        {editingRowData.weather && !WEATHER_OPTIONS.includes(editingRowData.weather) && (
                          <option value={editingRowData.weather}>{editingRowData.weather}</option>
                        )}
                      </select>
                    </td>
                    <td className="p-1 border-r border-slate-800">
                      <input
                        type="text"
                        list="log-suggest-remicon"
                        aria-label="수정 일지 레미콘사"
                        value={editingRowData.remicon_company}
                        onChange={(e) => setEditingRowData({ ...editingRowData, remicon_company: e.target.value })}
                        className="w-full bg-slate-800 border border-amber-500 rounded px-1.5 py-1 text-xs text-white"
                      />
                    </td>
                    <td className="p-1 border-r border-slate-800">
                      <input
                        type="text"
                        list="log-suggest-strength"
                        aria-label="수정 일지 타설강도"
                        title="숫자만 입력하면 MPa가 자동으로 붙습니다."
                        value={editingRowData.strength || ''}
                        onChange={(e) => setEditingRowData({ ...editingRowData, strength: e.target.value })}
                        onBlur={(e) => { const strength = normalizeStrength(e.target.value); setEditingRowData(current => current ? { ...current, strength } : current); }}
                        className="w-full bg-slate-800 border border-amber-500 rounded px-1.5 py-1 text-xs text-center text-white"
                      />
                    </td>
                    <td className="p-1 border-r border-slate-800">
                      {(() => {
                        const preview = volumeTruckPreview(editingRowData.volume);
                        return (
                          <span className={`log-volume-input-wrap${preview ? ' has-trucks' : ''}`}>
                            <input
                              type="text"
                              inputMode="decimal"
                              aria-label="수정 일지 타설물량"
                              value={editNumDraft.volume ?? (editingRowData.volume ?? '')}
                              onChange={(e) => {
                                const raw = e.target.value;
                                setEditNumDraft(d => ({ ...d, volume: raw }));
                                const trimmed = raw.trim();
                                const n = trimmed === '' ? '' : Number(trimmed);
                                setEditingRowData(c => c ? { ...c, volume: n === '' || (typeof n === 'number' && Number.isFinite(n)) ? n : '' } : c);
                              }}
                              className="w-full bg-slate-800 border border-amber-500 rounded px-1.5 py-1 text-xs text-center text-white"
                            />
                            {preview && (
                              <span
                                className={`log-volume-preview${preview.high ? ' is-high' : ''}`}
                                aria-hidden="true"
                                title={preview.high ? '1,000m³ 이상입니다. 입력 물량을 확인하세요.' : `6m³ 기준 약 ${preview.label}`}
                              >
                                {preview.label}
                              </span>
                            )}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="p-1 border-r border-slate-800">
                      <WateringSelect
                        aria-label="수정 일지 살수"
                        value={editingRowData.curing_watering}
                        onChange={(e) => setEditingRowData({ ...editingRowData, curing_watering: e.target.value })}
                        className="w-full bg-slate-800 border border-amber-500 rounded px-1.5 py-1 text-xs text-white"
                      />
                    </td>
                    <td className="p-1 border-r border-slate-800">
                      <input
                        type="text"
                        list="log-suggest-protection"
                        aria-label="수정 일지 보양"
                        value={editingRowData.curing_protection}
                        onChange={(e) => setEditingRowData({ ...editingRowData, curing_protection: e.target.value })}
                        className="w-full bg-slate-800 border border-amber-500 rounded px-1.5 py-1 text-xs text-white"
                      />
                    </td>
                    <td className="p-1 text-center whitespace-nowrap">
                      <div className="record-row-actions flex items-center justify-center">
                        <button
                          onClick={() => saveInlineEdit(log.id, true)}
                          title="저장" aria-label="저장"
                          className="record-save-button p-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded shadow transition"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => cancelInlineEdit(log.id)}
                          title="취소" aria-label="취소"
                          className="p-1.5 bg-slate-700 hover:bg-slate-600 text-slate-300 rounded transition"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              }

              // DISPLAY ROW (메모이제이션된 요소를 재사용해 입력 행 타이핑 시 전체 행 재비교를 생략한다)
              return displayRowNodes[index];
            })}
            {filteredLogs.length === 0 && (
              <tr>
                <td colSpan={14} className="py-6 text-center text-xs text-slate-400">
                  <span>{logs.length ? '조건에 맞는 일지가 없습니다.' : '등록된 일지가 없습니다.'}</span>
                  {(activeFilterCount > 0 || Boolean(searchQuery.trim())) && (
                    <button
                      type="button"
                      className="ui-button ml-2"
                      onClick={() => onFiltersChange(emptyLogFilters())}
                    >
                      필터 초기화
                    </button>
                  )}
                </td>
              </tr>
            )}

          </tbody>
        </table>
        {datalistNodes}
      </div>}
      {/* Phones show one card per log instead of the wide table; tapping a card opens the edit sheet. */}
      {showMobileCards && mobileCardList}

      {/* Footer info */}
      <div className="p-3 bg-slate-950 border-t border-slate-800 text-[11px] text-slate-500 flex flex-col sm:flex-row justify-between items-center gap-2">
        {readOnly ? <p className="ui-note">종료된 현장이라 일지를 추가·수정·삭제할 수 없습니다. 조회·인쇄·엑셀 내보내기는 그대로 됩니다.</p> : <>
        <p className="log-footer-phone">아래 <strong>+ 새 일지</strong>로 입력하고, 일지 카드를 누르면 그 일지를 고치거나 지울 수 있습니다.</p>
        <div className="log-footer-desktop flex items-center gap-2">
          <span>✏️ <strong className="text-amber-400">표 직접 입력:</strong> 표 상단의 입력 행에 직접 입력 후 <strong className="text-slate-200">[추가]</strong> 또는 엔터를 누르면 바로 기록됩니다.</span>
        </div>
        <div className="log-footer-desktop">
          등록된 데이터 칸을 더블클릭해 수정하고, Enter나 행 밖을 누르면 저장, Esc를 누르면 취소됩니다.
        </div>
        </>}
      </div>
      {!readOnly && <div className="log-new-dock"><button type="button" className="log-new-button" onClick={() => setSheetLog(null)}>+ 새 일지</button></div>}

      </fieldset>
      {sheetLog !== undefined && <MobileLogSheet key={sheetLog?.id || 'new'} log={sheetLog} logs={logs} site={site}
        todayWeather={todayWeather} weatherError={weatherError} weatherWarnings={weatherWarnings}
        onAdd={async data => { if (!onQuickAddLog) throw new Error('등록 경로를 확인해주세요.'); await onQuickAddLog(data); }}
        onUpdate={async (id, data) => { if (!onQuickUpdateLog) throw new Error('수정 경로를 확인해주세요.'); await onQuickUpdateLog(id, data); }}
        onDelete={id => onDeleteLog(id, { rethrow: true })} onClose={() => setSheetLog(undefined)} />}
      {site && reportOpen && <DailyReportDialog site={site} logs={logs} canSave={!readOnly && !blocked && !!onSaveReportOptions}
        onSaveOptions={async options => { if (!onSaveReportOptions) throw new Error('저장 경로를 확인해주세요.'); await onSaveReportOptions(options); }}
        onClose={() => setReportOpen(false)} />}
      {site && summaryOpen && <VolumeSummaryDialog siteName={site.name} logs={filteredLogs} onExportExcel={onExportExcel}
        onClose={() => setSummaryOpen(false)} />}
      {site && auditOpen && <LogAuditDialog siteName={site.name} logs={filteredLogs} allLogs={logs}
        readOnly={readOnly} blocked={blocked}
        onEditLog={(log, column) => { pendingAuditJumpRef.current = { log, column }; setAuditOpen(false); }}
        onBulkUnify={onBulkUnifyLogs ? item => onBulkUnifyLogs(item.logIds, item.field, item.major) : undefined}
        onClose={() => setAuditOpen(false)} />}
      {showBackTop && (
        <button
          type="button"
          className="log-back-top"
          aria-label="맨 위로 이동"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
        >
          <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
          <span>맨 위로</span>
        </button>
      )}
    </div>
  );
};
