import type { PouringLog } from './types';
import { validDate } from './pouring-progress';
import { isTempRangeInverted, localToday } from './log-data';
import { estimateDailyMeanTemp } from './curing-guide';
import { normalizeRemicon, parsePositiveVolume } from './remicon';
import { normalizeStrength } from './strength';
import { normalizeProtection, normalizeWatering } from './watering';

export type AuditCategory = 'volume' | 'temp' | 'missing' | 'curing' | 'naming' | 'duplicate' | 'date';
export type AuditUnifyField = 'remicon_company' | 'building';

export interface LogAuditItem {
  id: string;
  logId: string;
  category: AuditCategory;
  severity: 'danger' | 'warn';
  date: string;
  location: string;
  typeLabel: string;
  valueText: string;
  reason: string;
  targetColumn: number;
}

export interface NamingAuditItem {
  id: string;
  field: AuditUnifyField;
  fieldLabel: string;
  minor: string;
  minorCount: number;
  major: string;
  majorCount: number;
  logIds: string[];
}

export interface AuditCategoryCount {
  key: AuditCategory;
  label: string;
  count: number;
  tone: 'danger' | 'warn' | 'ok';
}

export interface LogAuditReport {
  checkedCount: number;
  totalIssueCount: number;
  items: LogAuditItem[];
  namingItems: NamingAuditItem[];
  categories: AuditCategoryCount[];
}

