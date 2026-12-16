import { PouringLog, PouringLogInput, Site } from './types';
import { validDate } from './pouring-progress';
import { remiconTrucks } from './remicon';
import { validateReportOptions } from './daily-report';
import { localToday } from './date-only';

export { localToday };

export function volumeText(volume: PouringLog['volume']) {
  if (volume === null || volume === undefined || volume === '') return '';
  return `${volume} m³${Number(volume) > 0 ? ` (${remiconTrucks(Number(volume))}대)` : ''}`;
}

export function newLog(siteId = '', category = '1'): PouringLogInput {
  return { site_id: siteId, category, date: localToday(), building: '', floor: '', member_type: '슬라브', min_temp: null, max_temp: null, weather: '', remicon_company: '', strength: '', volume: '', curing_watering: '', curing_protection: '', remarks: '' };
}
export function validateSites(value: unknown): asserts value is Site[] {
  if (!Array.isArray(value)) throw new Error('현장 목록 형식을 확인해주세요.');
  const ids = new Set<string>();
  for (const s of value) {
    if (!s || typeof s.id !== 'string' || !s.id || ids.has(s.id) || typeof s.name !== 'string' || !s.name.trim() || ['code', 'address', 'created_at'].some(k => s[k] != null && typeof s[k] !== 'string')) throw new Error('현장 정보가 올바르지 않습니다.');
    if (s.status != null && s.status !== 'active' && s.status !== 'closed' || (s.status === 'closed') !== (typeof s.closed_at === 'string' && validDate(s.closed_at)) || (s.status !== 'closed' && s.closed_at != null)) throw new Error('현장 진행·종료 상태가 올바르지 않습니다.');
    validateReportOptions(s.report_options);
    const area = s.weather_area;
    if (area != null && (typeof area !== 'object' || typeof area.code !== 'string' || typeof area.label !== 'string' || !area.label.trim()
      || ![area.nx, area.ny].every(v => Number.isInteger(v) && v > 0))) throw new Error('현장의 기상 위치 정보가 올바르지 않습니다.');
    ids.add(s.id);
  }
}
export function validateLogs(value: unknown): asserts value is PouringLog[] {
  if (!Array.isArray(value)) throw new Error('일지 목록 형식을 확인해주세요.');
  const ids = new Set<string>();
  for (const log of value) {
    if (!log || typeof log.id !== 'string' || !log.id || ids.has(log.id) || typeof log.site_id !== 'string' || !log.site_id || !validDate(log.date)
      || ['category','building','floor','member_type','weather','remicon_company','curing_watering','curing_protection'].some(k => typeof log[k] !== 'string')
      || ['strength','remarks','created_at'].some(k => log[k] != null && typeof log[k] !== 'string')
      || ['min_temp','max_temp'].some(k => log[k] !== null && (typeof log[k] !== 'number' || !Number.isFinite(log[k])))
      || (log.volume != null && log.volume !== '' && !((typeof log.volume === 'number' || typeof log.volume === 'string') && Number.isFinite(Number(log.volume))))) throw new Error('일지 정보가 올바르지 않습니다. 원본을 확인해주세요.');
    ids.add(log.id);
  }
}
export type LogValidationField = 'site_id' | 'building' | 'floor' | 'member_type' | 'min_temp' | 'max_temp' | 'volume';

export interface LogValidationIssue {
  fields: LogValidationField[];
  focusField: LogValidationField | null;
  message: string;
}

const REQUIRED_LOG_FIELDS: readonly [Exclude<LogValidationField, 'site_id' | 'min_temp' | 'max_temp' | 'volume'>, string][] = [
  ['building', '동(구역)'],
  ['floor', '층'],
  ['member_type', '부위'],
];

export const TEMP_RANGE_ERROR_MESSAGE = '최저온도는 최고온도보다 높을 수 없습니다.';

/** 최저온도와 최고온도가 모두 유효한 숫자이고 역전(최저 > 최고)되었는지 판별한다. */
export function isTempRangeInverted(minTemp: number | null, maxTemp: number | null): boolean {
  return minTemp !== null && maxTemp !== null && Number.isFinite(minTemp) && Number.isFinite(maxTemp) && minTemp > maxTemp;
}

