import { forecastBase, hourlyOutlook, KmaItem, kstDate, kstHour, latestForecastBase, maxWindOutlook, nowcastBase, nowcastTemp, nowcastWind, rainOutlook, readKmaBody, serviceKeyParam, todayCondition, todayRange, TodayWeather } from '@/lib/kma-weather';

// 오늘 날씨 for one 단기예보 grid. The 기상청 key stays on the server (KMA_SERVICE_KEY in Vercel).
// Each 기상청 request is kept 30 minutes in the Next.js data cache, so every viewer of a site shares one call per half hour.
const BASE = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0';
const CACHE_SECONDS = 1800;

async function kma(operation: string, key: string, params: Record<string, string | number>) {
  const query = new URLSearchParams(Object.entries({ pageNo: 1, dataType: 'JSON', ...params }).map(([k, v]) => [k, String(v)]));
  const response = await fetch(`${BASE}/${operation}?serviceKey=${serviceKeyParam(key)}&${query}`, { next: { revalidate: CACHE_SECONDS }, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`기상청 서버가 응답하지 않습니다 (${response.status}).`);
  return readKmaBody(await response.text());
}

const WEATHER_CDN_CACHE = 'public, max-age=60, s-maxage=900, stale-while-revalidate=1800';
const reply = (body: object, status = 200, cacheControl = 'no-store') => Response.json(body, { status, headers: { 'Cache-Control': cacheControl } });

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams, nx = Number(params.get('nx')), ny = Number(params.get('ny'));
  // The 단기예보 grid runs 1–149 east and 1–253 north.
  if (!Number.isInteger(nx) || !Number.isInteger(ny) || nx < 1 || nx > 149 || ny < 1 || ny > 253) return reply({ error: '기상 위치가 올바르지 않습니다.' }, 400);
  const key = process.env.KMA_SERVICE_KEY?.trim();
  if (!key) return reply({ error: '기상청 연결 키가 아직 설정되지 않았습니다.' }, 503);

  const now = Date.now(), grid = { nx, ny };
  // 최저·최고 come from the 02시 issue (the only one with today's TMN); 강수 comes from the newest issue.
  const base = forecastBase(now), latest = latestForecastBase(now);
  const issued = new Map<string, Promise<KmaItem[]>>();
  const issue = (b: { base_date: string; base_time: string }) => {
    const id = b.base_date + b.base_time;
    if (!issued.has(id)) issued.set(id, kma('getVilageFcst', key, { numOfRows: 1000, ...b, ...grid }));
    return issued.get(id)!;
  };
  try {
    const [nowcast, forecast, outlook] = await Promise.allSettled([
      (async () => {
        // The latest hour can still be empty right after it is served; the hour before is used then.
        for (const back of [0, 1]) {
          const base = nowcastBase(now, back);
          const items = await kma('getUltraSrtNcst', key, { numOfRows: 10, ...base, ...grid });
          const temp = nowcastTemp(items);
          if (temp !== null) {
            const wind = nowcastWind(items);
            return { temp, observedAt: `${base.base_time.slice(0, 2)}:00`, ...(wind !== null ? { wind } : {}) };
          }
        }
        return { temp: null, observedAt: '' };
      })(),
      // 1000 rows reach the end of tomorrow from any issue; until the 05시 issue is out both parts share one call.
      issue(base),
      issue(latest),
    ]);
    if (nowcast.status === 'rejected' && forecast.status === 'rejected' && outlook.status === 'rejected') throw nowcast.reason;
    const today = kstDate(now).replaceAll('-', ''), tomorrow = kstDate(now + 24 * 3600_000).replaceAll('-', '');
    const forecastItems = forecast.status === 'fulfilled' ? forecast.value : [];
    const outlookItems = outlook.status === 'fulfilled' ? outlook.value : [];
    const rest = outlook.status === 'fulfilled' ? rainOutlook(outlookItems, today, kstHour(now)) : { pop: null, rain: null };
    const next = outlook.status === 'fulfilled' ? rainOutlook(outlookItems, tomorrow) : { pop: null, rain: null };
    const maxWind = maxWindOutlook(outlookItems, today, kstHour(now), forecastItems);
    const hourlyToday = hourlyOutlook(outlookItems, today, forecastItems);
    const hourlyTomorrow = hourlyOutlook(outlookItems, tomorrow, forecastItems);
    const weather: TodayWeather = {
      date: kstDate(now),
      ...(nowcast.status === 'fulfilled' ? nowcast.value : { temp: null, observedAt: '' }),
      ...(forecast.status === 'fulfilled' ? todayRange(forecastItems, today) : { min: null, max: null }),
      pop: rest.pop, rain: rest.rain, popTomorrow: next.pop, rainTomorrow: next.rain,
      condition: todayCondition(outlookItems, today, forecastItems),
      ...(maxWind !== null ? { maxWind } : {}),
      ...(hourlyToday.length ? { hourlyToday } : {}),
      ...(hourlyTomorrow.length ? { hourlyTomorrow } : {}),
    };
    const allFulfilled = nowcast.status === 'fulfilled' && forecast.status === 'fulfilled' && outlook.status === 'fulfilled';
    return reply(weather, 200, allFulfilled ? WEATHER_CDN_CACHE : 'no-store');
  } catch (e) {
    return reply({ error: e instanceof Error && e.name !== 'TimeoutError' ? e.message : '기상청에서 값을 받아오지 못했습니다.' }, 502);
  }
}