const VOLUME_ABS_OUTLIER = 1000;
const VOLUME_REL_MIN_SAMPLES = 5;
const VOLUME_REL_MULTIPLIER = 5;
const VOLUME_REL_MIN_VALUE = 500;
const VOLUME_TINY_THRESHOLD = 1;
const STRENGTH_MIN_MPA = 10;
const STRENGTH_MAX_MPA = 100;
const TEMP_MIN_BOUND = -30;
const TEMP_MAX_BOUND = 45;
const COMPOSITE_VALUE_PATTERN = /[,/(]/;

const MISSING_FIELDS: readonly { key: keyof Pick<PouringLog, 'building' | 'floor' | 'member_type' | 'weather' | 'remicon_company' | 'strength'>; label: string; column: number; critical: boolean }[] = [
  { key: 'building', label: '동(구역)', column: 2, critical: true },
  { key: 'floor', label: '층', column: 3, critical: true },
  { key: 'member_type', label: '부위', column: 4, critical: true },
  { key: 'weather', label: '기상', column: 7, critical: false },
  { key: 'remicon_company', label: '레미콘사', column: 8, critical: false },
  { key: 'strength', label: '타설강도', column: 9, critical: false },
];

function formatLocation(log: PouringLog): string {
  const text = [log.building, log.floor, log.member_type].map(v => (v ?? '').trim()).filter(Boolean).join(' ');
  return text || '위치 미입력';
}

function computeMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function isMatOrFoundation(log: PouringLog): boolean {
  const target = `${log.member_type ?? ''} ${log.floor ?? ''}`;
  return /기초|mat/i.test(target);
}

function checkVolume(log: PouringLog, median: number | null, sampleCount: number): LogAuditItem | null {
  const raw = log.volume;
  const empty = raw === null || raw === undefined || String(raw).trim() === '';
  const vol = parsePositiveVolume(raw);
  if (empty || vol <= 0) {
    return {
      id: `vol-missing:${log.id}`,
      logId: log.id,
      category: 'volume',
      severity: 'danger',
      date: log.date,
      location: formatLocation(log),
      typeLabel: '물량 누락',
      valueText: empty ? '타설물량 비어 있음' : `${raw} m³`,
      reason: empty ? '' : '0 이하 입력',
      targetColumn: 10,
    };
  }
  if (vol < VOLUME_TINY_THRESHOLD) {
    return {
      id: `vol-tiny:${log.id}`,
      logId: log.id,
      category: 'volume',
      severity: 'warn',
      date: log.date,
      location: formatLocation(log),
      typeLabel: '소량 타설 확인',
      valueText: `${vol} m³`,
      reason: '1 m³ 미만 입력',
      targetColumn: 10,
    };
  }
  const absOutlier = vol >= VOLUME_ABS_OUTLIER;
  const relOutlier = sampleCount >= VOLUME_REL_MIN_SAMPLES && median !== null && median > 0 && vol >= median * VOLUME_REL_MULTIPLIER && vol > VOLUME_REL_MIN_VALUE;
  if (absOutlier || relOutlier) {
    const reasons: string[] = [];
    if (absOutlier) reasons.push(`${VOLUME_ABS_OUTLIER.toLocaleString('ko-KR')} m³ 이상`);
    if (relOutlier && median !== null) reasons.push(`중앙값 ${median.toLocaleString('ko-KR')} m³의 ${(vol / median).toFixed(1)}배`);
    const isMat = isMatOrFoundation(log);
    return {
      id: `vol-outlier:${log.id}`,
      logId: log.id,
      category: 'volume',
      severity: isMat ? 'warn' : 'danger',
      date: log.date,
      location: formatLocation(log),
      typeLabel: isMat ? '대량 타설 확인' : '물량 오타 의심',
      valueText: `${vol.toLocaleString('ko-KR')} m³`,
      reason: reasons.join(' · '),
      targetColumn: 10,
    };
  }
  return null;
}

function checkTemp(log: PouringLog): LogAuditItem | null {
  const min = log.min_temp;
  const max = log.max_temp;
  if (isTempRangeInverted(min, max)) {
    return {
      id: `temp-inv:${log.id}`,
      logId: log.id,
      category: 'temp',
      severity: 'danger',
      date: log.date,
      location: formatLocation(log),
      typeLabel: '기온 역전',
      valueText: `최저 ${min}℃ / 최고 ${max}℃`,
      reason: '최저 > 최고',
      targetColumn: 5,
    };
  }
  if (min === null && max === null) {
    return {
      id: `temp-miss:${log.id}`,
      logId: log.id,
      category: 'temp',
      severity: 'warn',
      date: log.date,
      location: formatLocation(log),
      typeLabel: '기온 누락',
      valueText: '최저·최고온도 비어 있음',
      reason: '',
      targetColumn: 5,
    };
  }
  if (min === null || max === null) {
    return {
      id: `temp-part:${log.id}`,
      logId: log.id,
      category: 'temp',
      severity: 'warn',
      date: log.date,
      location: formatLocation(log),
      typeLabel: '기온 누락',
      valueText: `최저 ${min ?? '-'}℃ / 최고 ${max ?? '-'}℃`,
      reason: min === null ? '최저온도 비어 있음' : '최고온도 비어 있음',
      targetColumn: min === null ? 5 : 6,
    };
  }
  if (min < TEMP_MIN_BOUND || max > TEMP_MAX_BOUND || min > TEMP_MAX_BOUND || max < TEMP_MIN_BOUND) {
    return {
      id: `temp-range:${log.id}`,
      logId: log.id,
      category: 'temp',
      severity: 'danger',
      date: log.date,
      location: formatLocation(log),
      typeLabel: '기온 범위 이상',
      valueText: `최저 ${min}℃ / 최고 ${max}℃`,
      reason: `${TEMP_MIN_BOUND}~${TEMP_MAX_BOUND}℃ 범위 초과`,
      targetColumn: min < TEMP_MIN_BOUND || min > TEMP_MAX_BOUND ? 5 : 6,
    };
  }
  return null;
}

function checkMissing(log: PouringLog): LogAuditItem | null {
  const missing = MISSING_FIELDS.filter(f => !String(log[f.key] ?? '').trim());
  if (missing.length === 0) return null;
  const labels = missing.map(f => f.label);
  const critical = missing.some(f => f.critical);
  return {
    id: `missing:${log.id}`,
    logId: log.id,
    category: 'missing',
    severity: critical ? 'danger' : 'warn',
    date: log.date,
    location: formatLocation(log),
    typeLabel: labels.length === 1 ? `${labels[0]} 누락` : '기본 칸 누락',
    valueText: labels.join(' · '),
    reason: critical ? '필수 항목 비어 있음' : '미입력 항목',
    targetColumn: missing[0].column,
  };
}

function isLeanConcrete(log: PouringLog): boolean {
  return /버림/.test(`${log.floor ?? ''} ${log.member_type ?? ''} ${log.building ?? ''}`);
}

function isVerticalOnlyMember(log: PouringLog): boolean {
  const member = log.member_type ?? '';
  if (/슬라브|슬래브|바닥|기초|mat/i.test(member)) return false;
  return /벽|기둥|보/.test(member);
}

function hasMoistureProtection(protection: string | null | undefined): boolean {
  return /양생제|피막|습윤|양생포|부직포|마대|살수/.test(protection ?? '');
}

function checkCuring(log: PouringLog): LogAuditItem[] {
  if (isLeanConcrete(log)) return [];
  const results: LogAuditItem[] = [];
  const min = log.min_temp;
  const max = log.max_temp;
  const mean = estimateDailyMeanTemp(min, max);
  const noProtection = normalizeProtection(log.curing_protection) === '보양 없음';
  const isCold = (min !== null && min <= 0) || (mean !== null && mean <= 4);
  const isWet = log.weather === '비' || log.weather === '눈';

  if (noProtection && (isCold || isWet)) {
    const tempPart = min !== null || max !== null ? `${min ?? '-'}℃ / ${max ?? '-'}℃` : log.weather;
    let typeLabel: string;
    let valueText: string;
    let reason: string;
    if (isCold && isWet) {
      typeLabel = '한중·강수 양생';
      valueText = `${tempPart} · ${log.weather} · 보양 없음`;
      reason = log.weather === '눈' ? '저온·강설 보양 미기재' : '저온·강수 보양 미기재';
    } else if (isCold) {
      typeLabel = '한중 양생';
      valueText = `${tempPart} · 보양 없음`;
      reason = min !== null && min <= 0 ? '최저 0℃ 이하' : '일평균 4℃ 이하';
    } else {
      typeLabel = log.weather === '눈' ? '강설 양생' : '우천 양생';
      valueText = `${log.weather} · 보양 없음`;
      reason = log.weather === '눈' ? '강설일 보양 미기재' : '강수일 보양 미기재';
    }
    results.push({
      id: `curing-prot:${log.id}`,
      logId: log.id,
      category: 'curing',
      severity: 'warn',
      date: log.date,
      location: formatLocation(log),
      typeLabel,
      valueText,
      reason,
      targetColumn: 12,
    });
  }

  const wateringNorm = normalizeWatering(log.curing_watering).trim();
  const noWatering = !wateringNorm || wateringNorm === '1일 0회 살수';
  const skipHotWatering = isVerticalOnlyMember(log) || hasMoistureProtection(log.curing_protection);
  if (max !== null && max > 30 && noWatering && !skipHotWatering) {
    results.push({
      id: `curing-water:${log.id}`,
      logId: log.id,
      category: 'curing',
      severity: 'warn',
      date: log.date,
      location: formatLocation(log),
      typeLabel: '서중 살수',
      valueText: `최고 ${max}℃ · ${wateringNorm || '살수 비어 있음'}`,
      reason: '최고 30℃ 초과',
      targetColumn: 11,
    });
  }

  return results;
}

function parseStrengthMpa(raw: string | null | undefined): number | null {
  const cleaned = (raw ?? '').trim();
  if (!cleaned || COMPOSITE_VALUE_PATTERN.test(cleaned)) return null;
  const spec = /^\d+(?:\.\d+)?-(\d+(?:\.\d+)?)-/.exec(cleaned);
  if (spec) {
    const n = Number(spec[1]);
    return Number.isFinite(n) ? n : null;
  }
  const simple = /^(\d+(?:\.\d+)?)\s*(?:MPa)?$/i.exec(cleaned);
  if (simple) {
    const n = Number(simple[1]);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function checkStrengthAnomalies(
  targetLogs: readonly PouringLog[],
  referenceLogs: readonly PouringLog[],
): LogAuditItem[] {
  const results: LogAuditItem[] = [];
  const refByMpa = new Map<number, Map<string, number>>();
  for (const log of referenceLogs) {
    const mpa = parseStrengthMpa(log.strength);
    if (mpa === null || mpa < STRENGTH_MIN_MPA || mpa > STRENGTH_MAX_MPA) continue;
    const norm = normalizeStrength(log.strength).trim();
    if (!norm) continue;
    let counts = refByMpa.get(mpa);
    if (!counts) {
      counts = new Map<string, number>();
      refByMpa.set(mpa, counts);
    }
    counts.set(norm, (counts.get(norm) ?? 0) + 1);
  }

  const majorByMpa = new Map<number, { major: string; majorCount: number }>();
  for (const [mpa, counts] of Array.from(refByMpa.entries())) {
    if (counts.size < 2) continue;
    const ranked = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
    majorByMpa.set(mpa, { major: ranked[0][0], majorCount: ranked[0][1] });
  }

  for (const log of targetLogs) {
    const mpa = parseStrengthMpa(log.strength);
    if (mpa === null) continue;
    const norm = normalizeStrength(log.strength).trim() || (log.strength ?? '').trim();
    if (mpa < STRENGTH_MIN_MPA || mpa > STRENGTH_MAX_MPA) {
      results.push({
        id: `strength-range:${log.id}`,
        logId: log.id,
        category: 'naming',
        severity: 'warn',
        date: log.date,
        location: formatLocation(log),
        typeLabel: '강도 수치 확인',
        valueText: norm,
        reason: `${STRENGTH_MIN_MPA}~${STRENGTH_MAX_MPA} MPa 범위 초과`,
        targetColumn: 9,
      });
      continue;
    }
    const mixed = majorByMpa.get(mpa);
    if (mixed && norm !== mixed.major) {
      results.push({
        id: `strength-mix:${log.id}`,
        logId: log.id,
        category: 'naming',
        severity: 'warn',
        date: log.date,
        location: formatLocation(log),
        typeLabel: '강도 표기 혼재',
        valueText: `${norm} → ${mixed.major}`,
        reason: `현장 다수 표기 ${mixed.major} (${mixed.majorCount}건)`,
        targetColumn: 9,
      });
    }
  }
  return results;
}

function checkDuplicates(targetLogs: readonly PouringLog[]): LogAuditItem[] {
  const groups = new Map<string, PouringLog[]>();
  for (const log of targetLogs) {
    const vol = parsePositiveVolume(log.volume);
    const key = [
      log.date.trim(),
      log.building.trim().toUpperCase(),
      log.floor.trim().toUpperCase(),
      log.member_type.trim(),
      normalizeRemicon(log.remicon_company).trim().toUpperCase(),
      normalizeStrength(log.strength).trim().toUpperCase(),
      vol > 0 ? String(vol) : String(log.volume ?? '').trim(),
    ].join('\u0000');
    const list = groups.get(key);
    if (list) list.push(log);
    else groups.set(key, [log]);
  }

  const results: LogAuditItem[] = [];
  for (const [, list] of Array.from(groups.entries())) {
    if (list.length < 2) continue;
    for (let i = 1; i < list.length; i++) {
      const log = list[i];
      const vol = parsePositiveVolume(log.volume);
      const strength = normalizeStrength(log.strength).trim();
      const parts = [vol > 0 ? `${vol.toLocaleString('ko-KR')} m³` : '물량 미입력', strength].filter(Boolean);
      results.push({
        id: `dup:${log.id}`,
        logId: log.id,
        category: 'duplicate',
        severity: 'warn',
        date: log.date,
        location: formatLocation(log),
        typeLabel: '동일 행 중복 의심',
        valueText: parts.join(' · '),
        reason: `동일 조건 ${list.length}건`,
        targetColumn: 10,
      });
    }
  }
  return results;
}

function checkDate(log: PouringLog, today: string): LogAuditItem | null {
  if (!validDate(log.date)) {
    return {
      id: `date-invalid:${log.id}`,
      logId: log.id,
      category: 'date',
      severity: 'danger',
      date: log.date || '-',
      location: formatLocation(log),
      typeLabel: '날짜 형식 오류',
      valueText: log.date || '비어 있음',
      reason: 'YYYY-MM-DD 형식 확인',
      targetColumn: 1,
    };
  }
  if (log.date > today) {
    return {
      id: `date-future:${log.id}`,
      logId: log.id,
      category: 'date',
      severity: 'warn',
      date: log.date,
      location: formatLocation(log),
      typeLabel: '미래 일자',
      valueText: log.date,
      reason: `오늘(${today.slice(5).replace('-', '.')}) 이후`,
      targetColumn: 1,
    };
  }
  return null;
}

function companyCanonicalKey(raw: string): string | null {
  const cleaned = normalizeRemicon(raw).trim();
  if (!cleaned || COMPOSITE_VALUE_PATTERN.test(cleaned)) return null;
  const core = cleaned
    .replace(/주식회사|\(주\)|㈜/g, '')
    .replace(/\s+/g, '')
    .replace(/(?:산업|기업|개발|건업|공업|물산|건재|아스콘|시멘트|콘크리트)$/g, '')
    .toUpperCase();
  return core.length >= 2 ? core : null;
}

function buildingCanonicalKey(raw: string): string | null {
  const cleaned = raw.trim();
  if (!cleaned || COMPOSITE_VALUE_PATTERN.test(cleaned)) return null;
  const compact = cleaned.replace(/\s+/g, '').toUpperCase();
  const numDong = /^(\d+)동?$/.exec(compact);
  if (numDong) return `DONG:${numDong[1]}`;
  return `RAW:${compact}`;
}

function detectNamingInconsistencies(
  targetLogs: readonly PouringLog[],
  referenceLogs: readonly PouringLog[],
  field: AuditUnifyField,
  fieldLabel: string,
  keyOf: (raw: string) => string | null,
): NamingAuditItem[] {
  const refGroups = new Map<string, Map<string, number>>();
  for (const log of referenceLogs) {
    const val = (log[field] ?? '').trim();
    const key = keyOf(val);
    if (!key) continue;
    let counts = refGroups.get(key);
    if (!counts) {
      counts = new Map<string, number>();
      refGroups.set(key, counts);
    }
    counts.set(val, (counts.get(val) ?? 0) + 1);
  }

  const targetGroups = new Map<string, Map<string, string[]>>();
  for (const log of targetLogs) {
    const val = (log[field] ?? '').trim();
    const key = keyOf(val);
    if (!key) continue;
    let map = targetGroups.get(key);
    if (!map) {
      map = new Map<string, string[]>();
      targetGroups.set(key, map);
    }
    const ids = map.get(val);
    if (ids) ids.push(log.id);
    else map.set(val, [log.id]);
  }

  const results: NamingAuditItem[] = [];
  for (const [key, refCounts] of Array.from(refGroups.entries())) {
    if (refCounts.size < 2) continue;
    const ranked = Array.from(refCounts.entries()).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0], 'ko'));
    const [major, majorCount] = ranked[0];
    const targetMap = targetGroups.get(key);
    if (!targetMap) continue;
    for (const [minor, logIds] of Array.from(targetMap.entries())) {
      if (minor === major || logIds.length === 0) continue;
      results.push({
        id: `naming:${field}:${key}:${minor}`,
        field,
        fieldLabel,
        minor,
        minorCount: logIds.length,
        major,
        majorCount,
        logIds,
      });
    }
  }
  return results.sort((a, b) => b.minorCount - a.minorCount || a.minor.localeCompare(b.minor, 'ko'));
}

