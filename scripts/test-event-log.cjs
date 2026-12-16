// 작업 기록 (lib/event-log.ts): rows, limits, the offline queue and sending, with a fake Supabase. No network.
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
let count = 0;
async function check(name, run) { await run(); count++; console.log(`PASS ${name}`); }
const timeout = load('lib/request-timeout.ts', {}, { AbortController, setTimeout, clearTimeout });
const dbErr = load('lib/db-error.ts', {}, { console: { error() {} } });

function memory() { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; }
// A fresh module per test: its own limits, trail, storage, connection state and fake Supabase.
function setup({ cloud = true, online = true, insert = async () => ({ error: null }), env = {} } = {}) {
  const storage = memory(), sent = [], nav = { onLine: online, userAgent: 'Mozilla/5.0 (Test) Chrome/130' };
  const supabase = { from(table) { assert.equal(table, 'client_events'); return { insert(rows) { return { abortSignal: async () => { sent.push(rows); return insert(rows); } }; } }; } };
  const mod = load('lib/event-log.ts', { './supabase': { supabase }, './cloud-storage': { cloudStorageEnabled: () => cloud }, './request-timeout': timeout }, {
    localStorage: storage, navigator: nav, process: { env }, setTimeout: () => 0, AbortSignal: { timeout: () => undefined }, Date, Math, JSON,
  });
  return { mod, storage, sent, nav };
}
const plain = v => JSON.parse(JSON.stringify(v));

