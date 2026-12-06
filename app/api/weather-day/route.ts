import { AsosDailyItem, dayOffsetFrom, DayWeather, nearestAsosStations, parseAsosDaily } from '@/lib/kma-asos';
import { forecastBase, KmaItem, kstDate, latestForecastBase, readKmaBody, serviceKeyParam, todayCondition, todayRange } from '@/lib/kma-weather';

const FORECAST_BASE = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst';
const ASOS_BASE = 'https://apis.data.go.kr/1360000/AsosDalyInfoService/getWthrDataList';
const FORECAST_CACHE_SECONDS = 1800;
const HISTORY_CACHE_SECONDS = 86400;
// 과거 확정 실측(ASOS)은 변하지 않으므로 서울 CDN에 24시간, 단기예보(오늘~모레)는 15분 캐시한다.
const PAST_WEATHER_CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';
const FORECAST_WEATHER_CACHE_CONTROL = 'public, max-age=60, s-maxage=900, stale-while-revalidate=1800';

const reply = (body: object, status = 200, cacheControl = 'no-store'): Response =>
  Response.json(body, { status, headers: { 'Cache-Control': cacheControl } });

async function fetchKma<T>(url: string, revalidate: number): Promise<T[]> {
  const response = await fetch(url, { next: { revalidate }, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`기상청 서버가 응답하지 않습니다 (${response.status}).`);
  return readKmaBody<T>(await response.text());
}

async function fetchPastWeather(key: string, nx: number, ny: number, date: string): Promise<DayWeather | null> {
  const ymd = date.replaceAll('-', '');
  const stations = nearestAsosStations(nx, ny, 2);
  for (const station of stations) {
    const query = new URLSearchParams({
      pageNo: '1', numOfRows: '5', dataType: 'JSON', dataCd: 'ASOS', dateCd: 'DAY',
      startDt: ymd, endDt: ymd, stnIds: String(station.id),
    });
    const items = await fetchKma<AsosDailyItem>(`${ASOS_BASE}?serviceKey=${serviceKeyParam(key)}&${query}`, HISTORY_CACHE_SECONDS);
    const parsed = parseAsosDaily(items, date, station.name);
    if (parsed) return parsed;
  }
  return null;
}

async function fetchForecastWeather(key: string, nx: number, ny: number, date: string, now: number): Promise<DayWeather | null> {
  const ymd = date.replaceAll('-', '');
  const base = forecastBase(now);
  const latest = latestForecastBase(now);
  const queryFor = (b: { base_date: string; base_time: string }): string => {
    const q = new URLSearchParams({
      pageNo: '1', numOfRows: '1000', dataType: 'JSON',
      base_date: b.base_date, base_time: b.base_time, nx: String(nx), ny: String(ny),
    });
    return `${FORECAST_BASE}?serviceKey=${serviceKeyParam(key)}&${q}`;
  };
  const sameIssue = base.base_date === latest.base_date && base.base_time === latest.base_time;
  const [baseItems, latestItems] = sameIssue
    ? [await fetchKma<KmaItem>(queryFor(base), FORECAST_CACHE_SECONDS), [] as KmaItem[]]
    : await Promise.all([
      fetchKma<KmaItem>(queryFor(base), FORECAST_CACHE_SECONDS),
      fetchKma<KmaItem>(queryFor(latest), FORECAST_CACHE_SECONDS),
    ]);
  const primary = latestItems.length ? latestItems : baseItems;
  const fallback = latestItems.length ? baseItems : [];
  const primaryRange = todayRange(primary, ymd);
  const fallbackRange = todayRange(fallback, ymd);
  const min = primaryRange.min ?? fallbackRange.min;
  const max = primaryRange.max ?? fallbackRange.max;
  const condition = todayCondition(primary, ymd, fallback);
  if (min === null && max === null && condition === null) return null;
  return { date, min, max, condition, source: 'forecast', station: '' };
}

// 선택한 날짜(과거 ASOS 실측 또는 오늘~모레 단기예보)의 최저·최고기온과 대표 기상을 반환한다.
export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const nx = Number(params.get('nx'));
  const ny = Number(params.get('ny'));
  const date = (params.get('date') ?? '').trim();
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 1 || nx > 149 || ny < 1 || ny > 253) {
    return reply({ error: '기상 위치가 올바르지 않습니다.' }, 400);
  }
  const now = Date.now();
  const today = kstDate(now);
  const diff = dayOffsetFrom(date, today);
  if (diff === null) return reply({ error: '날짜 형식이 올바르지 않습니다.' }, 400);
  if (diff > 2) return reply({ error: '미래 날짜는 모레까지만 예보를 불러올 수 있습니다.' }, 400);

  const key = process.env.KMA_SERVICE_KEY?.trim();
  if (!key) return reply({ error: '기상청 연결 키가 아직 설정되지 않았습니다.' }, 503);

  try {
    const result = diff < 0
      ? await fetchPastWeather(key, nx, ny, date)
      : await fetchForecastWeather(key, nx, ny, date, now);
    if (!result) {
      return reply({ error: diff === -1 ? '어제 기상청 일자료가 아직 올라오지 않았습니다. 잠시 뒤 다시 시도하거나 직접 입력해주세요.' : '해당 날짜의 기상청 자료가 없습니다.' }, 404);
    }
    return reply(result, 200, diff < 0 ? PAST_WEATHER_CACHE_CONTROL : FORECAST_WEATHER_CACHE_CONTROL);
  } catch (e) {
    return reply({ error: e instanceof Error && e.name !== 'TimeoutError' ? e.message : '기상청에서 값을 받아오지 못했습니다.' }, 502);
  }
}
