import type { SiteWarnings } from './kma-warning';
import type { TodayWeather, WeatherCondition } from './kma-weather';
import type { DayWeather } from './kma-asos';

export type CuringGuideKind = 'cold' | 'hot' | 'rain';

export interface CuringSuggestion {
  label: string;
  field: 'watering' | 'protection';
  value: string;
}

export interface CuringGuide {
  kind: CuringGuideKind;
  badge: string;
  message: string;
  chips: CuringSuggestion[];
}

export interface CuringBand {
  id: 'freeze' | 'cold' | 'watch' | 'normal';
  range: string;
  line1: string;
  line2: string;
  status: string;
  dotClass: 'is-alert' | 'is-warn' | 'is-ok';
}

// 0°C 미만부터 10°C 이상까지 저온 -> 고온 순서로 정렬된 일평균 기온 보양 구간 (KCS 14 20 40 기준 4°C 이하 한중 포함)
export const CURING_BANDS: readonly CuringBand[] = [
  { id: 'freeze', range: '0°C 미만', line1: '동결 주의', line2: '밀폐·급열', status: '동결 주의', dotClass: 'is-alert' },
  { id: 'cold', range: '0~4°C', line1: '한중 보양', line2: '열풍기 가동', status: '한중 보양', dotClass: 'is-warn' },
  { id: 'watch', range: '4~10°C', line1: '초기 보온', line2: '시트·보양막', status: '한중 관찰', dotClass: 'is-warn' },
  { id: 'normal', range: '10°C 이상', line1: '일반 양생', line2: '살수·비닐', status: '일반 양생', dotClass: 'is-ok' },
];

// 최저·최고기온의 추정 일평균(소수 첫째 자리)을 계산하고, 둘 중 하나가 없으면 보조 기온을 사용한다.
export function estimateDailyMeanTemp(
  min: number | null | undefined,
  max: number | null | undefined,
  fallbackTemp?: number | null | undefined,
): number | null {
  if (min != null && Number.isFinite(min) && max != null && Number.isFinite(max)) {
    return Math.round(((min + max) / 2) * 10) / 10;
  }
  return fallbackTemp != null && Number.isFinite(fallbackTemp) ? fallbackTemp : null;
}

// 추정 일평균 기온으로 요약 카드 4단계 보양 구간을 판정한다 (일평균 <= 4°C는 한중 보양으로 KCS 기준과 통일).
export function evaluateCuringBand(
  min: number | null | undefined,
  max: number | null | undefined,
  temp?: number | null | undefined,
): { band: CuringBand | null; mean: number | null } {
  const mean = estimateDailyMeanTemp(min, max, temp);
  if (mean === null) return { band: null, mean: null };
  if (mean < 0) return { band: CURING_BANDS[0], mean };
  if (mean <= 4) return { band: CURING_BANDS[1], mean };
  if (mean < 10) return { band: CURING_BANDS[2], mean };
  return { band: CURING_BANDS[3], mean };
}

export interface CuringGuideInput {
  date: string;
  minTemp: number | null;
  maxTemp: number | null;
  weather: string;
  todayWeather: TodayWeather | null;
  warnings: SiteWarnings | null;
  dayWeather?: DayWeather | null;
}

const COLD_CHIPS: CuringSuggestion[] = [
  { label: '보온양생 (열풍기)', field: 'protection', value: '보온양생 (열풍기)' },
  { label: '천막 보양', field: 'protection', value: '천막 보양' },
  { label: '비닐 보양', field: 'protection', value: '비닐 보양' },
];

const HOT_CHIPS: CuringSuggestion[] = [
  { label: '1일 3회 살수', field: 'watering', value: '1일 3회 살수' },
  { label: '비닐 보양', field: 'protection', value: '비닐 보양' },
  { label: '양생포', field: 'protection', value: '양생포' },
];

const RAIN_CHIPS: CuringSuggestion[] = [
  { label: '비닐 보양', field: 'protection', value: '비닐 보양' },
  { label: '천막 보양', field: 'protection', value: '천막 보양' },
];

function formatTemp(value: number): string {
  return Number.isInteger(value) ? `${value}°C` : `${value.toFixed(1)}°C`;
}

// 오늘 날씨 자동 채우기 가능 여부와 버튼 표시 문구를 계산한다.
export function canFillTodayWeather(date: string, weather: TodayWeather | null): boolean {
  if (!weather || date !== weather.date) return false;
  return weather.min !== null || weather.max !== null || weather.condition !== null;
}

export function weatherSummaryText(weather: { min: number | null; max: number | null; condition: WeatherCondition | null }): string {
  const parts: string[] = [];
  if (weather.min !== null || weather.max !== null) {
    parts.push(`${weather.min !== null ? `${weather.min}°` : '-'} / ${weather.max !== null ? `${weather.max}°` : '-'}`);
  }
  if (weather.condition) parts.push(weather.condition);
  return parts.join(' · ');
}

