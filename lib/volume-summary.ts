import type { PouringLog } from './types';
import { normalizeRemicon, remiconTrucks } from './remicon';
import { normalizeStrength } from './strength';
import { validDate } from './pouring-progress';

export type VolumeSummaryTab = 'month' | 'pair' | 'company' | 'strength' | 'member';

export interface VolumeSummaryRow {
  key: string;
  label: string;
  subLabel?: string;
  count: number;
  volume: number;
  trucks: number;
  ratio: number;
  isMissing?: boolean;
  isSubMissing?: boolean;
  isVendorStart?: boolean;
}

export interface VolumeSummary {
  count: number;
  volume: number;
  trucks: number;
  byMonth: VolumeSummaryRow[];
  byPair: VolumeSummaryRow[];
  byCompany: VolumeSummaryRow[];
  byStrength: VolumeSummaryRow[];
  byMember: VolumeSummaryRow[];
}

interface Bucket {
  key: string;
  label: string;
  subLabel?: string;
  count: number;
  volume: number;
  trucks: number;
  isMissing?: boolean;
  isSubMissing?: boolean;
}

const MISSING = '미입력';

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

const parseVolume = (value: PouringLog['volume']): number => {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function companyGroupLabel(raw?: string | null): string {
  const cleaned = normalizeRemicon(raw).trim();
  return cleaned || MISSING;
}

export function strengthGroupLabel(raw?: string | null): string {
  const cleaned = normalizeStrength(raw).trim();
  return cleaned || MISSING;
}

export function memberGroupLabel(raw?: string | null): string {
  const cleaned = (raw ?? '').trim();
  return cleaned || MISSING;
}

export function monthGroupKey(date: string): string {
  return validDate(date) ? date.slice(0, 7) : MISSING;
}

export function formatMonthLabel(ym: string, compact = false): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym || MISSING;
  const [y, m] = ym.split('-');
  return compact ? `${y.slice(2)}.${m}월` : `${y}년 ${m}월`;
}

export function filterLogsByMonth(logs: PouringLog[], ym: string): PouringLog[] {
  if (!ym) return logs;
  return logs.filter(log => monthGroupKey(log.date) === ym);
}

function addBucket(
  map: Map<string, Bucket>,
  key: string,
  label: string,
  vol: number,
  trucks: number,
  extra: Pick<Bucket, 'subLabel' | 'isMissing' | 'isSubMissing'> = {},
): void {
  const cur = map.get(key);
  if (cur) {
    cur.count += 1;
    cur.volume = round3(cur.volume + vol);
    cur.trucks += trucks;
    return;
  }
  map.set(key, { key, label, count: 1, volume: round3(vol), trucks, ...extra });
}

function toRows(buckets: Bucket[], totalVolume: number): VolumeSummaryRow[] {
  return buckets.map(b => ({
    ...b,
    volume: round3(b.volume),
    ratio: totalVolume > 0 ? Math.round((b.volume / totalVolume) * 1000) / 10 : 0,
  }));
}

function compareByVolume(a: Bucket, b: Bucket): number {
  if (Boolean(a.isMissing) !== Boolean(b.isMissing)) return a.isMissing ? 1 : -1;
  if (b.volume !== a.volume) return b.volume - a.volume;
  if (b.count !== a.count) return b.count - a.count;
  return a.label.localeCompare(b.label, 'ko');
}

function sortPairBuckets(buckets: Bucket[], companyTotals: Map<string, Bucket>): VolumeSummaryRow[] {
  const totalVolume = Array.from(companyTotals.values()).reduce((sum, b) => sum + b.volume, 0);
  const sorted = [...buckets].sort((a, b) => {
    const compA = companyTotals.get(a.label);
    const compB = companyTotals.get(b.label);
    const missA = Boolean(a.isMissing);
    const missB = Boolean(b.isMissing);
    if (missA !== missB) return missA ? 1 : -1;
    const totalDiff = (compB?.volume ?? 0) - (compA?.volume ?? 0);
    if (totalDiff !== 0) return totalDiff;
    const nameDiff = a.label.localeCompare(b.label, 'ko');
    if (nameDiff !== 0) return nameDiff;
    if (Boolean(a.isSubMissing) !== Boolean(b.isSubMissing)) return a.isSubMissing ? 1 : -1;
    if (b.volume !== a.volume) return b.volume - a.volume;
    return (a.subLabel ?? '').localeCompare(b.subLabel ?? '', 'ko');
  });
  let prevVendor = '';
  return toRows(sorted, totalVolume).map((row, idx) => {
    const isVendorStart = idx > 0 && row.label !== prevVendor;
    prevVendor = row.label;
    return { ...row, isVendorStart };
  });
}

