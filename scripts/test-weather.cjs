// 현장 주소 → 기상 위치 matching, 기상청 base times and replies, and the /api/weather route with a mocked fetch.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.join(__dirname, '..');
function load(file, extras = {}, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require(id) { if (id in extras) return extras[id]; throw new Error(`Unexpected dependency ${id}`); }, Error, ...globals });
  return module.exports;
}
const area = load('lib/kma-area.ts'), weather = load('lib/kma-weather.ts'), asos = load('lib/kma-asos.ts'), curing = load('lib/curing-guide.ts'), data = (() => {
  const strip = { './pouring-progress': { validDate: v => /^\d{4}-\d{2}-\d{2}$/.test(v) }, './remicon': { remiconTrucks: () => 0 }, './daily-report': { validateReportOptions() {} }, './date-only': load('lib/date-only.ts') };
  return load('lib/log-data.ts', strip);
})();
const rows = JSON.parse(fs.readFileSync(path.join(root, 'lib/kma-regions.json'), 'utf8')).rows;
let count = 0;
// Values from the vm context have their own Object prototype, so compare them as JSON.
const same = (a, b) => assert.equal(JSON.stringify(a), JSON.stringify(b));
async function check(name, run) { await run(); count++; console.log(`PASS ${name}`); }
const KST = (iso) => Date.parse(`${iso}+09:00`);

