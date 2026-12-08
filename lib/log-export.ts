import type { PouringLog } from './types';
import { normalizeStrength } from './strength';
import { normalizeProtection, normalizeWatering } from './watering';
import { shortDateDay } from './date-only';
import { excelDate } from './xlsx';
import type { XlsxColumn, XlsxOptions, XlsxSheet, XlsxValue } from './xlsx';
import { summarizeLogVolumes, type VolumeSummary } from './volume-summary';

// "26.09.22(화) ~ 26.10.29(목)" for the earliest and latest valid dates, or '' when there are none.
export function datePeriod(dates: string[]) {
  const valid = dates.filter(d => excelDate(d) !== null).sort();
  return valid.length ? `${shortDateDay(valid[0])} ~ ${shortDateDay(valid[valid.length - 1])}` : '';
}

// Columns of the 타설일지 Excel export, in the order of the paper 일지.
// Same alignment as the screen and print tables: numbers right, 기상·레미콘사·살수 and short codes centered, 동(구역)·보양·비고 left.
export const LOG_COLUMNS: XlsxColumn[] = [
  { header: '구분', kind: 'number', align: 'center' }, { header: '일자', kind: 'date' }, { header: '동(구역)' }, { header: '층', align: 'center' }, { header: '벽/슬라브', align: 'center' },
  { header: '최저온도(°C)', kind: 'number', align: 'right' }, { header: '최고온도(°C)', kind: 'number', align: 'right' }, { header: '기상', align: 'center' }, { header: '레미콘사', align: 'center' },
  { header: '타설강도', align: 'right' }, { header: '타설물량(m³)', kind: 'number', align: 'right' }, { header: '양생-살수', align: 'center' }, { header: '양생-보양' }, { header: '비고' },
];

export const MONTH_SUMMARY_COLUMNS: XlsxColumn[] = [
  { header: '년월', align: 'center' },
  { header: '건수', kind: 'number', align: 'right' },
  { header: '타설물량(m³)', kind: 'number', align: 'right' },
  { header: '레미콘 대수(6m³)', kind: 'number', align: 'right' },
  { header: '비중(%)', kind: 'number', align: 'right' },
];

export const PAIR_SUMMARY_COLUMNS: XlsxColumn[] = [
  { header: '레미콘사', align: 'center' },
  { header: '타설강도', align: 'right' },
  { header: '건수', kind: 'number', align: 'right' },
  { header: '타설물량(m³)', kind: 'number', align: 'right' },
  { header: '레미콘 대수(6m³)', kind: 'number', align: 'right' },
  { header: '비중(%)', kind: 'number', align: 'right' },
];

export const logRows = (logs: PouringLog[]): XlsxValue[][] => logs.map((log, index) => [
  index + 1, log.date, log.building, log.floor, log.member_type, log.min_temp, log.max_temp, log.weather, log.remicon_company,
  normalizeStrength(log.strength), log.volume, normalizeWatering(log.curing_watering) || '없음', normalizeProtection(log.curing_protection), log.remarks,
]);

export const monthSummaryRows = (summary: VolumeSummary): XlsxValue[][] => summary.byMonth.map(row => [
  row.key, row.count, row.volume, row.trucks, row.ratio,
]);

export const pairSummaryRows = (summary: VolumeSummary): XlsxValue[][] => summary.byPair.map(row => [
  row.label, row.subLabel ?? '미입력', row.count, row.volume, row.trucks, row.ratio,
]);

// Site name and period above the table, and the 타설물량 total below it.
export function logSheetOptions(siteName: string, logs: PouringLog[]): XlsxOptions {
  const range = datePeriod(logs.map(log => log.date));
  return { title: `${siteName} 콘크리트 타설·양생 일지`, subtitle: `${range ? `기간 ${range} · ` : ''}${logs.length}건`, total: { label: '합계', columns: [10] } };
}

function summarySubtitle(logs: PouringLog[], summary: VolumeSummary): string {
  const range = datePeriod(logs.map(log => log.date));
  return `${range ? `기간 ${range} · ` : ''}총 ${summary.count}건 · ${summary.volume.toLocaleString('ko-KR')} m³ · ${summary.trucks.toLocaleString('ko-KR')}대`;
}

export function logWorkbookSheets(siteName: string, logs: PouringLog[]): XlsxSheet[] {
  const summary = summarizeLogVolumes(logs);
  const subtitle = summarySubtitle(logs, summary);
  return [
    { name: '타설일지', columns: LOG_COLUMNS, rows: logRows(logs), options: logSheetOptions(siteName, logs) },
    {
      name: '월별물량',
      columns: MONTH_SUMMARY_COLUMNS,
      rows: monthSummaryRows(summary),
      options: { title: `${siteName} 월별 타설물량 집계`, subtitle, total: { label: '합계', columns: [1, 2, 3] } },
    },
    {
      name: '물량집계',
      columns: PAIR_SUMMARY_COLUMNS,
      rows: pairSummaryRows(summary),
      options: { title: `${siteName} 레미콘사·강도별 물량 집계`, subtitle, total: { label: '합계', columns: [2, 3, 4] } },
    },
  ];
}