export function summarizeLogVolumes(logs: PouringLog[]): VolumeSummary {
  const months = new Map<string, Bucket>();
  const pairs = new Map<string, Bucket>();
  const companies = new Map<string, Bucket>();
  const strengths = new Map<string, Bucket>();
  const members = new Map<string, Bucket>();

  let totalVolume = 0;
  let totalTrucks = 0;

  for (const log of logs) {
    const vol = parseVolume(log.volume);
    const trucks = remiconTrucks(vol);
    totalVolume = round3(totalVolume + vol);
    totalTrucks += trucks;

    const ym = monthGroupKey(log.date);
    const company = companyGroupLabel(log.remicon_company);
    const strength = strengthGroupLabel(log.strength);
    const member = memberGroupLabel(log.member_type);

    addBucket(months, ym, ym, vol, trucks, { isMissing: ym === MISSING });
    addBucket(companies, company, company, vol, trucks, { isMissing: company === MISSING });
    addBucket(strengths, strength, strength, vol, trucks, { isMissing: strength === MISSING });
    addBucket(members, member, member, vol, trucks, { isMissing: member === MISSING });
    addBucket(pairs, `${company}\u0000${strength}`, company, vol, trucks, {
      subLabel: strength,
      isMissing: company === MISSING,
      isSubMissing: strength === MISSING,
    });
  }

  const byMonth = toRows(
    Array.from(months.values()).sort((a, b) => {
      if (Boolean(a.isMissing) !== Boolean(b.isMissing)) return a.isMissing ? 1 : -1;
      return b.key.localeCompare(a.key);
    }),
    totalVolume,
  );

  return {
    count: logs.length,
    volume: totalVolume,
    trucks: totalTrucks,
    byMonth,
    byPair: sortPairBuckets(Array.from(pairs.values()), companies),
    byCompany: toRows(Array.from(companies.values()).sort(compareByVolume), totalVolume),
    byStrength: toRows(Array.from(strengths.values()).sort(compareByVolume), totalVolume),
    byMember: toRows(Array.from(members.values()).sort(compareByVolume), totalVolume),
  };
}

const TAB_TITLES: Record<VolumeSummaryTab, string> = {
  month: '월별 타설물량 집계',
  pair: '레미콘사·강도별 물량 집계',
  company: '레미콘사별 물량 집계',
  strength: '타설강도별 물량 집계',
  member: '부위별 물량 집계',
};

export function summaryRowsForTab(summary: VolumeSummary, tab: VolumeSummaryTab): VolumeSummaryRow[] {
  if (tab === 'month') return summary.byMonth;
  if (tab === 'pair') return summary.byPair;
  if (tab === 'company') return summary.byCompany;
  if (tab === 'strength') return summary.byStrength;
  return summary.byMember;
}

export function formatVolumeSummaryText(
  siteName: string,
  periodLabel: string,
  tab: VolumeSummaryTab,
  summary: VolumeSummary,
): string {
  const rows = summaryRowsForTab(summary, tab);
  const header = `[${siteName}] ${TAB_TITLES[tab]}${periodLabel ? ` (${periodLabel})` : ''}`;
  const lines = rows.map(row => {
    const title = tab === 'month'
      ? formatMonthLabel(row.key)
      : tab === 'pair'
        ? `${row.label} · ${row.subLabel ?? MISSING}`
        : row.label;
    return `- ${title}: ${row.volume.toLocaleString('ko-KR')} m³ (${row.trucks.toLocaleString('ko-KR')}대, ${row.count}건, ${row.ratio.toFixed(1)}%)`;
  });
  const total = `합계: ${summary.volume.toLocaleString('ko-KR')} m³ (${summary.trucks.toLocaleString('ko-KR')}대, ${summary.count}건)`;
  return [header, ...lines, total].join('\n');
}