(async () => {
  await check('a row keeps identifiers, cuts long text, clamps the time and attaches the trail only to problems', () => {
    const { mod } = setup({ env: { NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: 'abcdef1234567' } });
    mod.noteAction('일지 추가');
    const ok = mod.buildRow({ page: '일지', action: '일지 추가', outcome: 'ok', siteId: 's1', target: 'log-1 · 2026-11-05 103동 5F 슬라브', durationMs: 812.6 }, 'd-test0001', new Date('2026-11-05T08:00:00Z'));
    assert.equal(ok.happened_at, '2026-11-05T08:00:00.000Z'); assert.equal(ok.duration_ms, 813); assert.equal(ok.app_version, 'abcdef1');
    assert.equal(ok.trail, null); assert.equal(ok.online, true); assert.match(ok.client, /Chrome/);
    const bad = mod.buildRow({ page: '일지', action: '일지 추가', outcome: 'error', message: 'x'.repeat(900), detail: 'y'.repeat(3000), durationMs: 9e9 }, 'd-test0001');
    assert.equal(bad.message.length, 500); assert.equal(bad.detail.length, 1000); assert.equal(bad.duration_ms, 600000);
    assert.equal(plain(bad.trail).length, 1); assert.equal(bad.trail[0].a, '일지 추가');
    assert.equal(setup().mod.buildRow({ page: '사진', action: 'a', outcome: 'ok' }, 'd-test0001').app_version, 'local');
  });

  await check('the trail keeps the last ten actions', () => {
    const { mod } = setup();
    for (let i = 1; i <= 12; i++) mod.noteAction(`동작 ${i}`);
    const row = mod.buildRow({ page: '일지', action: 'x', outcome: 'warn' }, 'd-test0001');
    assert.equal(row.trail.length, 10); assert.equal(row.trail[0].a, '동작 3'); assert.equal(row.trail[9].a, '동작 12');
  });

  await check('the same problem goes once a minute, at most 20 problems and 300 events per load; successes are not merged', () => {
    const { mod } = setup(), t0 = 1_000_000;
    const err = { page: '일지', action: '일지 추가', outcome: 'error', message: '서버 응답 없음' };
    assert.equal(mod.admit(err, t0), true); assert.equal(mod.admit(err, t0 + 30_000), false); assert.equal(mod.admit(err, t0 + 61_000), true);
    assert.equal(mod.admit({ ...err, message: '다른 오류' }, t0 + 61_000), true);
    for (let i = 0; i < 5; i++) assert.equal(mod.admit({ page: '일지', action: '일지 추가', outcome: 'ok' }, t0), true);
    mod.resetLimits();
    let problems = 0; for (let i = 0; i < 30; i++) if (mod.admit({ ...err, message: `오류 ${i}` }, t0)) problems++;
    assert.equal(problems, 20);
    mod.resetLimits();
    let all = 0; for (let i = 0; i < 350; i++) if (mod.admit({ page: '일지', action: 'a', outcome: 'ok' }, t0)) all++;
    assert.equal(all, 300);
  });

  await check('errors are told apart: server, timeout, network and the app\'s own guards', () => {
    const { mod } = setup();
    const db = mod.describeError(dbErr.dbError('일지 저장에 실패했습니다.', { code: '42501', message: 'permission denied', hint: 'grant' }));
    assert.equal(db.code, '42501'); assert.match(db.detail, /permission denied \/ grant/); assert.equal(db.unexpected, true);
    const none = mod.describeError(dbErr.dbError('현장명 변경에 실패했습니다.', null));
    assert.equal(none.code, 'NO_ROW'); assert.equal(none.unexpected, true);
    const late = mod.describeError(new timeout.RequestTimeoutError('서버 응답이 없어 저장 여부를 확인하지 못했습니다.'));
    assert.equal(late.code, 'TIMEOUT'); assert.equal(late.unexpected, true);
    const net = mod.describeError(new TypeError('Failed to fetch'));
    assert.equal(net.code, 'TypeError'); assert.equal(net.unexpected, true);
    const guard = mod.describeError(new Error('등록할 현장을 선택해주세요.'));
    assert.equal(guard.code, undefined); assert.equal(guard.unexpected, false);
  });

  await check('events wait in this browser and are sent without their queue keys; a failed send keeps them', async () => {
    let fail = true;
    const { mod, storage, sent } = setup({ insert: async () => ({ error: fail ? { message: 'offline' } : null }) });
    mod.logEvent({ page: '일지', action: '일지 추가', outcome: 'ok', target: 'log-1' });
    mod.logEvent({ page: '사진', action: '사진 올리기', outcome: 'error', message: '사진 업로드 실패' });
    assert.equal(mod.readQueue(storage).length, 2);
    await mod.flushEvents();
    assert.equal(sent.length, 1); assert.equal(mod.readQueue(storage).length, 2);
    fail = false; await mod.flushEvents();
    assert.equal(sent.length, 2); assert.equal(mod.readQueue(storage).length, 0);
    const rows = plain(sent[1]); assert.equal(rows.length, 2); assert(rows.every(r => !('_k' in r) && /^d-/.test(r.device)));
    assert.equal(rows[0].device, rows[1].device); assert.equal(storage.getItem('cp_device_id'), rows[0].device);
  });

  await check('offline: nothing is sent until the connection is back; the queue keeps the latest 50', async () => {
    const { mod, storage, sent, nav } = setup({ online: false });
    for (let i = 0; i < 60; i++) mod.logEvent({ page: '일지', action: '일지 수정', outcome: 'ok', target: `log-${i}` });
    await mod.flushEvents();
    assert.equal(sent.length, 0);
    const queued = mod.readQueue(storage); assert.equal(queued.length, 50); assert.equal(queued[0].target, 'log-10'); assert.equal(queued[0].online, false);
    nav.onLine = true; await mod.flushEvents();
    assert.equal(sent.length, 1); assert.equal(sent[0].length, 50); assert.equal(mod.readQueue(storage).length, 0);
  });

  await check('QA and browser-only mode keep and send nothing', async () => {
    const { mod, storage, sent } = setup({ cloud: false });
    mod.logEvent({ page: '일지', action: '일지 추가', outcome: 'error', message: 'x' });
    await mod.flushEvents();
    assert.equal(mod.readQueue(storage).length, 0); assert.equal(sent.length, 0);
  });

  await check('tracked records success with the saved target and failure with its reason, and passes both through', async () => {
    const { mod, storage } = setup();
    assert.equal(await mod.tracked({ page: '일지', action: '일지 추가', siteId: 's1', target: '새 일지 · 2026-11-05' }, async () => 'log-9', id => `${id} · 2026-11-05`), 'log-9');
    await assert.rejects(mod.tracked({ page: '일지', action: '일지 수정', siteId: 's1', target: 'log-9' }, async () => { throw dbErr.dbError('일지 저장에 실패했습니다.', { code: 'PGRST116', message: 'no rows' }); }), /일지 저장에 실패했습니다/);
    await assert.rejects(mod.tracked({ page: '일지', action: '일지 수정', siteId: 's1', target: 'log-9' }, async () => { throw new Error('수정할 일지를 다시 선택해주세요.'); }));
    const q = plain(mod.readQueue(storage));
    assert.deepEqual(q.map(r => [r.action, r.outcome, r.target, r.code]), [
      ['일지 추가', 'ok', 'log-9 · 2026-11-05', null], ['일지 수정', 'error', 'log-9', 'PGRST116'], ['일지 수정', 'warn', 'log-9', null]]);
    assert(q[0].duration_ms >= 0); assert.equal(q[1].trail.at(-1).a, '일지 수정');
  });

  await check('page leaving tracks beforeunload (with cancel recovery), markPageLeaving, pagehide, and bfcache pageshow', () => {
    const listeners = new Map();
    let pendingTimer = null;
    const { storage, nav } = setup();
    const supabase = { from() { return { insert() { return { abortSignal: async () => ({ error: null }) }; } }; } };
    const mod = load('lib/event-log.ts', { './supabase': { supabase }, './cloud-storage': { cloudStorageEnabled: () => true }, './request-timeout': timeout }, {
      localStorage: storage, navigator: nav, process: { env: {} },
      setTimeout: fn => { pendingTimer = fn; return 1; },
      clearTimeout: () => { pendingTimer = null; },
      document: { visibilityState: 'visible' },
      AbortSignal: { timeout: () => undefined }, Date, Math, JSON,
      window: { addEventListener(type, fn) { listeners.set(type, fn); } },
    });
    assert.equal(mod.isPageLeaving(), false);
    mod.startEventLog();
    // beforeunload marks leaving immediately, then recovers if the user stays visible after 1s.
    listeners.get('beforeunload')();
    assert.equal(mod.isPageLeaving(), true);
    assert(typeof pendingTimer === 'function');
    pendingTimer();
    assert.equal(mod.isPageLeaving(), false);
    // If pagehide follows beforeunload, the reset timer is cancelled and leaving stays true.
    listeners.get('beforeunload')();
    listeners.get('pagehide')();
    assert.equal(pendingTimer, null);
    assert.equal(mod.isPageLeaving(), true);
    listeners.get('pageshow')();
    assert.equal(mod.isPageLeaving(), false);
    mod.markPageLeaving();
    assert.equal(mod.isPageLeaving(), true);
  });

  await check('aborted 200 response body returns a network error instead of a false NO_ROW null', async () => {
    const neonClient = load('lib/neon-client.ts', {}, {
      fetch: async () => ({ ok: true, status: 200, json: async () => { throw new TypeError('Failed to fetch'); } }),
      URLSearchParams,
    });
    const res = await neonClient.fetchCombinedLogData(false);
    assert.equal(res.data, null);
    assert(res.error && res.error.code === '' && /Failed to fetch/.test(res.error.message));
  });

  await check('client_events insert uses keepalive: true below 60KB and omits it for oversized batches', async () => {
    const calls = [];
    const neonClient = load('lib/neon-client.ts', {}, {
      fetch: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ data: { inserted: 1 }, error: null }) }; },
      URLSearchParams,
      TextEncoder,
    });
    await neonClient.createTableQuery('client_events', false).insert([{ action: '일지 추가', outcome: 'ok' }]);
    assert.equal(calls[0].url, '/api/db/events');
    assert.equal(calls[0].init.keepalive, true);
    await neonClient.createTableQuery('client_events', false).insert([{ action: '대용량', detail: 'x'.repeat(65_000) }]);
    assert.equal(calls[1].init.keepalive, undefined);
  });

  await check('flushEvents claims rows immediately so another page does not resend while keepalive finishes', async () => {
    let resolveSend;
    const { mod, storage, sent } = setup({ insert: () => new Promise(yes => { resolveSend = yes; }) });
    mod.logEvent({ page: '일지', action: '일지 추가', outcome: 'ok', target: 'log-1' });
    assert.equal(mod.readQueue(storage).length, 1);
    const pending = mod.flushEvents();
    // Queue is already cleared while in flight, preventing a fast next-page flush from duplicating the row.
    assert.equal(mod.readQueue(storage).length, 0);
    assert.equal(sent.length, 1);
    // If page leaves while in flight and the browser cuts off the client response, do not re-queue.
    mod.markPageLeaving();
    resolveSend({ error: { message: 'Failed to fetch' } });
    await pending;
    assert.equal(mod.readQueue(storage).length, 0);
  });

  await check('POST /api/db/events sanitizes oversized fields and drops unrecoverable rows without failing valid ones', async () => {
    const queries = [];
    const routeMod = load('app/api/db/events/route.ts', {
      '@/lib/neon': {
        getNeonSql: () => ({ query: async (text, values) => { queries.push({ text, values }); return []; } }),
        noStoreJson: (body, status = 200) => ({ status, body }),
        dbErrorResponse: (err, msg) => ({ status: 500, body: { error: { message: msg, detail: String(err) } } }),
      },
    }, { Buffer, Date, Math, JSON, Set, Array, Number });

    const longTrail = Array.from({ length: 15 }, (_, i) => ({ a: `작업_${i}_${'가'.repeat(30)}`, t: '12:00:00' }));
    const res = await routeMod.POST({
      json: async () => ({
        rows: [
          { happened_at: '2026-12-14T01:00:00.000Z', device: 'd-valid0001', page: '일지', action: '일지 추가', outcome: 'ok', duration_ms: 120 },
          { happened_at: 'invalid-date', device: 'd-valid0001', page: '', action: '사진 올리기', outcome: 'error', detail: 'z'.repeat(1800), duration_ms: 9999999, trail: longTrail },
          { device: 'short', page: '일지', action: '일지 추가', outcome: 'ok' },
          { device: 'd-valid0001', page: '일지', action: '일지 수정', outcome: 'fatal' },
        ],
      }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(plain(res.body), { data: { inserted: 2, dropped: 2 }, error: null });
    assert.equal(queries.length, 1);
    const values = queries[0].values;
    assert.equal(values.length, 30); // 2 rows * 15 columns
    // Row 2 sanitization checks: invalid timestamp -> null, blank page -> '앱', detail <= 1000, duration <= 600000, trail <= 1800 bytes
    assert.equal(values[15], null);
    assert.equal(values[18], '앱');
    assert.equal(values[24].length, 1000);
    assert.equal(values[25], 600000);
    assert(Buffer.byteLength(values[29], 'utf8') <= 1800);
    assert(JSON.parse(values[29]).length <= 10);

    // Batch with only invalid rows succeeds without touching the database.
    const emptyRes = await routeMod.POST({
      json: async () => ({ rows: [{ device: 'bad', action: '', outcome: 'bad' }] }),
    });
    assert.equal(emptyRes.status, 200);
    assert.deepEqual(plain(emptyRes.body), { data: { inserted: 0, dropped: 1 }, error: null });
    assert.equal(queries.length, 1);
  });

  await check('check-client-events summarizes recent errors by app_version and cause without writing to DB', () => {
    const checker = require('./check-client-events.cjs');
    const parsed = checker.parseArgs(['--hours', '24', '--version', '47988', '--outcome', 'all', '--limit', '5', '--json']);
    assert.equal(parsed.windowHours, 24);
    assert.equal(parsed.windowLabel, '최근 24시간');
    assert.equal(parsed.version, '47988');
    assert.equal(parsed.outcome, 'all');
    assert.equal(parsed.limit, 5);
    assert.equal(parsed.json, true);

    assert.equal(checker.classifyCause({ outcome: 'error', code: 'TIMEOUT' }), '시간 초과 (TIMEOUT)');
    assert.equal(checker.classifyCause({ outcome: 'error', code: 'TypeError', message: 'Failed to fetch' }), '연결 실패 (네트워크)');
    assert.equal(checker.classifyCause({ outcome: 'error', code: '22P02', message: 'invalid input' }), '서버 거부 (22P02)');
    assert.equal(checker.classifyCause({ outcome: 'error', code: 'HTTP_400', message: 'bad' }), '서버 거부 (HTTP_400)');
    assert.equal(checker.classifyCause({ outcome: 'warn', code: null, message: '충돌' }), '정상 막힘 (충돌·입력확인)');

    const summary = checker.summarizeEvents(
      [
        { at: '2026-12-14T02:00:00Z', app_version: '47988e9', outcome: 'error', page: '일지', action: '일지 추가', code: '22P02', message: '숫자 형식 오류', detail: 'volume=text', device: 'd-dev00001', online: true },
        { at: '2026-12-14T02:10:00Z', app_version: '47988e9', outcome: 'error', page: '일지', action: '일지 추가', code: '22P02', message: '숫자 형식 오류', detail: 'volume=text', device: 'd-dev00002', online: true },
        { at: '2026-12-14T01:00:00Z', app_version: '2c2ecb2', outcome: 'warn', page: '타설현황', action: '현황 저장', code: null, message: '다른 화면에서 변경됨', detail: null, device: 'd-dev00001', online: true },
      ],
      [
        { app_version: '47988e9', outcome: 'ok', cnt: 20, devices: 3, latest_at: '2026-12-14T03:00:00Z' },
        { app_version: '47988e9', outcome: 'error', cnt: 2, devices: 2, latest_at: '2026-12-14T02:10:00Z' },
        { app_version: '2c2ecb2', outcome: 'warn', cnt: 1, devices: 1, latest_at: '2026-12-14T01:00:00Z' },
      ],
      { windowLabel: '최근 7일', outcome: 'error', limit: 10 },
    );
    assert.equal(summary.totals.ok, 20);
    assert.equal(summary.totals.error, 2);
    assert.equal(summary.totals.warn, 1);
    assert.equal(summary.byVersion[0].version, '47988e9');
    assert.equal(summary.byCause.length, 1);
    assert.equal(summary.byCause[0].count, 2);
    assert.equal(summary.byCause[0].devices, 2);
    assert.equal(summary.byCause[0].cause, '서버 거부 (22P02)');
    const report = checker.formatReport(summary);
    assert(report.includes('47988e9'));
    assert(report.includes('서버 거부 (22P02)'));
  });

  await check('check-client-events separates local dev events by default and includes them on --include-local or --version local', () => {
    const checker = require('./check-client-events.cjs');
    assert.equal(checker.parseArgs([]).includeLocal, false);
    assert.equal(checker.parseArgs(['--include-local']).includeLocal, true);

    const problems = [
      { at: '2026-12-15T02:00:00Z', app_version: '47988e9', outcome: 'error', page: '일지', action: '일지 추가', code: '22P02', message: '운영 오류', detail: '', device: 'd-prod0001', online: true },
      { at: '2026-12-15T03:00:00Z', app_version: 'local', outcome: 'error', page: '타설현황', action: '불러오기', code: null, message: '로컬 오류', detail: '', device: 'd-local001', online: true },
    ];
    const counts = [
      { app_version: '47988e9', outcome: 'ok', cnt: 10, devices: 2, latest_at: '2026-12-15T02:30:00Z' },
      { app_version: '47988e9', outcome: 'error', cnt: 1, devices: 1, latest_at: '2026-12-15T02:00:00Z' },
      { app_version: 'local', outcome: 'error', cnt: 2, devices: 1, latest_at: '2026-12-15T03:00:00Z' },
    ];

    const prodOnly = checker.summarizeEvents(problems, counts, { windowLabel: '최근 7일', outcome: 'error', limit: 10 });
    assert.equal(prodOnly.includeLocal, false);
    assert.equal(prodOnly.totals.error, 1);
    assert.equal(prodOnly.totals.ok, 10);
    assert.equal(prodOnly.byVersion.some(v => v.version === 'local'), false);
    assert.equal(prodOnly.matchedProblems, 1);
    assert.equal(prodOnly.excludedLocal.error, 2);
    assert.equal(prodOnly.excludedLocal.total, 2);
    const prodReport = checker.formatReport(prodOnly);
    assert(prodReport.includes('제외된 local 개발 기록 2건'));
    assert(prodReport.includes('--include-local'));

    const withLocal = checker.summarizeEvents(problems, counts, { windowLabel: '최근 7일', outcome: 'error', limit: 10, includeLocal: true });
    assert.equal(withLocal.includeLocal, true);
    assert.equal(withLocal.totals.error, 3);
    assert.equal(withLocal.byVersion.some(v => v.version === 'local'), true);
    assert.equal(withLocal.matchedProblems, 2);
    assert.equal(withLocal.excludedLocal.total, 0);

    const byPrefix = checker.summarizeEvents(problems, counts, { windowLabel: '최근 7일', outcome: 'error', version: 'loc', limit: 10 });
    assert.equal(byPrefix.includeLocal, true);
    assert.equal(byPrefix.byVersion.length, 1);
    assert.equal(byPrefix.byVersion[0].version, 'local');
    assert.equal(byPrefix.matchedProblems, 1);
  });

  console.log(`${count} event log checks passed; no network calls.`);
})().catch(e => { console.error(e); process.exit(1); });
