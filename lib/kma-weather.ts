// 기상청 단기예보 조회서비스 (data.go.kr 15084084) helpers for the 오늘 날씨 card, kept free of fetch so they can be tested.
// Times follow the 2026-10-19 활용가이드: 초단기실황 base_time is each hour (HH00) and is served from HH:10;
// 단기예보 is issued 02·05·08·11·14·17·20·23시 and served 10 minutes later. Today's 최저(TMN) is only in the 02시 issue
// and the previous day's 23시 issue, so the card always reads one of those two.

export type WeatherCondition = '맑음' | '흐림' | '비' | '눈';

export interface TodayWeather {
  date: string;              // YYYY-MM-DD (KST)
  temp: number | null;       // 현재 기온 (초단기실황 T1H)
  observedAt: string;        // HH:MM of that 실황
  min: number | null;        // 오늘 최저 (단기예보 TMN)
  max: number | null;        // 오늘 최고 (단기예보 TMX)
  // From the latest 단기예보 issue: the highest 강수확률 (POP, %) and the hours with 강수형태 (PTY) for the rest of today and for tomorrow.
  pop: number | null;
  rain: RainSpell | null;
  popTomorrow: number | null;
  rainTomorrow: RainSpell | null;
  // 타설 주간 시간대(08~17시) 대표 기상 (강수형태 PTY 우선, 없으면 하늘상태 SKY).
  condition: WeatherCondition | null;
  // 현재 풍속(초단기실황 WSD) 및 오늘 남은 시간 최대 풍속(단기예보 WSD), 단위 m/s.
  wind?: number | null;
  maxWind?: number | null;
  // 오늘·내일 06~22시 1시간 단위 예보 (기존 단기예보 응답에서 추출, 추가 호출 없음).
  hourlyToday?: HourlySlot[];
  hourlyTomorrow?: HourlySlot[];
}

export interface HourlySlot {
  hour: number;
  temp: number | null;
  pop: number | null;
  pcp: string;
  condition: WeatherCondition | null;
  wind?: number | null;
}

export type WindAlertLevel = 'normal' | 'warn' | 'danger';

export interface HourlySummaryBadge {
  tone: 'cold' | 'rain' | 'wind-warn' | 'wind-danger' | 'ok';
  text: string;
}
// e.g. { hours: '14~17시', kind: '비', amount: '약 6mm' }; amount is '' when the issue carries no 강수량 (PCP).
interface RainSpell { hours: string; kind: string; amount: string }