export function todayWeatherSummary(weather: TodayWeather): string {
  return weatherSummaryText(weather);
}

const EMPTY_PROTECTION_LABELS = new Set(['없음', '보양없음', '보양 없음']);

// 보양 문구에 추천 칩 항목을 중복 없이 이어 붙인다.
export function appendProtectionText(current: string, addition: string): string {
  const trimmedAddition = addition.trim();
  if (!trimmedAddition) return current;
  const items = current.split(',').map(part => part.trim()).filter(part => part && !EMPTY_PROTECTION_LABELS.has(part));
  if (items.some(item => item === trimmedAddition)) return items.join(', ');
  return [...items, trimmedAddition].join(', ');
}

// 추천 보양 칩을 다시 누르면 해당 항목만 제거하고, 없으면 이어 붙인다.
export function toggleProtectionText(current: string, target: string): string {
  const trimmed = target.trim();
  if (!trimmed) return current;
  const items = current.split(',').map(part => part.trim()).filter(part => part && !EMPTY_PROTECTION_LABELS.has(part));
  if (items.includes(trimmed)) return items.filter(item => item !== trimmed).join(', ');
  return [...items, trimmed].join(', ');
}

// 추천 살수 칩을 다시 누르면 선택을 해제(빈 값)하고, 다르면 해당 값으로 설정한다.
export function toggleWateringValue(current: string, target: string): string {
  return current.trim() === target.trim() ? '' : target;
}

export function hasProtectionItem(current: string, item: string): boolean {
  const target = item.trim();
  if (!target) return false;
  return current.split(',').map(part => part.trim()).includes(target);
}

// KCS 14 20 40(한중: 일평균 ≤ 4°C 또는 일최저 ≤ 0°C)과 KCS 14 20 41(서중: 일평균 > 25°C 또는 일최고 > 30°C),
// 그리고 강수·기상특보 조건으로 양생 주의 안내를 판정한다.
export function evaluateCuringGuide(input: CuringGuideInput): CuringGuide | null {
  const isToday = Boolean(input.todayWeather && input.date === input.todayWeather.date);
  const matchedDay = !isToday && input.dayWeather && input.dayWeather.date === input.date ? input.dayWeather : null;
  const fallbackMin = isToday ? input.todayWeather?.min ?? null : matchedDay?.min ?? null;
  const fallbackMax = isToday ? input.todayWeather?.max ?? null : matchedDay?.max ?? null;
  const fallbackCond = isToday ? input.todayWeather?.condition ?? '' : matchedDay?.condition ?? '';

  const min = input.minTemp !== null && Number.isFinite(input.minTemp) ? input.minTemp : fallbackMin;
  const max = input.maxTemp !== null && Number.isFinite(input.maxTemp) ? input.maxTemp : fallbackMax;
  const avg = estimateDailyMeanTemp(min, max);
  const weather = input.weather.trim() || fallbackCond;

  if ((min !== null && min <= 0) || (avg !== null && avg <= 4)) {
    const details: string[] = [];
    if (min !== null) details.push(`최저 ${formatTemp(min)}`);
    if (avg !== null) details.push(`추정 평균 ${formatTemp(avg)}`);
    return { kind: 'cold', badge: '한중 주의', message: `${details.join(' · ')} — 초기동해 방지 보온·열풍기 양생을 확인하세요.`, chips: COLD_CHIPS };
  }

  if ((max !== null && max > 30) || (avg !== null && avg > 25)) {
    const details: string[] = [];
    if (max !== null) details.push(`최고 ${formatTemp(max)}`);
    if (avg !== null) details.push(`추정 평균 ${formatTemp(avg)}`);
    return { kind: 'hot', badge: '서중 주의', message: `${details.join(' · ')} — 수분 급증발 방지를 위해 살수 강화·피복 양생을 확인하세요.`, chips: HOT_CHIPS };
  }

  const rainSpell = isToday ? input.todayWeather?.rain ?? null : null;
  const activeWarning = isToday ? input.warnings?.warnings[0] ?? null : null;
  if (weather === '비' || weather === '눈' || rainSpell || activeWarning) {
    const details: string[] = [];
    if (rainSpell) details.push(`오늘 ${rainSpell.hours} ${rainSpell.kind} 예보${rainSpell.amount ? ` (${rainSpell.amount})` : ''}`);
    else if (weather === '비' || weather === '눈') details.push(`기상 '${weather}'`);
    if (activeWarning) details.push(`${activeWarning.kind}${activeWarning.level}`);
    return { kind: 'rain', badge: '우천·특보 주의', message: `${details.join(' · ')} — 타설 표면 보호 및 우천 대비 보양을 확인하세요.`, chips: RAIN_CHIPS };
  }

  return null;
}