/** 타설일지 입력의 누락 항목과 온도·물량 오류를 항목 단위로 진단한다. */
export function findLogInputIssue(input: PouringLogInput): LogValidationIssue | null {
  if (!input.site_id) {
    return { fields: ['site_id'], focusField: null, message: '현장을 먼저 선택해주세요.' };
  }
  const missing: ('building' | 'floor' | 'member_type')[] = [];
  const labels: string[] = [];
  for (const [key, label] of REQUIRED_LOG_FIELDS) {
    if (!input[key].trim()) {
      missing.push(key);
      labels.push(label);
    }
  }
  if (missing.length > 0) {
    const particle = missing[missing.length - 1] === 'member_type' ? '를' : '을';
    return {
      fields: missing,
      focusField: missing[0],
      message: `${labels.join('·')}${particle} 입력해주세요.`,
    };
  }
  if (isTempRangeInverted(input.min_temp, input.max_temp)) {
    return {
      fields: ['min_temp', 'max_temp'],
      focusField: 'min_temp',
      message: TEMP_RANGE_ERROR_MESSAGE,
    };
  }
  if (input.volume != null && input.volume !== '' && Number(input.volume) < 0) {
    return {
      fields: ['volume'],
      focusField: 'volume',
      message: '타설물량은 0 이상으로 입력해주세요.',
    };
  }
  return null;
}