const HOUR = 3600_000;
// Clock parts in KST whatever the server's time zone is.
function kst(ms: number) {
  const d = new Date(ms + 9 * HOUR);
  const p = (n: number) => String(n).padStart(2, '0');
  return { ymd: `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`, hour: d.getUTCHours(), minute: d.getUTCMinutes(), p };
}
export const kstHour = (ms: number) => kst(ms).hour;
export const kstDate = (ms: number) => { const { ymd } = kst(ms); return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}`; };

// 실황 for the last full hour that is already served; 5 minutes of margin past the guide's HH:10.
export function nowcastBase(ms: number, hoursBack = 0) {
  const ready = kst(ms).minute < 15 ? 1 : 0, { ymd, hour, p } = kst(ms - (ready + hoursBack) * HOUR);
  return { base_date: ymd, base_time: `${p(hour)}00` };
}
// 02시 issue of today once it is served (02:15 with margin), otherwise yesterday's 23시 issue.
export function forecastBase(ms: number) {
  const now = kst(ms);
  if (now.hour > 2 || now.hour === 2 && now.minute >= 15) return { base_date: now.ymd, base_time: '0200' };
  return { base_date: kst(ms - 24 * HOUR).ymd, base_time: '2300' };
}

// The newest 단기예보 issue already served (HH:10 per the guide, 5 minutes of margin); before 02:15 it is yesterday's 23시 issue.
export function latestForecastBase(ms: number) {
  const now = kst(ms), served = [23, 20, 17, 14, 11, 8, 5, 2].find(h => now.hour > h || now.hour === h && now.minute >= 15);
  if (served === undefined) return { base_date: kst(ms - 24 * HOUR).ymd, base_time: '2300' };
  return { base_date: now.ymd, base_time: `${now.p(served)}00` };
}

export interface KmaItem { category: string; obsrValue?: string; fcstValue?: string; fcstDate?: string; fcstTime?: string; baseTime?: string }

// Error codes from the guide's 에러 코드 정리: 20·21·30·31 are key problems, 22 is the daily quota, 03 is NODATA.
function kmaError(code: string, message: string) {
  if (/^(20|21|30|31)$/.test(code) || /SERVICE_KEY|SERVICE_ACCESS_DENIED/.test(message)) return new Error('기상청 키가 아직 등록되지 않았거나 올바르지 않습니다.');
  if (code === '22' || /LIMITED_NUMBER_OF_SERVICE_REQUESTS/.test(message)) return new Error('기상청 하루 호출 한도를 넘었습니다.');
  return new Error(`기상청 응답 오류${message ? ` (${message})` : ''}.`);
}
// The service answers JSON when asked, but key and quota errors can still come back as XML.
// Shared by the 단기예보 and 기상특보 services, which use the same envelope; T is the item shape of the operation.
export function readKmaBody<T = KmaItem>(text: string): T[] {
  let body: { response?: { header?: { resultCode?: string; resultMsg?: string }; body?: { items?: { item?: T[] } } } };
  try { body = JSON.parse(text); }
  catch {
    const tag = (name: string) => new RegExp(`<${name}>([^<]*)<`).exec(text)?.[1] ?? '';
    throw kmaError(tag('returnReasonCode') || tag('resultCode'), tag('returnAuthMsg') || tag('resultMsg'));
  }
  const header = body.response?.header;
  if (header?.resultCode === '03') return []; // NODATA: the issue is not served yet
  if (header?.resultCode !== '00') throw kmaError(header?.resultCode ?? '', header?.resultMsg ?? '');
  return body.response?.body?.items?.item ?? [];
}

const num = (v?: string): number | null => v == null || v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v);
// 기상청 풍속(WSD, m/s)은 음수(-999 등 결측치)를 제외하고 소수 첫째 자리까지 정규화한다.
const windNum = (v?: string): number | null => {
  const n = num(v);
  return n === null || n < 0 ? null : Math.round(n * 10) / 10;
};
export const nowcastTemp = (items: KmaItem[]): number | null => num(items.find(i => i.category === 'T1H')?.obsrValue);
export const nowcastWind = (items: KmaItem[]): number | null => windNum(items.find(i => i.category === 'WSD')?.obsrValue);
// 산업안전보건기준에 관한 규칙(제37조·제383조) 참고 구간: 10m/s 이상 주의, 15m/s 이상 경고.
export function windAlertLevel(speed: number | null | undefined): WindAlertLevel {
  if (speed == null) return 'normal';
  if (speed >= 15) return 'danger';
  if (speed >= 10) return 'warn';
  return 'normal';
}
export function formatWind(speed: number): string {
  const rounded = Math.round(speed * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
// TMN/TMX of the given day (YYYYMMDD) from a 단기예보 issue.
export function todayRange(items: KmaItem[], ymd: string) {
  const value = (category: string) => num(items.find(i => i.category === category && i.fcstDate === ymd)?.fcstValue);
  return { min: value('TMN'), max: value('TMX') };
}

// PTY 1 비 · 2 비/눈 · 3 눈 · 4 소나기 (0 is none).
function spellKind(codes: Set<string>) {
  const snow = codes.has('3'), rain = codes.has('1') || codes.has('4');
  return codes.has('2') || snow && rain ? '비·눈' : snow ? '눈' : '비';
}
// Wet hours as runs: [14,15,16,17] → 14~17시; more than two runs end with 외.
function spellHours(hours: number[]) {
  const runs: [number, number][] = [];
  for (const h of hours) { const last = runs[runs.length - 1]; if (last && h === last[1] + 1) last[1] = h; else runs.push([h, h]); }
  const p = (n: number) => String(n).padStart(2, '0');
  const text = runs.slice(0, 2).map(([a, b]) => a === b ? `${p(a)}시` : `${p(a)}~${p(b)}시`).join(', ');
  return runs.length > 2 ? `${text} 외` : text;
}
// Hourly 강수량 strings as sent: 강수없음 · 0 · "1mm 미만" · "2.0mm"; the guide's range forms "30.0~50.0mm" and
// "50.0mm 이상" count their lower bound and mark the total as "이상".
export function rainAmount(values: string[]) {
  let total = 0, trace = false, atLeast = false, known = false;
  for (const raw of values) {
    const v = raw.trim();
    if (v === '강수없음' || v === '0') { known = true; continue; }
    let m: RegExpExecArray | null;
    if ((m = /^(\d+(?:\.\d+)?)\s*mm\s*미만$/.exec(v))) { known = true; trace = true; }
    else if ((m = /^(\d+(?:\.\d+)?)\s*~\s*\d+(?:\.\d+)?\s*mm$/.exec(v)) || (m = /^(\d+(?:\.\d+)?)\s*mm\s*이상$/.exec(v))) { known = true; atLeast = true; total += Number(m[1]); }
    else if ((m = /^(\d+(?:\.\d+)?)\s*(?:mm)?$/.exec(v))) { known = true; total += Number(m[1]); }
  }
  if (!known || total === 0 && !trace) return '';
  if (total === 0) return '1mm 미만';
  return `약 ${Math.round(total)}mm${atLeast ? ' 이상' : ''}`;
}

// Highest 강수확률 and the hours with 강수 for one day (YYYYMMDD), counting only hours from fromHour on.
export function rainOutlook(items: KmaItem[], ymd: string, fromHour = 0): { pop: number | null; rain: RainSpell | null } {
  const hourly = (category: string) => items.filter(i => i.category === category && i.fcstDate === ymd && Number((i.fcstTime ?? '').slice(0, 2)) >= fromHour);
  const pops = hourly('POP').map(i => num(i.fcstValue)).filter((n): n is number => n !== null);
  const wet = hourly('PTY').filter(i => i.fcstValue && i.fcstValue.trim() !== '0');
  const hours = Array.from(new Set(wet.map(i => Number(i.fcstTime!.slice(0, 2))))).sort((a, b) => a - b);
  return {
    pop: pops.length ? Math.max(...pops) : null,
    rain: hours.length ? { hours: spellHours(hours), kind: spellKind(new Set(wet.map(i => i.fcstValue!.trim()))), amount: rainAmount(hourly('PCP').map(i => i.fcstValue ?? '')) } : null,
  };
}

// 지정 날짜의 fromHour 이후 시간별 풍속(WSD) 중 최대값을 추출한다. 최신 발표본을 우선하고 보조본으로 빈 시각을 채운다.
export function maxWindOutlook(items: KmaItem[], ymd: string, fromHour = 0, fallbackItems: KmaItem[] = []): number | null {
  const byHour = new Map<number, number>();
  const put = (list: KmaItem[]): void => {
    for (const item of list) {
      if (item.category !== 'WSD' || item.fcstDate !== ymd || !item.fcstTime) continue;
      const hour = Number(item.fcstTime.slice(0, 2));
      const speed = windNum(item.fcstValue);
      if (!Number.isInteger(hour) || hour < fromHour || speed === null) continue;
      byHour.set(hour, speed);
    }
  };
  put(fallbackItems);
  put(items);
  return byHour.size ? Math.max(...Array.from(byHour.values())) : null;
}

// 타설 주간 시간대(08~17시)의 PTY·SKY로 오늘 대표 기상을 판정한다.
// 최신 발표본(items)을 우선 쓰고, 이미 지난 주간 시각은 02시 발표본(fallbackItems)으로 보완한다.
export function todayCondition(items: KmaItem[], ymd: string, fallbackItems: KmaItem[] = []): WeatherCondition | null {
  const byKey = new Map<string, { category: string; hour: number; value: string }>();
  const put = (list: KmaItem[]): void => {
    for (const item of list) {
      if ((item.category !== 'PTY' && item.category !== 'SKY') || item.fcstDate !== ymd || !item.fcstTime || !item.fcstValue) continue;
      const hour = Number(item.fcstTime.slice(0, 2));
      if (!Number.isInteger(hour)) continue;
      byKey.set(`${item.category}:${hour}`, { category: item.category, hour, value: item.fcstValue.trim() });
    }
  };
  put(fallbackItems);
  put(items);
  const all = Array.from(byKey.values());
  const daytime = all.filter(entry => entry.hour >= 8 && entry.hour <= 17);
  const pool = daytime.length ? daytime : all;
  const ptyValues = pool.filter(entry => entry.category === 'PTY').map(entry => entry.value);
  if (ptyValues.includes('3')) return '눈';
  if (ptyValues.some(value => value === '1' || value === '2' || value === '4')) return '비';
  let clear = 0;
  let cloudy = 0;
  for (const entry of pool) {
    if (entry.category !== 'SKY') continue;
    if (entry.value === '1') clear++;
    else if (entry.value === '3' || entry.value === '4') cloudy++;
  }
  if (clear === 0 && cloudy === 0) return null;
  return cloudy > clear ? '흐림' : '맑음';
}

// 시간별 강수량(PCP) 원문을 타임라인 칸에 들어가는 짧은 표기로 정리한다.
export function compactPcp(raw?: string): string {
  const v = (raw ?? '').trim();
  if (!v || v === '강수없음' || v === '0') return '';
  if (/^1(?:\.0)?\s*mm\s*미만$/.test(v)) return '<1mm';
  const range = /^(\d+)(?:\.0)?\s*~\s*(\d+)(?:\.0)?\s*mm$/.exec(v);
  if (range) return `${range[1]}~${range[2]}mm`;
  const over = /^(\d+)(?:\.0)?\s*mm\s*이상$/.exec(v);
  if (over) return `${over[1]}mm+`;
  const exact = /^(\d+(?:\.\d+)?)\s*mm$/.exec(v);
  if (exact) return `${Number(exact[1])}mm`;
  return v;
}

function slotCondition(pty?: string, sky?: string): WeatherCondition | null {
  const p = (pty ?? '').trim();
  if (p === '3') return '눈';
  if (p === '1' || p === '2' || p === '4') return '비';
  const s = (sky ?? '').trim();
  if (s === '1') return '맑음';
  if (s === '3' || s === '4') return '흐림';
  return null;
}

// 단기예보 발표본(최신본 + 02시/23시 보조본)에서 지정 날짜의 startHour~endHour(기본 06~22시) 시간별 슬롯을 추출한다.
export function hourlyOutlook(
  items: KmaItem[],
  ymd: string,
  fallbackItems: KmaItem[] = [],
  startHour = 6,
  endHour = 22,
): HourlySlot[] {
  const byHour = new Map<number, { tmp?: string; pop?: string; pty?: string; pcp?: string; sky?: string; wsd?: string }>();
  const put = (list: KmaItem[]): void => {
    for (const item of list) {
      if (item.fcstDate !== ymd || !item.fcstTime || item.fcstValue == null) continue;
      const hour = Number(item.fcstTime.slice(0, 2));
      if (!Number.isInteger(hour) || hour < startHour || hour > endHour) continue;
      if (item.category !== 'TMP' && item.category !== 'POP' && item.category !== 'PTY' && item.category !== 'PCP' && item.category !== 'SKY' && item.category !== 'WSD') continue;
      const entry = byHour.get(hour) ?? {};
      entry[item.category.toLowerCase() as 'tmp' | 'pop' | 'pty' | 'pcp' | 'sky' | 'wsd'] = item.fcstValue.trim();
      byHour.set(hour, entry);
    }
  };
  put(fallbackItems);
  put(items);
  return Array.from(byHour.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([hour, e]) => {
      const wind = windNum(e.wsd);
      return {
        hour,
        temp: num(e.tmp),
        pop: num(e.pop),
        pcp: compactPcp(e.pcp),
        condition: slotCondition(e.pty, e.sky),
        ...(wind !== null ? { wind } : {}),
      };
    });
}

const hh = (hour: number): string => `${String(hour).padStart(2, '0')}시`;

function windSummaryBadge(slots: ReadonlyArray<HourlySlot>): HourlySummaryBadge | null {
  const windy = slots.filter(s => s.wind != null && s.wind >= 10);
  if (!windy.length) return null;
  const peak = Math.max(...windy.map(s => s.wind!));
  const danger = windy.filter(s => s.wind! >= 15);
  if (danger.length) {
    return { tone: 'wind-danger', text: `강풍 경고 ${spellHours(danger.map(s => s.hour))} 15m/s+ (최대 ${formatWind(peak)}m/s)` };
  }
  return { tone: 'wind-warn', text: `강풍 주의 ${spellHours(windy.map(s => s.hour))} (최대 ${formatWind(peak)}m/s)` };
}

// 06~22시 슬롯에서 현장 타설 판단용 핵심 요약(영하 전환 시각, 강수 구간, 강풍 구간)을 계산한다.
export function summarizeHourlySlots(slots: ReadonlyArray<HourlySlot>): HourlySummaryBadge[] {
  if (!slots.length) return [];
  const badges: HourlySummaryBadge[] = [];
  const freeze = slots.filter(s => s.temp !== null && s.temp <= 0);
  if (freeze.length) {
    const morningFreeze = freeze.filter(s => s.hour <= 12);
    const lastMorning = morningFreeze[morningFreeze.length - 1];
    const thaw = lastMorning ? slots.find(s => s.hour > lastMorning.hour && s.temp !== null && s.temp > 0) : undefined;
    if (thaw && lastMorning) {
      const range = freeze[0].hour === lastMorning.hour ? hh(freeze[0].hour) : `${String(freeze[0].hour).padStart(2, '0')}~${hh(lastMorning.hour)}`;
      badges.push({ tone: 'cold', text: `영하 ${range} (${hh(thaw.hour)} 영상 전환)` });
    } else {
      const first = freeze[0].hour, last = freeze[freeze.length - 1].hour;
      badges.push({ tone: 'cold', text: first === last ? `영하 ${hh(first)}` : `영하 ${String(first).padStart(2, '0')}~${hh(last)}` });
    }
  }
  const wet = slots.filter(s => s.condition === '비' || s.condition === '눈' || (s.pop !== null && s.pop >= 60));
  if (wet.length) {
    const firstWet = wet[0].hour;
    const lastWet = wet[wet.length - 1].hour;
    const range = firstWet === lastWet ? hh(firstWet) : `${String(firstWet).padStart(2, '0')}~${hh(lastWet)}`;
    const dryMorning = firstWet >= 11 ? ` · 오전 06~${hh(firstWet - 1)} 강수 없음` : '';
    badges.push({ tone: 'rain', text: `강수 ${range}${dryMorning}` });
  }
  const windBadge = windSummaryBadge(slots);
  if (windBadge) badges.push(windBadge);
  if (!badges.length) {
    badges.push({ tone: 'ok', text: '전 시간 영상 유지 · 강수 예보 없음' });
  }
  return badges;
}
// data.go.kr gives an already-encoded key and a decoded one; either may be pasted into the environment variable.
export const serviceKeyParam = (key: string) => /%[0-9A-Fa-f]{2}/.test(key) ? key : encodeURIComponent(key);