(async () => {
  await check('the region table is the official grid list with 시·도, 시·군·구 and 읍·면·동 rows', () => {
    assert(rows.length > 3800);
    for (const r of rows) assert(r.length === 6 && /^\d{10}$/.test(r[0]) && Number.isInteger(r[4]) && Number.isInteger(r[5]));
    assert(rows.some(r => r[1] === '서울특별시' && r[2] === '서초구' && r[3] === '반포1동'));
  });

  await check('a 지번 address with a 법정동 finds the 행정동 grid it shares', () => {
    const m = area.matchAddress('서울특별시 서초구 반포동 1-1', rows);
    assert.equal(m.status, 'ok'); assert.equal(m.area.label, '서울특별시 서초구 반포동'); same([m.area.nx, m.area.ny], [60, 125]);
    assert.equal(area.shortAreaLabel(m.area), '서초구 반포동');
  });

  await check('a road address uses the 동 written in parentheses, and short 시·도 names work', () => {
    const m = area.matchAddress('서울 서초구 신반포로 270 (반포동, 반포자이)', rows);
    assert.equal(m.status, 'ok'); same([m.area.nx, m.area.ny], [60, 125]);
  });

  await check('a road address without a 동 falls back to the 시·군·구 grid and offers its 동 list', () => {
    const m = area.matchAddress('대구광역시 수성구 달구벌대로 2450', rows);
    assert.equal(m.status, 'sgg'); assert.equal(m.area.label, '대구광역시 수성구'); same([m.area.nx, m.area.ny], [89, 90]);
    assert(m.choices.length > 10 && m.choices.every(r => r[2] === '수성구' && r[3]));
  });

  await check('a 법정동 split into 행정동 with different grids asks for one of them', () => {
    const m = area.matchAddress('대구 수성구 범어동 123', rows);
    assert.equal(m.status, 'pick'); assert.equal(m.place, '범어동');
    same(m.choices.map(r => r[3]), ['범어1동', '범어2동', '범어3동', '범어4동']);
  });

  await check('a city split into 구 without a 구 or 동 asks for a place across its 구', () => {
    const m = area.matchAddress('경기도 화성시 동탄대로 100', rows);
    assert.equal(m.status, 'pick');
    assert(new Set(m.choices.map(r => r[2])).size >= 2 && m.choices.every(r => r[2].startsWith('화성시') && r[3]));
  });

  await check('"수원시 장안구" is read as the table\'s one name and 101동 is not taken for a 동', () => {
    const m = area.matchAddress('경기도 수원시 장안구 정자로 1 101동', rows);
    assert.equal(m.status, 'sgg'); assert.equal(m.area.label, '경기도 수원시장안구');
  });

  await check('광주광역시 and 전라남도 addresses resolve in the merged 전남광주통합특별시', () => {
    for (const address of ['광주광역시 북구 용봉로 77', '전라남도 순천시 중앙로 1']) {
      const m = area.matchAddress(address, rows);
      assert.notEqual(m.status, 'none'); assert(m.area.label.startsWith('전남광주통합특별시'));
    }
  });

  await check('세종 has no 시·군·구 word and still finds its 읍', () => {
    const m = area.matchAddress('세종특별자치시 조치원읍 OO리 1', rows);
    assert.equal(m.status, 'ok'); same([m.area.nx, m.area.ny], [66, 106]); assert.equal(m.area.label, '세종특별자치시 조치원읍');
  });

  await check('without a 시·도 a 구 name found in several cities is not guessed', () => {
    assert.equal(area.matchAddress('중구 세종대로 110', rows).status, 'none');
    assert.equal(area.matchAddress('아무 데나', rows).status, 'none');
    assert.equal(area.matchAddress('   ', rows).status, 'none');
    assert.equal(area.matchAddress('성남시 분당구 정자동', rows).status !== 'none', true);
  });

  await check('the saved place is the hand pick, else what the address finds, else none', () => {
    const picked = { code: 'x', label: '직접 고른 곳', nx: 1, ny: 2 };
    assert.equal(area.resolveArea('', picked, rows), null);
    assert.equal(area.resolveArea('대구 수성구 범어동', picked, rows), picked);
    assert.equal(area.resolveArea('대구 수성구 범어동', null, rows), null);
    same(area.resolveArea('대구 수성구 달구벌대로', null, rows), { code: '2726000000', label: '대구광역시 수성구', nx: 89, ny: 90 });
  });

  await check('sites accept a well-formed 기상 위치 and reject a broken one', () => {
    const site = { id: 's', name: '현장', address: '대구 수성구', weather_area: { code: '2726000000', label: '대구광역시 수성구', nx: 89, ny: 90 } };
    data.validateSites([site]); data.validateSites([{ ...site, weather_area: null }]); data.validateSites([{ id: 's', name: '현장' }]);
    for (const bad of [{ ...site.weather_area, nx: 0 }, { ...site.weather_area, ny: 1.5 }, { ...site.weather_area, label: ' ' }, 'x'])
      assert.throws(() => data.validateSites([{ ...site, weather_area: bad }]), /기상 위치/);
  });

  await check('실황 uses the last served hour with margin and crosses midnight', () => {
    same(weather.nowcastBase(KST('2026-11-05T14:12:00')), { base_date: '20261105', base_time: '1300' });
    same(weather.nowcastBase(KST('2026-11-05T14:15:00')), { base_date: '20261105', base_time: '1400' });
    same(weather.nowcastBase(KST('2026-11-05T14:20:00'), 1), { base_date: '20261105', base_time: '1300' });
    same(weather.nowcastBase(KST('2026-11-01T00:05:00')), { base_date: '20261031', base_time: '2300' });
  });

  await check('today\'s 최저·최고 come from the 02시 issue, or the previous 23시 issue before it is served', () => {
    same(weather.forecastBase(KST('2026-11-05T02:14:00')), { base_date: '20261104', base_time: '2300' });
    same(weather.forecastBase(KST('2026-11-05T02:15:00')), { base_date: '20261105', base_time: '0200' });
    same(weather.forecastBase(KST('2026-11-05T23:59:00')), { base_date: '20261105', base_time: '0200' });
    same(weather.forecastBase(KST('2026-11-01T00:30:00')), { base_date: '20261031', base_time: '2300' });
    assert.equal(weather.kstDate(Date.parse('2026-11-04T15:30:00Z')), '2026-11-05');
  });

  await check('replies: values are read, NODATA is empty, key and quota errors say what is wrong', () => {
    const json = (code, items) => JSON.stringify({ response: { header: { resultCode: code, resultMsg: 'MSG' }, body: { items: { item: items } } } });
    const items = [{ category: 'TMN', fcstDate: '20261104', fcstValue: '1.0' }, { category: 'TMN', fcstDate: '20261105', fcstValue: '3.0' }, { category: 'TMX', fcstDate: '20261105', fcstValue: '13.0' }, { category: 'TMX', fcstDate: '20261106', fcstValue: '15.0' }];
    same(weather.todayRange(weather.readKmaBody(json('00', items)), '20261105'), { min: 3, max: 13 });
    same(weather.todayRange([], '20261105'), { min: null, max: null });
    assert.equal(weather.nowcastTemp([{ category: 'REH', obsrValue: '50' }, { category: 'T1H', obsrValue: '-2.4' }]), -2.4);
    assert.equal(weather.nowcastTemp([{ category: 'T1H', obsrValue: '' }]), null);
    same(weather.readKmaBody(json('03', undefined)), []);
    assert.throws(() => weather.readKmaBody('<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>'), /키가 아직 등록되지 않았거나/);
    assert.throws(() => weather.readKmaBody(json('22')), /호출 한도/);
    assert.throws(() => weather.readKmaBody(json('10')), /응답 오류 \(MSG\)/);
  });

  await check('an already-encoded key is sent as is and a decoded one is encoded once', () => {
    assert.equal(weather.serviceKeyParam('abc%2Bdef%3D%3D'), 'abc%2Bdef%3D%3D');
    assert.equal(weather.serviceKeyParam('abc+def=='), 'abc%2Bdef%3D%3D');
  });

  // /api/weather with a fake 기상청: each test sets the clock, the key and what each request returns.
  const route = (key, reply, now) => {
    const calls = [];
    const RealDate = Date;
    class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
    const mod = load('app/api/weather/route.ts', { '@/lib/kma-weather': load('lib/kma-weather.ts', {}, { Date: FixedDate }) }, {
      Date: FixedDate, URL, URLSearchParams, Promise, process: { env: key ? { KMA_SERVICE_KEY: key } : {} },
      AbortSignal: { timeout: () => undefined },
      Response: { json: (body, init) => ({ body, status: init?.status ?? 200, headers: init?.headers }) },
      fetch: async (url, init) => { calls.push({ url: new URL(url), init }); const out = reply(new URL(url)); return { ok: out.status === undefined || out.status < 400, status: out.status ?? 200, text: async () => out.text }; },
    });
    return { calls, get: (query) => mod.GET({ url: `https://app.test/api/weather?${query}` }) };
  };
  const ok = items => ({ text: JSON.stringify({ response: { header: { resultCode: '00' }, body: { items: { item: items } } } }) });
  const now = KST('2026-11-05T14:40:00');

  await check('the route checks the grid and the key before calling 기상청', async () => {
    const r = route('', () => ok([]), now);
    assert.equal((await r.get('nx=60&ny=125')).status, 503);
    assert.equal((await route('k', () => ok([]), now).get('nx=0&ny=125')).status, 400);
    assert.equal((await route('k', () => ok([]), now).get('nx=60.5&ny=125')).status, 400);
    assert.equal((await route('k', () => ok([]), now).get('ny=125')).status, 400);
    assert.equal(r.calls.length, 0);
  });

  await check('the route combines 실황 and today\'s 최저·최고, caches each call 30 minutes and keeps the key off the reply', async () => {
    const r = route('raw+key==', url => url.pathname.endsWith('getUltraSrtNcst')
      ? ok([{ category: 'T1H', obsrValue: '12.3' }])
      : ok([{ category: 'TMN', fcstDate: '20261105', fcstValue: '3' }, { category: 'TMX', fcstDate: '20261105', fcstValue: '13' }]), now);
    const res = await r.get('nx=60&ny=125');
    assert.equal(res.status, 200);
    assert.equal(res.headers['Cache-Control'], 'public, max-age=60, s-maxage=900, stale-while-revalidate=1800');
    same(res.body, { date: '2026-11-05', temp: 12.3, observedAt: '14:00', min: 3, max: 13, pop: null, rain: null, popTomorrow: null, rainTomorrow: null, condition: null });
    const [nowcast, forecast] = [r.calls.find(c => c.url.pathname.endsWith('getUltraSrtNcst')), r.calls.find(c => c.url.pathname.endsWith('getVilageFcst'))];
    assert.equal(nowcast.url.searchParams.get('base_time'), '1400'); assert.equal(forecast.url.searchParams.get('base_time'), '0200');
    assert.equal(forecast.url.searchParams.get('base_date'), '20261105'); assert.equal(forecast.url.searchParams.get('nx'), '60');
    assert(nowcast.url.search.includes('serviceKey=raw%2Bkey%3D%3D'));
    assert(r.calls.every(c => c.init.next.revalidate === 1800));
    assert(!JSON.stringify(res.body).includes('key'));
  });

  await check('an hour not served yet falls back to the hour before, and one failing half still shows the other', async () => {
    let r = route('k', url => url.pathname.endsWith('getUltraSrtNcst')
      ? (url.searchParams.get('base_time') === '1400' ? { text: JSON.stringify({ response: { header: { resultCode: '03' } } }) } : ok([{ category: 'T1H', obsrValue: '11' }]))
      : { status: 500, text: '' }, now);
    let res = await r.get('nx=60&ny=125');
    assert.equal(res.status, 200);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    same(res.body, { date: '2026-11-05', temp: 11, observedAt: '13:00', min: null, max: null, pop: null, rain: null, popTomorrow: null, rainTomorrow: null, condition: null });
    r = route('k', () => ({ text: '<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>' }), now);
    res = await r.get('nx=60&ny=125');
    assert.equal(res.status, 502); assert.match(res.body.error, /키가 아직 등록되지 않았거나/);
  });

  await check('강수 comes from the newest issue: the rest of today from this hour, all of tomorrow, wet hours as runs', async () => {
    const f = (category, date, hour, value) => ({ category, fcstDate: date, fcstTime: String(hour).padStart(2, '0') + '00', fcstValue: String(value) });
    const latest = [f('POP', '20261105', 13, 90), f('POP', '20261105', 14, 30), f('POP', '20261105', 15, 60), f('POP', '20261105', 23, 10),
      f('PTY', '20261105', 13, 1), f('PTY', '20261105', 14, 0), ...[15, 16, 17].map(h => f('PTY', '20261105', h, 1)), f('PTY', '20261105', 20, 4),
      f('POP', '20261106', 6, 80), f('POP', '20261106', 12, 20), ...[6, 7, 8].map(h => f('PTY', '20261106', h, 3)), f('PTY', '20261106', 9, 1), f('PTY', '20261106', 12, 0),
      f('PCP', '20261105', 13, '9.0mm'), f('PCP', '20261105', 15, '2.0mm'), f('PCP', '20261105', 16, '3.0mm'), f('PCP', '20261105', 17, '1mm 미만'), f('PCP', '20261105', 20, '1.0mm'), f('PCP', '20261105', 21, '강수없음'),
      ...[6, 7, 8, 9].map(h => f('PCP', '20261106', h, '1mm 미만'))];
    const r = route('k', url => url.pathname.endsWith('getUltraSrtNcst') ? ok([{ category: 'T1H', obsrValue: '12' }])
      : url.searchParams.get('base_time') === '0200' ? ok([{ category: 'TMN', fcstDate: '20261105', fcstValue: '3' }, { category: 'TMX', fcstDate: '20261105', fcstValue: '13' }, f('POP', '20261105', 15, 99)])
      : url.searchParams.get('base_time') === '1400' ? ok(latest) : { status: 500, text: '' }, now);
    const res = await r.get('nx=60&ny=125');
    const { hourlyToday, hourlyTomorrow, ...summary } = res.body;
    same(summary, { date: '2026-11-05', temp: 12, observedAt: '14:00', min: 3, max: 13, pop: 60, rain: { hours: '15~17시, 20시', kind: '비', amount: '약 6mm' }, popTomorrow: 80, rainTomorrow: { hours: '06~09시', kind: '비·눈', amount: '1mm 미만' }, condition: '비' });
    assert(Array.isArray(hourlyToday) && hourlyToday.some(s => s.hour === 15 && s.pop === 60 && s.pcp === '2mm' && s.condition === '비'));
    assert(Array.isArray(hourlyTomorrow) && hourlyTomorrow.some(s => s.hour === 6 && s.pop === 80 && s.pcp === '<1mm' && s.condition === '눈'));
    const issues = r.calls.filter(c => c.url.pathname.endsWith('getVilageFcst'));
    same(issues.map(c => c.url.searchParams.get('base_time')), ['0200', '1400']);assert(issues.every(c => c.url.searchParams.get('numOfRows') === '1000'));
    // Before the 05시 issue the 02시 issue serves both parts with one call.
    const early = route('k', url => url.pathname.endsWith('getUltraSrtNcst') ? ok([]) : ok([]), KST('2026-11-05T04:00:00'));
    await early.get('nx=60&ny=125');assert.equal(early.calls.filter(c => c.url.pathname.endsWith('getVilageFcst')).length, 1);
  });
  await check('the newest issue is the last one served with margin, and before 02:15 it is yesterday\'s 23시', () => {
    const at = s => weather.latestForecastBase(KST(s));
    same(at('2026-11-05T14:40:00'), { base_date: '20261105', base_time: '1400' });same(at('2026-11-05T14:14:00'), { base_date: '20261105', base_time: '1100' });
    same(at('2026-11-05T23:20:00'), { base_date: '20261105', base_time: '2300' });same(at('2026-11-05T02:10:00'), { base_date: '20261104', base_time: '2300' });
    same(weather.rainOutlook([], '20261105', 0), { pop: null, rain: null });
    const snow = [3, 4, 5, 9, 12, 13].map(h => ({ category: 'PTY', fcstDate: '20261105', fcstTime: String(h).padStart(2, '0') + '00', fcstValue: '3' }));
    same(weather.rainOutlook(snow, '20261105'), { pop: null, rain: { hours: '03~05시, 09시 외', kind: '눈', amount: '' } });
  });
  await check('강수량 adds the hourly amounts, keeps "1mm 미만" for traces and marks range forms as 이상', () => {
    assert.equal(weather.rainAmount(['강수없음', '0']), '');assert.equal(weather.rainAmount([]), '');
    assert.equal(weather.rainAmount(['1mm 미만', '강수없음']), '1mm 미만');
    assert.equal(weather.rainAmount(['2.0mm', '1mm 미만', '4.0mm']), '약 6mm');assert.equal(weather.rainAmount(['1.0mm', '1.0mm', '0.6mm']), '약 3mm');
    assert.equal(weather.rainAmount(['30.0~50.0mm', '2.0mm']), '약 32mm 이상');assert.equal(weather.rainAmount(['50.0mm 이상']), '약 50mm 이상');
    assert.equal(weather.rainAmount(['알수없음']), '');
  });

  await check('todayCondition maps daytime PTY/SKY with evening fallback from 02시 issue', () => {
    const f = (category, hour, value, date = '20261202') => ({ category, fcstDate: date, fcstTime: String(hour).padStart(2, '0') + '00', fcstValue: String(value) });
    assert.equal(weather.todayCondition([], '20261202'), null);
    // 주간(08~17시) 눈 우선, 비 차선, 강수 없으면 SKY 다수결
    assert.equal(weather.todayCondition([f('SKY', 9, 1), f('PTY', 10, 1), f('PTY', 14, 3)], '20261202'), '눈');
    assert.equal(weather.todayCondition([f('SKY', 9, 1), f('PTY', 15, 4)], '20261202'), '비');
    assert.equal(weather.todayCondition([f('SKY', 9, 1), f('SKY', 12, 1), f('SKY', 15, 4), f('PTY', 22, 1)], '20261202'), '맑음');
    assert.equal(weather.todayCondition([f('SKY', 9, 3), f('SKY', 12, 4), f('SKY', 15, 1)], '20261202'), '흐림');
    // 저녁 발표본(18시~)에 주간 시각이 없어도 02시 발표본(fallback)으로 주간 대표 기상을 유지한다.
    assert.equal(weather.todayCondition([f('SKY', 18, 4), f('SKY', 20, 4)], '20261202', [f('SKY', 10, 1), f('PTY', 13, 1)]), '비');
  });

  await check('curing guide evaluates KCS cold/hot boundaries, rain/warnings, and protection chips', () => {
    const baseToday = { date: '2026-12-02', temp: 10, observedAt: '10:00', min: 7, max: 16, pop: 10, rain: null, popTomorrow: 10, rainTomorrow: null, condition: '맑음' };
    assert.equal(curing.canFillTodayWeather('2026-12-02', baseToday), true);
    assert.equal(curing.canFillTodayWeather('2026-12-01', baseToday), false);
    assert.equal(curing.canFillTodayWeather('2026-12-02', { ...baseToday, min: null, max: null, condition: null }), false);
    assert.equal(curing.todayWeatherSummary(baseToday), '7° / 16° · 맑음');

    // 한중 경계값 (최저 ≤ 0°C 또는 추정 평균 ≤ 4°C)
    assert.equal(curing.evaluateCuringGuide({ date: '2026-12-02', minTemp: 0, maxTemp: 12, weather: '맑음', todayWeather: baseToday, warnings: null })?.kind, 'cold');
    assert.equal(curing.evaluateCuringGuide({ date: '2026-12-02', minTemp: 1, maxTemp: 7, weather: '맑음', todayWeather: baseToday, warnings: null })?.kind, 'cold');
    assert.equal(curing.evaluateCuringGuide({ date: '2026-12-02', minTemp: 1, maxTemp: 8, weather: '맑음', todayWeather: baseToday, warnings: null }), null);
    // 상단 4단계 보양 구간도 일평균 4.0°C 이하를 한중 보양으로 KCS 기준과 동일하게 판정한다.
    assert.equal(curing.evaluateCuringBand(-1, 0, null).band?.id, 'freeze');
    assert.equal(curing.evaluateCuringBand(0, 0, null).band?.id, 'cold');
    assert.equal(curing.evaluateCuringBand(1, 7, null).band?.id, 'cold');
    assert.equal(curing.evaluateCuringBand(1, 8, null).band?.id, 'watch');
    assert.equal(curing.evaluateCuringBand(6, 14, null).band?.id, 'normal');
    assert.equal(curing.evaluateCuringBand(null, null, 4).band?.id, 'cold');

    // 서중 경계값 (최고 > 30°C 또는 추정 평균 > 25°C)
    assert.equal(curing.evaluateCuringGuide({ date: '2026-12-02', minTemp: 18, maxTemp: 30.1, weather: '맑음', todayWeather: baseToday, warnings: null })?.kind, 'hot');
    assert.equal(curing.evaluateCuringGuide({ date: '2026-12-02', minTemp: 21, maxTemp: 30, weather: '맑음', todayWeather: baseToday, warnings: null })?.kind, 'hot');
    assert.equal(curing.evaluateCuringGuide({ date: '2026-12-02', minTemp: 20, maxTemp: 30, weather: '맑음', todayWeather: baseToday, warnings: null }), null);

    // 우천·특보 및 과거 날짜 격리
    const rainyToday = { ...baseToday, rain: { hours: '14~17시', kind: '비', amount: '약 6mm' }, condition: '비' };
    const windyWarnings = { warnings: [{ kind: '강풍', level: '주의보', zones: ['부산'] }], previews: [], issuedAt: '10:00' };
    assert.equal(curing.evaluateCuringGuide({ date: '2026-12-02', minTemp: 11, maxTemp: 15, weather: '', todayWeather: rainyToday, warnings: windyWarnings })?.kind, 'rain');
    assert.equal(curing.evaluateCuringGuide({ date: '2026-12-01', minTemp: 11, maxTemp: 15, weather: '맑음', todayWeather: rainyToday, warnings: windyWarnings }), null);
    assert.equal(curing.evaluateCuringGuide({ date: '2026-12-01', minTemp: 11, maxTemp: 15, weather: '비', todayWeather: baseToday, warnings: null })?.kind, 'rain');
    // 선택한 과거 일자의 dayWeather에 맞춰 한중/평상시 안내가 자동으로 바뀐다.
    const coldPast = { date: '2026-11-10', min: -0.6, max: 12.7, condition: '맑음', source: 'asos', station: '수원' };
    const mildPast = { date: '2026-11-15', min: 8.8, max: 17.1, condition: '맑음', source: 'asos', station: '서울' };
    assert.equal(curing.evaluateCuringGuide({ date: '2026-11-10', minTemp: null, maxTemp: null, weather: '', todayWeather: baseToday, warnings: null, dayWeather: coldPast })?.kind, 'cold');
    assert.equal(curing.evaluateCuringGuide({ date: '2026-11-15', minTemp: null, maxTemp: null, weather: '', todayWeather: baseToday, warnings: null, dayWeather: mildPast }), null);

    // 보양 문구 이어 붙이기·토글 취소 및 중복 방지
    assert.equal(curing.appendProtectionText('', '비닐 보양'), '비닐 보양');
    assert.equal(curing.appendProtectionText('비닐 보양', '천막 보양'), '비닐 보양, 천막 보양');
    assert.equal(curing.appendProtectionText('비닐 보양, 천막 보양', '비닐 보양'), '비닐 보양, 천막 보양');
    assert.equal(curing.toggleProtectionText('', '비닐 보양'), '비닐 보양');
    assert.equal(curing.toggleProtectionText('비닐 보양', '천막 보양'), '비닐 보양, 천막 보양');
    assert.equal(curing.toggleProtectionText('비닐 보양, 천막 보양', '비닐 보양'), '천막 보양');
    assert.equal(curing.toggleProtectionText('천막 보양', '천막 보양'), '');
    assert.equal(curing.toggleWateringValue('', '1일 3회 살수'), '1일 3회 살수');
    assert.equal(curing.toggleWateringValue('1일 3회 살수', '1일 3회 살수'), '');
    assert.equal(curing.hasProtectionItem('비닐 보양, 천막 보양', '천막 보양'), true);
    assert.equal(curing.hasProtectionItem('비닐 보양, 천막 보양', '양생포'), false);
  });

  await check('ASOS station lookup, daily condition parsing, and /api/weather-day routing work for past and future dates', async () => {
    assert.equal(asos.nearestAsosStations(59, 125, 1)[0].id, 108);
    assert.equal(asos.nearestAsosStations(103, 93, 1)[0].id, 138);
    assert.equal(asos.nearestAsosStations(57, 132, 1)[0].id, 99);
    assert.equal(asos.dayOffsetFrom('2026-11-15', '2026-12-02'), -17);
    assert.equal(asos.dayOffsetFrom('2026-12-04', '2026-12-02'), 2);
    assert.equal(asos.dayOffsetFrom('2026-02-30', '2026-12-02'), null);
    assert.equal(asos.asosCondition({ ddMefs: '1.2', sumRn: '2.0', avgTca: '8.0' }), '눈');
    assert.equal(asos.asosCondition({ sumRn: '0.5', avgTca: '2.0' }), '비');
    assert.equal(asos.asosCondition({ sumRn: '', avgTca: '6.0' }), '흐림');
    assert.equal(asos.asosCondition({ sumRn: '', avgTca: '2.0' }), '맑음');
    same(asos.parseAsosDaily([{ stnNm: '서울', tm: '2026-11-15', minTa: '8.8', maxTa: '17.1', avgTca: '2.0' }], '2026-11-15'), {
      date: '2026-11-15', min: 8.8, max: 17.1, condition: '맑음', source: 'asos', station: '서울',
    });

    const dayNow = KST('2026-12-02T10:00:00');
    const calls = [];
    const RealDate = Date;
    class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [dayNow])); } static now() { return dayNow; } }
    const dayMod = load('app/api/weather-day/route.ts', {
      '@/lib/kma-asos': asos,
      '@/lib/kma-weather': load('lib/kma-weather.ts', {}, { Date: FixedDate }),
    }, {
      Date: FixedDate, URL, URLSearchParams, Promise, process: { env: { KMA_SERVICE_KEY: 'test-key' } },
      AbortSignal: { timeout: () => undefined },
      Response: { json: (body, init) => ({ body, status: init?.status ?? 200, headers: init?.headers }) },
      fetch: async (url, init) => {
        const parsed = new URL(url);
        calls.push({ url: parsed, init });
        if (parsed.pathname.includes('AsosDalyInfoService')) {
          if (parsed.searchParams.get('stnIds') === '108') {
            return { ok: true, status: 200, text: async () => ok([{ stnNm: '서울', tm: '2026-11-15', minTa: '8.8', maxTa: '17.1', avgTca: '2.0' }]).text };
          }
          return { ok: true, status: 200, text: async () => ok([]).text };
        }
        return {
          ok: true, status: 200,
          text: async () => ok([
            { category: 'TMN', fcstDate: '20261203', fcstValue: '-1' },
            { category: 'TMX', fcstDate: '20261203', fcstValue: '7' },
            { category: 'SKY', fcstDate: '20261203', fcstTime: '1200', fcstValue: '4' },
          ]).text,
        };
      },
    });
    const pastRes = await dayMod.GET({ url: 'https://app.test/api/weather-day?nx=59&ny=125&date=2026-11-15' });
    assert.equal(pastRes.status, 200);
    assert.match(pastRes.headers['Cache-Control'], /s-maxage=86400/);
    same(pastRes.body, { date: '2026-11-15', min: 8.8, max: 17.1, condition: '맑음', source: 'asos', station: '서울' });
    assert.equal(calls[0].init.next.revalidate, 86400);

    const tomorrowRes = await dayMod.GET({ url: 'https://app.test/api/weather-day?nx=59&ny=125&date=2026-12-03' });
    assert.equal(tomorrowRes.status, 200);
    assert.match(tomorrowRes.headers['Cache-Control'], /s-maxage=900/);
    same(tomorrowRes.body, { date: '2026-12-03', min: -1, max: 7, condition: '흐림', source: 'forecast', station: '' });

    const farRes = await dayMod.GET({ url: 'https://app.test/api/weather-day?nx=59&ny=125&date=2026-12-05' });
    assert.equal(farRes.status, 400);
    assert.equal(farRes.headers['Cache-Control'], 'no-store');
  });

  await check('hourlyOutlook merges 02시 fallback with latest issue (06~22시) and summarizeHourlySlots flags thaw and rain', () => {
    const f = (category, date, hour, value) => ({ category, fcstDate: date, fcstTime: String(hour).padStart(2, '0') + '00', fcstValue: String(value) });
    const fallback = [
      f('TMP', '20261204', 5, -3),
      f('TMP', '20261204', 6, -2), f('POP', '20261204', 6, 10), f('SKY', '20261204', 6, 1), f('PTY', '20261204', 6, 0),
      f('TMP', '20261204', 7, -1), f('POP', '20261204', 7, 10), f('SKY', '20261204', 7, 1), f('PTY', '20261204', 7, 0),
      f('TMP', '20261204', 8, 1),  f('POP', '20261204', 8, 20), f('SKY', '20261204', 8, 3), f('PTY', '20261204', 8, 0),
    ];
    const latest = [
      f('TMP', '20261204', 8, 2),
      f('TMP', '20261204', 13, 9), f('POP', '20261204', 13, 70), f('PTY', '20261204', 13, 1), f('PCP', '20261204', 13, '2.0mm'),
      f('TMP', '20261204', 14, 8), f('POP', '20261204', 14, 80), f('PTY', '20261204', 14, 1), f('PCP', '20261204', 14, '1mm 미만'),
      f('TMP', '20261204', 23, 0),
    ];
    const slots = weather.hourlyOutlook(latest, '20261204', fallback);
    same(slots.map(s => s.hour), [6, 7, 8, 13, 14]);
    assert.equal(slots[2].temp, 2); // latest overrides 02시 fallback for 08시
    assert.equal(slots[3].pcp, '2mm');
    assert.equal(slots[4].pcp, '<1mm');
    const summary = weather.summarizeHourlySlots(slots);
    same(summary, [
      { tone: 'cold', text: '영하 06~07시 (08시 영상 전환)' },
      { tone: 'rain', text: '강수 13~14시 · 오전 06~12시 강수 없음' },
    ]);
    same(weather.summarizeHourlySlots([{ hour: 9, temp: 10, pop: 10, pcp: '', condition: '맑음' }]), [
      { tone: 'ok', text: '전 시간 영상 유지 · 강수 예보 없음' },
    ]);
  });

  await check('wind speed (WSD) is extracted from existing KMA replies without extra API calls and flags 10/15 m/s thresholds', async () => {
    const f = (category, date, hour, value) => ({ category, fcstDate: date, fcstTime: String(hour).padStart(2, '0') + '00', fcstValue: String(value) });
    assert.equal(weather.nowcastWind([{ category: 'T1H', obsrValue: '10' }, { category: 'WSD', obsrValue: '3.24' }]), 3.2);
    assert.equal(weather.nowcastWind([{ category: 'WSD', obsrValue: '0' }]), 0);
    assert.equal(weather.nowcastWind([{ category: 'WSD', obsrValue: '-999' }]), null);
    assert.equal(weather.windAlertLevel(9.9), 'normal');
    assert.equal(weather.windAlertLevel(10), 'warn');
    assert.equal(weather.windAlertLevel(14.9), 'warn');
    assert.equal(weather.windAlertLevel(15), 'danger');
    assert.equal(weather.formatWind(7), '7');
    assert.equal(weather.formatWind(3.24), '3.2');

    const fallback = [
      f('TMP', '20261105', 14, 8), f('WSD', '20261105', 14, 10.2),
      f('TMP', '20261105', 15, 7), f('WSD', '20261105', 15, 16.5),
      f('TMP', '20261105', 16, 6), f('WSD', '20261105', 16, -999),
    ];
    const latest = [
      f('TMP', '20261105', 13, 9), f('WSD', '20261105', 13, 20), // past hour ignored by fromHour=14
      f('TMP', '20261105', 14, 8), f('WSD', '20261105', 14, 11.4),
      f('TMP', '20261105', 16, 6), f('WSD', '20261105', 16, 12),
    ];
    assert.equal(weather.maxWindOutlook(latest, '20261105', 14, fallback), 16.5);
    const slots = weather.hourlyOutlook(latest, '20261105', fallback);
    assert.equal(slots.find(s => s.hour === 14)?.wind, 11.4);
    assert.equal(slots.find(s => s.hour === 15)?.wind, 16.5);
    assert.equal(slots.find(s => s.hour === 16)?.wind, 12);

    same(weather.summarizeHourlySlots([
      { hour: 10, temp: 8, pop: 10, pcp: '', condition: '맑음', wind: 10 },
      { hour: 11, temp: 9, pop: 10, pcp: '', condition: '맑음', wind: 12.6 },
    ]), [{ tone: 'wind-warn', text: '강풍 주의 10~11시 (최대 12.6m/s)' }]);
    same(weather.summarizeHourlySlots([
      { hour: 10, temp: 8, pop: 10, pcp: '', condition: '맑음', wind: 11 },
      { hour: 11, temp: 9, pop: 10, pcp: '', condition: '맑음', wind: 15 },
      { hour: 12, temp: 9, pop: 10, pcp: '', condition: '맑음', wind: 16.5 },
    ]), [{ tone: 'wind-danger', text: '강풍 경고 11~12시 15m/s+ (최대 16.5m/s)' }]);

    const r = route('k', url => url.pathname.endsWith('getUltraSrtNcst')
      ? ok([{ category: 'T1H', obsrValue: '12.3' }, { category: 'WSD', obsrValue: '4.6' }])
      : url.searchParams.get('base_time') === '0200'
        ? ok([{ category: 'TMN', fcstDate: '20261105', fcstValue: '3' }, { category: 'TMX', fcstDate: '20261105', fcstValue: '13' }, ...fallback])
        : ok(latest), now);
    const res = await r.get('nx=60&ny=125');
    assert.equal(res.status, 200);
    assert.equal(res.body.wind, 4.6);
    assert.equal(res.body.maxWind, 16.5);
    assert.equal(res.body.hourlyToday.find(s => s.hour === 15)?.wind, 16.5);
    assert.equal(r.calls.length, 3); // 1 nowcast + 2 forecast (zero extra KMA requests)
  });

  await check('Kakao Local address matcher resolves 법정동/도로명 via h_code, admin name, or KMA grid and /api/address-area keeps key off responses', async () => {
    const kakao = load('lib/kakao-area.ts', { './kma-area': area });
    // 의왕시 부곡동 (37.321, 126.960) → (60, 121), 서초구 반포1동 (37.504, 127.004) → (60, 125)
    same(kakao.latLonToKmaGrid(37.321, 126.960), { nx: 60, ny: 121 });
    same(kakao.latLonToKmaGrid(37.504, 127.004), { nx: 60, ny: 125 });
    assert.equal(kakao.cleanAddressQuery('경기도 의왕시 삼동 192-244 (2공구) 일원'), '경기도 의왕시 삼동 192-244');

    // 1순위: 10자리 행정동 코드(h_code)로 법정동 '삼동' → 행정동 '부곡동' 즉시 매칭
    same(
      kakao.matchKakaoDocument({
        address_name: '경기 의왕시 삼동 192-244',
        x: '126.960',
        y: '37.321',
        address: {
          region_1depth_name: '경기',
          region_2depth_name: '의왕시',
          region_3depth_name: '삼동',
          region_3depth_h_name: '부곡동',
          h_code: '4143052000',
        },
      }, rows),
      { code: '4143052000', label: '경기도 의왕시 부곡동', nx: 60, ny: 121 },
    );

    // 2순위: h_code가 신설 코드여도 행정동명(region_3depth_h_name)으로 매칭
    same(
      kakao.matchKakaoDocument({
        x: '126.960',
        y: '37.321',
        address: {
          region_1depth_name: '경기',
          region_2depth_name: '의왕시',
          region_3depth_name: '삼동',
          region_3depth_h_name: '부곡동',
          h_code: '9999999999',
        },
      }, rows),
      { code: '4143052000', label: '경기도 의왕시 부곡동', nx: 60, ny: 121 },
    );

    // 4순위: 행정동명이 표에 없어도 좌표 격자(nx, ny)로 시군구 내 동일 격자 행정동 또는 라벨 확정
    const byCoord = kakao.matchKakaoDocument({
      x: '126.960',
      y: '37.321',
      road_address: {
        region_1depth_name: '경기',
        region_2depth_name: '의왕시',
        region_3depth_name: '삼동',
      },
    }, rows);
    same(byCoord, { code: '4143052000', label: '경기도 의왕시 부곡동', nx: 60, ny: 121 });

    // /api/address-area 라우트 검증 (키 누락 503, 짧은 질의 400, 정상 매칭 200, 정제 재시도, 오류 시 키 비노출)
    const calls = [];
    const makeRoute = (key, responder) => load('app/api/address-area/route.ts', {
      '@/lib/kma-regions.json': { default: { rows } },
      '@/lib/kma-area': area,
      '@/lib/kakao-area': kakao,
    }, {
      URL,
      process: { env: key ? { KAKAO_REST_API_KEY: key } : {} },
      Response: { json: (body, init = {}) => ({ status: init.status ?? 200, headers: init.headers ?? {}, body }) },
      AbortSignal: { timeout: () => undefined },
      fetch: async (url, init) => {
        calls.push({ url: new URL(url), init });
        const out = responder(new URL(url), init);
        return { ok: out.status < 400, status: out.status, json: async () => out.body };
      },
    });

    const noKey = await makeRoute('', () => ({ status: 200, body: {} })).GET({ url: 'https://app.test/api/address-area?q=%EC%9D%98%EC%99%95%EC%8B%9C%20%EC%82%BC%EB%8F%99' });
    assert.equal(noKey.status, 503);
    assert.equal(noKey.body.configured, false);

    const shortQ = await makeRoute('secret-kakao-key', () => ({ status: 200, body: {} })).GET({ url: 'https://app.test/api/address-area?q=a' });
    assert.equal(shortQ.status, 400);

    const okRoute = makeRoute('secret-kakao-key', url => {
      const q = url.searchParams.get('query');
      if (q.includes('(2공구)')) return { status: 200, body: { documents: [] } };
      return {
        status: 200,
        body: {
          documents: [{
            address_name: '경기 의왕시 삼동 192-244',
            x: '126.9521',
            y: '37.3194',
            address: { region_1depth_name: '경기', region_2depth_name: '의왕시', region_3depth_name: '삼동', region_3depth_h_name: '부곡동', h_code: '4143052000' },
          }],
        },
      };
    });
    const retryRes = await okRoute.GET({ url: `https://app.test/api/address-area?q=${encodeURIComponent('경기도 의왕시 삼동 192-244 (2공구)')}` });
    assert.equal(retryRes.status, 200);
    same(retryRes.body.area, { code: '4143052000', label: '경기도 의왕시 부곡동', nx: 60, ny: 121 });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].init.headers.Authorization, 'KakaoAK secret-kakao-key');
    assert.equal(calls[0].init.next.revalidate, 86400);

    const errRes = await makeRoute('secret-kakao-key', () => ({ status: 401, body: {} })).GET({ url: `https://app.test/api/address-area?q=${encodeURIComponent('경기도 의왕시 삼동')}` });
    assert.equal(errRes.status, 502);
    assert(!JSON.stringify(errRes.body).includes('secret-kakao-key'));
  });

  await check('browser weather and warning caches serve same-day fresh entries immediately, reject yesterday or expired ones, and cap stored grids', () => {
    const store = new Map();
    const fakeWindow = {
      localStorage: {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
      },
    };
    const hookMod = load('lib/use-site-weather.ts', {
      react: { useState: v => [typeof v === 'function' ? v() : v, () => {}], useEffect() {} },
      './kma-asos': asos,
    }, { window: fakeWindow });
    const t0 = new Date(2026, 11, 7, 8, 15, 0).getTime();
    const todayW = { date: '2026-12-07', temp: 4.5, observedAt: '08:00', min: 1, max: 9, pop: 10, rain: null, popTomorrow: 20, rainTomorrow: null, condition: '맑음' };
    hookMod.writeCachedWeather('102,94', todayW, t0);
    // Fresh same-day entry is returned immediately.
    same(hookMod.readCachedWeather('102,94', t0 + 10 * 60 * 1000)?.value, todayW);
    // Expired (>60 min) or next-day entry is ignored so stale/yesterday weather is never shown.
    assert.equal(hookMod.readCachedWeather('102,94', t0 + 61 * 60 * 1000), null);
    assert.equal(hookMod.readCachedWeather('102,94', new Date(2026, 11, 8, 8, 15, 0).getTime()), null);
    // Warnings cache respects 20 min max age.
    const warn = { issuedAt: '08:00', warnings: [], previews: [] };
    hookMod.writeCachedWarnings('4711125000', warn, t0);
    same(hookMod.readCachedWarnings('4711125000', t0 + 5 * 60 * 1000)?.value, warn);
    assert.equal(hookMod.readCachedWarnings('4711125000', t0 + 21 * 60 * 1000), null);
    // Storage keeps at most 20 most recent grids.
    for (let i = 1; i <= 25; i++) hookMod.writeCachedWeather(`${i},100`, todayW, t0 + i * 1000);
    const persisted = JSON.parse(store.get('cp_weather_cache_v1'));
    assert.equal(Object.keys(persisted).length, 20);
    assert('25,100' in persisted);
    assert(!('1,100' in persisted));
    // Day weather cache keeps ASOS history across days and expires forecast entries after 60 min.
    const pastDay = { date: '2026-12-01', min: -2, max: 6, condition: '맑음', source: 'asos', station: '서울' };
    const fcstDay = { date: '2026-12-08', min: 0, max: 8, condition: '흐림', source: 'forecast', station: '' };
    hookMod.writeCachedDayWeather('60,125:2026-12-01', pastDay, t0);
    hookMod.writeCachedDayWeather('60,125:2026-12-08', fcstDay, t0);
    same(hookMod.readCachedDayWeather('60,125:2026-12-01', t0 + 10 * 24 * 60 * 60 * 1000), pastDay);
    same(hookMod.readCachedDayWeather('60,125:2026-12-08', t0 + 30 * 60 * 1000), fcstDay);
    assert.equal(hookMod.readCachedDayWeather('60,125:2026-12-08', t0 + 61 * 60 * 1000), null);
  });
  await check('day weather cache avoids redundant JSON.parse on unchanged storage and coalesces concurrent fetches', async () => {
    const store = new Map();
    let parseCount = 0;
    const trackedJson = {
      stringify: JSON.stringify,
      parse(text) { parseCount++; return JSON.parse(text); },
    };
    let fetchCalls = 0;
    let shouldFail = true;
    const hookMod = load('lib/use-site-weather.ts', {
      react: { useState: v => [typeof v === 'function' ? v() : v, () => {}], useEffect() {} },
      './kma-asos': asos,
    }, {
      window: { localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); } } },
      JSON: trackedJson,
      encodeURIComponent,
      Promise,
      fetch: async () => {
        fetchCalls++;
        await new Promise(r => setImmediate(r));
        if (shouldFail) return { ok: false, status: 502, json: async () => ({ error: '일시 오류' }) };
        return { ok: true, status: 200, json: async () => ({ date: '2026-12-01', min: -1, max: 6, condition: '맑음', source: 'asos', station: '서울' }) };
      },
    });
    const t0 = new Date(2026, 11, 7, 9, 0, 0).getTime();
    store.set('cp_weather_cache_v1', JSON.stringify({ '60,125': { value: { date: '2026-12-07', temp: 4, observedAt: '09:00', min: 1, max: 7, pop: 0, rain: null, popTomorrow: 0, rainTomorrow: null, condition: '맑음' }, at: t0 } }));
    // Cache miss keys with unchanged raw storage should parse only once.
    assert.equal(hookMod.readCachedWeather('99,99', t0), null);
    assert.equal(hookMod.readCachedWeather('99,99', t0), null);
    assert.equal(parseCount, 1);
    // External storage mutation invalidates raw cache immediately.
    store.set('cp_weather_cache_v1', JSON.stringify({ '99,99': { value: { date: '2026-12-07', temp: 2, observedAt: '09:00', min: 0, max: 5, pop: 0, rain: null, popTomorrow: 0, rainTomorrow: null, condition: '맑음' }, at: t0 } }));
    assert.equal(hookMod.readCachedWeather('99,99', t0)?.value.temp, 2);
    assert.equal(parseCount, 2);
    // Concurrent fetchSiteDayWeather shares one in-flight call, and failure cleans up for retry.
    await assert.rejects(Promise.all([
      hookMod.fetchSiteDayWeather(60, 125, '2026-12-01', null),
      hookMod.fetchSiteDayWeather(60, 125, '2026-12-01', null),
    ]), /일시 오류/);
    assert.equal(fetchCalls, 1);
    shouldFail = false;
    const [a, b] = await Promise.all([
      hookMod.fetchSiteDayWeather(60, 125, '2026-12-01', null),
      hookMod.fetchSiteDayWeather(60, 125, '2026-12-01', null),
    ]);
    assert.equal(fetchCalls, 2);
    assert.equal(a.station, '서울');
    assert.equal(b.station, '서울');
  });
  console.log(`${count} weather checks passed; no network calls.`);
})().catch(e => { console.error(e); process.exit(1); });