export function validateLogInput(input: PouringLogInput): void {
  validateLogs([{ ...input, id: 'validation' }]);
  const issue = findLogInputIssue(input);
  if (issue) throw new Error(issue.message);
}
export function readLocalData(storage: Storage) {
  let sites, logs;
  try { sites = JSON.parse(storage.getItem('cp_sites') ?? '[]'); logs = JSON.parse(storage.getItem('cp_logs') ?? '[]'); }
  catch { throw new Error('저장 자료의 형식이 올바르지 않습니다. 원본 자료를 보관한 뒤 정상 백업으로 복원해주세요.'); }
  validateSites(sites); validateLogs(logs);
  return { sites, logs };
}
// Synchronous compare/write/verify, with rollback. No render-time auto-save.
// The screen keeps sites in name order while storage keeps them in the order they were written, so sites are compared by id order.
const byId = (sites: Site[]) => [...sites].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export function writeLocalData(storage: Storage, before: { sites: Site[]; logs: PouringLog[] }, after: { sites: Site[]; logs: PouringLog[] }) {
  const current = readLocalData(storage);
  if (JSON.stringify(byId(current.sites)) !== JSON.stringify(byId(before.sites)) || JSON.stringify(current.logs) !== JSON.stringify(before.logs)) throw new Error('다른 화면에서 현장 또는 일지를 변경했습니다. 새로고침 후 다시 시도해주세요.');
  validateSites(after.sites); validateLogs(after.logs);
  writeStorage(storage, [['cp_sites', JSON.stringify(after.sites)], ['cp_logs', JSON.stringify(after.logs)]]);
}
export function writeStorage(storage: Storage, changes: [string, string | null][]) {
  const original = changes.map(([key]) => [key, storage.getItem(key)] as const);
  try {
    for (const [key, value] of changes) {
      if (value === null) storage.removeItem(key); else storage.setItem(key, value);
      if (storage.getItem(key) !== value) throw new Error('브라우저 저장에 실패했습니다.');
    }
  } catch (error) {
    let failed = false;
    for (const [key, value] of [...original].reverse()) {
      if (storage.getItem(key) === value) continue;
      try { if (value === null) storage.removeItem(key); else storage.setItem(key, value); }
      catch { failed = true; }
    }
    if (failed) throw new Error('저장과 원복에 실패했습니다. 입력을 중지하고 원본 백업을 저장해주세요.');
    throw error;
  }
}
export interface LogFilters { search: string; weather: string; from: string; to: string; building: string; floor: string; member: string }
export const emptyLogFilters = (): LogFilters => ({ search: '', weather: 'ALL', from: '', to: '', building: '', floor: '', member: '' });
export type PeriodPresetKey = 'today' | 'thisWeek' | 'thisMonth' | 'lastMonth';
export interface PeriodPreset { key: PeriodPresetKey; label: string }
export const PERIOD_PRESETS: readonly PeriodPreset[] = [
  { key: 'today', label: '오늘' },
  { key: 'thisWeek', label: '이번 주' },
  { key: 'thisMonth', label: '이번 달' },
  { key: 'lastMonth', label: '지난 달' },
];
function formatYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
// 빠른 기간 필터(오늘·이번 주 월~일·이번 달·지난 달)의 시작일·종료일을 로컬 달력 기준으로 계산한다.
export function periodPresetRange(preset: PeriodPresetKey, baseDate: string = localToday()): { from: string; to: string } {
  const parts = baseDate.split('-').map(Number);
  const [year, month, day] = parts.length === 3 && parts.every(Number.isFinite)
    ? parts
    : localToday().split('-').map(Number);
  if (preset === 'today') {
    const today = formatYmd(year, month, day);
    return { from: today, to: today };
  }
  if (preset === 'thisWeek') {
    const date = new Date(year, month - 1, day);
    const offsetToMonday = (date.getDay() + 6) % 7;
    const monday = new Date(year, month - 1, day - offsetToMonday);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    return {
      from: formatYmd(monday.getFullYear(), monday.getMonth() + 1, monday.getDate()),
      to: formatYmd(sunday.getFullYear(), sunday.getMonth() + 1, sunday.getDate()),
    };
  }
  if (preset === 'thisMonth') {
    const lastDay = new Date(year, month, 0).getDate();
    return { from: formatYmd(year, month, 1), to: formatYmd(year, month, lastDay) };
  }
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevLastDay = new Date(prevYear, prevMonth, 0).getDate();
  return { from: formatYmd(prevYear, prevMonth, 1), to: formatYmd(prevYear, prevMonth, prevLastDay) };
}
export type LogSortKey = 'date' | 'building' | 'floor' | 'member_type' | 'min_temp' | 'max_temp' | 'weather' | 'remicon_company' | 'strength' | 'volume' | 'curing_watering' | 'curing_protection';
export interface LogSort { key: LogSortKey; direction: 'asc' | 'desc' }
export const defaultLogSort: LogSort = { key: 'date', direction: 'desc' };
const logCollator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
export function sortLogs(logs: PouringLog[], sort: LogSort): PouringLog[] {
  const numeric = sort.key === 'min_temp' || sort.key === 'max_temp' || sort.key === 'volume';
  return [...logs].sort((a, b) => {
    const left = a[sort.key], right = b[sort.key];
    const emptyLeft = left == null || String(left).trim() === '' || (numeric && !Number.isFinite(Number(left)));
    const emptyRight = right == null || String(right).trim() === '' || (numeric && !Number.isFinite(Number(right)));
    // Missing values stay last in either direction; zero remains a real number.
    if (emptyLeft || emptyRight) return Number(emptyLeft) - Number(emptyRight);
    const compared = numeric ? Number(left) - Number(right) : logCollator.compare(String(left), String(right));
    return sort.direction === 'asc' ? compared : -compared;
  });
}
export function filterLogs(logs: PouringLog[], f: LogFilters) {
  const q = f.search.trim().toLocaleLowerCase();
  return logs.filter(log => (!f.from || log.date >= f.from) && (!f.to || log.date <= f.to) && (!f.building || log.building === f.building) && (!f.floor || log.floor === f.floor) && (!f.member || log.member_type === f.member) && (f.weather === 'ALL' || log.weather === f.weather) && [log.date, log.building, log.floor, log.member_type, log.remicon_company, log.strength || '', log.curing_watering, log.curing_protection, log.remarks || ''].some(v => v.toLocaleLowerCase().includes(q)));
}
export interface LogFieldSuggestions {
  building: string[];
  remicon_company: string[];
  strength: string[];
  curing_protection: string[];
}
function rankSuggestions(
  logs: PouringLog[],
  pick: (log: PouringLog) => string | null | undefined,
  ignore?: (value: string) => boolean,
): string[] {
  const stats = new Map<string, { count: number; latestDate: string }>();
  for (const log of logs) {
    const raw = (pick(log) ?? '').trim();
    if (!raw || (ignore && ignore(raw))) continue;
    const prev = stats.get(raw);
    if (!prev) stats.set(raw, { count: 1, latestDate: log.date });
    else stats.set(raw, { count: prev.count + 1, latestDate: log.date > prev.latestDate ? log.date : prev.latestDate });
  }
  return Array.from(stats.entries())
    .sort(([aVal, aStat], [bVal, bStat]) => (
      bStat.count - aStat.count
      || bStat.latestDate.localeCompare(aStat.latestDate)
      || logCollator.compare(aVal, bVal)
    ))
    .map(([value]) => value);
}
// 현재 현장의 기존 일지에서 자주·최근 쓰인 동·레미콘사·강도·보양 자동완성 후보를 추출한다.
export function logFieldSuggestions(logs: PouringLog[]): LogFieldSuggestions {
  return {
    building: rankSuggestions(logs, l => l.building),
    remicon_company: rankSuggestions(logs, l => l.remicon_company),
    strength: rankSuggestions(logs, l => l.strength),
    curing_protection: rankSuggestions(logs, l => l.curing_protection, v => v === '보양 없음' || v === '없음'),
  };
}