/** 타설일지 배열을 6개 마감 점검 규칙으로 검사해 체크리스트 요약을 반환한다. */
export function auditLogs(
  targetLogs: readonly PouringLog[],
  referenceLogs: readonly PouringLog[] = targetLogs,
  today: string = localToday(),
): LogAuditReport {
  const refVolumes = referenceLogs.map(log => parsePositiveVolume(log.volume)).filter(v => v > 0);
  const medianVolume = computeMedian(refVolumes);

  const items: LogAuditItem[] = [];
  for (const log of targetLogs) {
    const volIssue = checkVolume(log, medianVolume, refVolumes.length);
    if (volIssue) items.push(volIssue);
    const tempIssue = checkTemp(log);
    if (tempIssue) items.push(tempIssue);
    const missIssue = checkMissing(log);
    if (missIssue) items.push(missIssue);
    items.push(...checkCuring(log));
    const dateIssue = checkDate(log, today);
    if (dateIssue) items.push(dateIssue);
  }

  items.push(...checkStrengthAnomalies(targetLogs, referenceLogs));
  items.push(...checkDuplicates(targetLogs));

  // 심각도(danger 우선) -> 최신 날짜순 -> 유형명 순으로 정렬한다.
  items.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'danger' ? -1 : 1;
    const dateDiff = b.date.localeCompare(a.date);
    if (dateDiff !== 0) return dateDiff;
    return a.typeLabel.localeCompare(b.typeLabel, 'ko');
  });

  const namingItems: NamingAuditItem[] = [
    ...detectNamingInconsistencies(targetLogs, referenceLogs, 'remicon_company', '레미콘사', companyCanonicalKey),
    ...detectNamingInconsistencies(targetLogs, referenceLogs, 'building', '동(구역)', buildingCanonicalKey),
  ];

  const countOf = (cat: AuditCategory): { count: number; hasDanger: boolean } => {
    const matched = items.filter(i => i.category === cat);
    return { count: matched.length, hasDanger: matched.some(i => i.severity === 'danger') };
  };

  const vol = countOf('volume');
  const temp = countOf('temp');
  const miss = countOf('missing');
  const curing = countOf('curing');
  const namingLogs = countOf('naming');
  const dup = countOf('duplicate');
  const date = countOf('date');
  const namingTotal = namingItems.length + namingLogs.count;

  const categories: AuditCategoryCount[] = [
    { key: 'volume', label: '물량 누락·오타', count: vol.count, tone: vol.count === 0 ? 'ok' : vol.hasDanger ? 'danger' : 'warn' },
    { key: 'temp', label: '기온 이상', count: temp.count, tone: temp.count === 0 ? 'ok' : temp.hasDanger ? 'danger' : 'warn' },
    { key: 'missing', label: '기본 칸 누락', count: miss.count, tone: miss.count === 0 ? 'ok' : miss.hasDanger ? 'danger' : 'warn' },
    { key: 'curing', label: '양생 미기재', count: curing.count, tone: curing.count === 0 ? 'ok' : 'warn' },
    { key: 'naming', label: '표기·강도', count: namingTotal, tone: namingTotal === 0 ? 'ok' : 'warn' },
    { key: 'duplicate', label: '중복 의심', count: dup.count, tone: dup.count === 0 ? 'ok' : 'warn' },
    { key: 'date', label: '날짜 형식', count: date.count, tone: date.count === 0 ? 'ok' : date.hasDanger ? 'danger' : 'warn' },
  ];

  return {
    checkedCount: targetLogs.length,
    totalIssueCount: items.length + namingItems.length,
    items,
    namingItems,
    categories,
  };
}
