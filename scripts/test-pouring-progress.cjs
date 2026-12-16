// Run: node scripts/test-pouring-progress.cjs. No network or production data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
function load(file, dependencies = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require(id) { if (id in dependencies) return dependencies[id]; throw new Error(`Unexpected dependency: ${id}`); }, process: { env: {} }, console: { error() {} }, localStorage: storage, TextEncoder, crypto: require('node:crypto').webcrypto, AbortSignal, AbortController, setTimeout, clearTimeout, structuredClone });
  return module.exports;
}
const entries = new Map();
const storage = { getItem: key => entries.get(key) || null, setItem(key, value) { entries.set(key, value); }, removeItem(key) { entries.delete(key); }, key(index) { return [...entries.keys()][index] ?? null; }, get length() { return entries.size; } };
const model = load('lib/pouring-progress.ts');
const requestTimeout = load('lib/request-timeout.ts');
const persistence = load('lib/progress-storage.ts', { './supabase': { supabase: { from() { throw new Error('Network must not be used'); } } }, './pouring-progress': model, './request-timeout': requestTimeout, './cloud-storage': load('lib/cloud-storage.ts'), './db-error': load('lib/db-error.ts') });
const editor = load('lib/progress-editor.ts');
const remicon = load('lib/remicon.ts');
const logData = load('lib/log-data.ts', { './pouring-progress': model, './remicon': remicon, './daily-report': load('lib/daily-report.ts', { './remicon': remicon }), './date-only': load('lib/date-only.ts') });
const archive = load('lib/site-archive.ts', { './pouring-progress': model, './log-data': logData });
let count = 0;
async function check(name, run) { await run(); count++; console.log(`PASS ${name}`); }
const document = () => ({ version: 1, buildings: [{ id: 'b1', name: '101동', stages: model.presetStages(3, 2), records: { f2: { date: '2026-08-08', status: 'done', color: '#284654' } } }] });
(async () => {
  await check('calendar dates and leap years', () => { assert.equal(model.validDate('2024-02-29'), true); for (const s of ['2026-02-29', '2026-13-01', '', '2026-02-30']) assert.equal(model.validDate(s), false); });
  await check('vertical stage order includes roof, foundations and basements', () => { const rows = model.progressRows(document().buildings); assert.equal(rows[0].name, 'PH2'); assert.equal(rows[1].name, 'PH1'); assert.equal(rows[rows.length - 1].name, '버림'); assert(rows.findIndex(s => s.id === 'b1') < rows.findIndex(s => s.id === 'b2')); });
  await check('highest completed stage includes legacy actual dates and excludes future dates', () => { const b = document().buildings[0]; b.records.f3 = { date: '2026-08-01', status: 'partial', color: '#284654' }; b.records.roof = { date: '2026-12-01', status: 'done', color: '#284654' }; const before=JSON.stringify(b); assert.equal(model.completedStages(b, '2026-08-10')[0].id, 'f3'); assert.equal(model.completedStages(b, '2026-08-01').length, 1); assert.equal(model.completedStages(b, '2026-08-10').length, 2); assert.equal(JSON.stringify(b),before); });
  await check('renaming buildings and stages preserves records by stable ID', () => { const d = document(); d.buildings[0].name = '102동'; d.buildings[0].stages.find(s => s.id === 'f2').name = '기준층'; model.validateProgress(d); assert.equal(d.buildings[0].records.f2.date, '2026-08-08'); });
  await check('reject duplicate buildings', () => { const d = document(); d.buildings.push(structuredClone(d.buildings[0])); assert.throws(() => model.validateProgress(d)); });
  await check('reject duplicate stages and orphan records', () => { const d = document(); d.buildings[0].stages.push(d.buildings[0].stages[0]); assert.throws(() => model.validateProgress(d)); const c = document(); c.buildings[0].records.missing = c.buildings[0].records.f2; assert.throws(() => model.validateProgress(c)); });
  await check('reject unsafe keys and arrays used as record maps', () => { const d = document(); d.buildings[0].stages[0].id = 'constructor'; assert.throws(() => model.validateProgress(d)); const c = document(); c.buildings[0].records = []; assert.throws(() => model.validateProgress(c)); });
  await check('reject invalid imported dates, status and color', () => { for (const [key, value] of [['date', '2026-02-30'], ['status', 'unknown'], ['color', 'url(https://invalid)']]) { const d = document(); d.buildings[0].records.f2[key] = value; assert.throws(() => model.validateProgress(d)); } });
  await check('color without a date is valid and does not count as completed', () => { const d = document(); d.buildings[0].records.f3 = { date: '', status: 'none', color: '#284654' }; model.validateProgress(d); assert.equal(model.completedStages(d.buildings[0], '2026-08-10').length, 1); });
  await check('persist and reload with a revision', async () => { const first = await persistence.loadProgress('site-a', false); const saved = await persistence.saveProgress('site-a', first, document()); assert.equal(saved.revision, 1); assert.equal((await persistence.loadProgress('site-a', false)).document.buildings[0].records.f2.date, '2026-08-08'); });
  await check('site data stays separate', async () => { assert.equal((await persistence.loadProgress('site-b', false)).document.buildings.length, 0); });
  await check('stale tab cannot overwrite newer data', async () => { const stale = await persistence.loadProgress('site-a', false); await persistence.saveProgress('site-a', stale, document()); await assert.rejects(() => persistence.saveProgress('site-a', stale, document()), /다른 탭/); });
  await check('storage quota failure keeps the previous saved document', async () => { const before = entries.get('cp_pouring_progress_v1:site-a'); const state = await persistence.loadProgress('site-a', false); const setter = storage.setItem; storage.setItem = () => { throw new Error('QuotaExceeded'); }; try { await assert.rejects(() => persistence.saveProgress('site-a', state, model.emptyProgress()), /QuotaExceeded/); } finally { storage.setItem = setter; } assert.equal(entries.get('cp_pouring_progress_v1:site-a'), before); });
  await check('corrupt storage blocks load rather than resetting data', async () => { entries.set('cp_pouring_progress_v1:broken', '{'); await assert.rejects(() => persistence.loadProgress('broken', false)); assert.equal(entries.get('cp_pouring_progress_v1:broken'), '{'); });
  await check('cloud load failure preserves local data and does not silently fall back', async () => { const before=entries.get('cp_pouring_progress_v1:site-a'); await assert.rejects(()=>persistence.loadProgress('site-a',true),/Network must not be used/); assert.equal(entries.get('cp_pouring_progress_v1:site-a'),before); });
  await check('filter excludes hidden and removed targets from writes', () => {
    const d = document(); d.buildings.push({ id: 'b2', name: '102동', stages: model.presetStages(1, 0), records: {} });
    assert.equal(JSON.stringify(editor.visibleSelection(d, ['b1:f2', 'b2:f1', 'b1:missing', 'missing:f1'], 'b1')), JSON.stringify(['b1:f2']));
  });
  await check('delete, undo, reload and import derive editor names from the current document', () => {
    const d = document(); d.buildings.push({ id: 'b2', name: '102동', stages: [], records: {} });
    assert.equal(editor.progressEditor(d, 'b2').buildingName, '102동');
    const removed = { ...d, buildings: d.buildings.filter(b => b.id !== 'b2') };
    assert.equal(editor.progressEditor(removed, 'b2').buildingName, '101동');
    assert.equal(editor.progressEditor(d, 'b2').stageName, '');
    assert.equal(editor.progressEditor(model.emptyProgress()).buildingName, '');
  });
  await check('duplicate names blocked without changing existing duplicate IDs', () => {
    const sites = [{ id: 'a', name: '검증 현장' }, { id: 'b', name: '검증 현장' }];
    assert.throws(() => archive.assertNewSiteName(sites, ' 검증   현장 '));
    archive.assertNewSiteName(sites, '다른 현장'); assert.equal(sites.length, 2);
  });
  await check('site list sorts by name: numbers by value, then English, then 가나다', () => {
    const names = ['평택 고덕 대우 민간참여(1공구)', '대구 범어 자이 S&D', 'LG U+파주 전산 2동', '10현장', '9현장', '노량진 SK'];
    const input = names.map((name, i) => ({ id: 's' + i, name }));
    assert.equal(JSON.stringify(archive.sortSites(input).map(s => s.name)), JSON.stringify(['9현장', '10현장', 'LG U+파주 전산 2동', '노량진 SK', '대구 범어 자이 S&D', '평택 고덕 대우 민간참여(1공구)']));
    assert.equal(input[0].name, names[0], 'input list unchanged');
  });
  const sites = [{ id: 'archive-a', name: '같은 현장' }, { id: 'archive-b', name: '같은 현장' }];
  const logs = [{ ...logData.newLog('archive-a'), id: 'log-a', remarks: '보관 확인' }, { ...logData.newLog('archive-b'), id: 'log-b' }];
  let savedArchive;
  await check('delete and restore roundtrip uses IDs and preserves other sites and orphan data', () => {
    storage.setItem('cp_sites', JSON.stringify(sites)); storage.setItem('cp_logs', JSON.stringify(logs));
    const progressRaw = JSON.stringify({ document: document(), revision: 7 });
    storage.setItem('cp_pouring_progress_v1:archive-a', progressRaw);
    storage.setItem('cp_pouring_progress_v1:orphan', 'original orphan');
    savedArchive = archive.archiveSite(storage, sites[0], logs, 'local');
    const deleted = archive.removeLocalSite(storage, sites, logs, savedArchive);
    assert.equal(deleted.sites.length, 1); assert.equal(deleted.sites[0].id, 'archive-b');
    assert.equal(deleted.logs[0].id, 'log-b'); assert.equal(storage.getItem('cp_pouring_progress_v1:archive-a'), null);
    const restored = archive.restoreLocalSite(storage, deleted.sites, deleted.logs, savedArchive);
    assert.equal(restored.sites.length, 2); assert.equal(restored.logs.length, 2);
    assert.equal(storage.getItem('cp_pouring_progress_v1:archive-a'), progressRaw);
    assert.equal(storage.getItem('cp_pouring_progress_v1:orphan'), 'original orphan');
    assert.equal(archive.listSiteArchives(storage).length, 1);
    assert.throws(() => archive.restoreLocalSite(storage, restored.sites, restored.logs, savedArchive), /덮어쓰지/);
  });
  await check('failed archive prevents deletion and preserves all source data', () => {
    const before = [...entries]; const setter = storage.setItem;
    storage.setItem = () => { throw new Error('QuotaExceeded'); };
    try { assert.throws(() => archive.archiveSite(storage, sites[1], logs, 'local'), /QuotaExceeded/); }
    finally { storage.setItem = setter; }
    assert.deepEqual([...entries], before);
  });
  await check('partial delete failure rolls back active data while retaining recovery copy', () => {
    const currentSites = JSON.parse(storage.getItem('cp_sites')), currentLogs = JSON.parse(storage.getItem('cp_logs'));
    const saved = archive.archiveSite(storage, sites[0], currentLogs, 'local');
    const beforeSites = storage.getItem('cp_sites'), beforeLogs = storage.getItem('cp_logs');
    const remove = storage.removeItem;
    storage.removeItem = key => { if (key === 'cp_pouring_progress_v1:archive-a') throw new Error('WriteFailed'); remove(key); };
    try { assert.throws(() => archive.removeLocalSite(storage, currentSites, currentLogs, saved), /WriteFailed/); }
    finally { storage.removeItem = remove; }
    assert.equal(storage.getItem('cp_sites'), beforeSites); assert.equal(storage.getItem('cp_logs'), beforeLogs);
    assert(storage.getItem(saved.key));
  });
  await check('stale site lists and changed progress block deletion', () => {
    const currentSites = JSON.parse(storage.getItem('cp_sites')), currentLogs = JSON.parse(storage.getItem('cp_logs'));
    const saved = archive.archiveSite(storage, sites[0], currentLogs, 'local');
    assert.throws(() => archive.removeLocalSite(storage, [], currentLogs, saved), /다른 화면/);
    const raw = storage.getItem('cp_pouring_progress_v1:archive-a');
    storage.setItem('cp_pouring_progress_v1:archive-a', JSON.stringify({ document: document(), revision: 8 }));
    assert.throws(() => archive.removeLocalSite(storage, currentSites, currentLogs, saved), /바뀌었습니다/);
    storage.setItem('cp_pouring_progress_v1:archive-a', raw);
  });
  await check('failed restore rolls back sites and logs and keeps the archive', () => {
    const currentSites = JSON.parse(storage.getItem('cp_sites')), currentLogs = JSON.parse(storage.getItem('cp_logs'));
    const saved = archive.archiveSite(storage, sites[0], currentLogs, 'local');
    const deleted = archive.removeLocalSite(storage, currentSites, currentLogs, saved);
    const setter = storage.setItem, beforeSites = storage.getItem('cp_sites'), beforeLogs = storage.getItem('cp_logs');
    storage.setItem = (key, value) => { if (key === 'cp_pouring_progress_v1:archive-a') throw new Error('QuotaExceeded'); setter(key, value); };
    try { assert.throws(() => archive.restoreLocalSite(storage, deleted.sites, deleted.logs, saved), /QuotaExceeded/); }
    finally { storage.setItem = setter; }
    assert.equal(storage.getItem('cp_sites'), beforeSites); assert.equal(storage.getItem('cp_logs'), beforeLogs);
    assert(storage.getItem(saved.key));
    archive.restoreLocalSite(storage, deleted.sites, deleted.logs, saved);
  });
  await check('DB archives cannot accidentally restore into local sites', () => {
    assert.throws(() => archive.restoreLocalSite(storage, [], [], { ...savedArchive, mode: 'cloud' }), /DB 현장/);
  });
  await check('corrupt progress prevents archive and deletion without overwriting the source', () => {
    storage.setItem('cp_pouring_progress_v1:broken-site', '{');
    const before = [...entries];
    assert.throws(() => archive.archiveSite(storage, { id: 'broken-site', name: '손상 현장' }, [], 'local'));
    assert.deepEqual([...entries], before);
  });
  await check('cloud save tells a network failure apart from a newer revision elsewhere', async () => {
    const withResult = result => load('lib/progress-storage.ts', { './supabase': { supabase: { from() { const q = { update() { return q; }, eq() { return q; }, select() { return q; }, abortSignal() { return q; }, maybeSingle: async () => result }; return q; } } }, './pouring-progress': model, './request-timeout': requestTimeout, './cloud-storage': load('lib/cloud-storage.ts'), './db-error': load('lib/db-error.ts') });
    const current = { document: document(), revision: 3, mode: 'cloud' };
    await assert.rejects(withResult({ data: null, error: { message: 'TypeError: Failed to fetch', code: '' } }).saveProgress('site-a', current, document()), /DB 저장에 실패/);
    const conflictMod = withResult({ data: null, error: null });
    await assert.rejects(conflictMod.saveProgress('site-a', current, document()), e => /다른 화면에서 변경/.test(e.message) && conflictMod.isProgressConflictError(e) && e.name === 'Error' && e.dbCode === undefined);
    const dupMod = withResult({ data: null, error: { code: '23505', message: 'duplicate key' } });
    await assert.rejects(dupMod.saveProgress('site-a', current, document()), e => /다른 화면에서 변경/.test(e.message) && dupMod.isProgressConflictError(e) && e.name === 'Error' && e.dbCode === undefined);
    // A failed save keeps the server's code and wording, so the 작업 기록 shows it as an error with its cause.
    const netMod = withResult({ data: null, error: { message: 'TypeError: Failed to fetch', code: '' } });
    await assert.rejects(netMod.saveProgress('site-a', current, document()), e => /연결 상태/.test(e.message) && !netMod.isProgressConflictError(e) && e.dbCode === 'DB' && /Failed to fetch/.test(e.dbDetail));
    await assert.rejects(withResult({ data: null, error: { code: '42501', message: 'new row violates row-level security policy' } }).saveProgress('site-a', current, document()), e => /서버가 이 저장을 받지 않았습니다.*\(오류 코드 42501\)/.test(e.message) && !/연결 상태/.test(e.message) && e.dbCode === '42501' && /row-level security/.test(e.dbDetail));
    assert.equal((await withResult({ data: { revision: 4 }, error: null }).saveProgress('site-a', current, document())).revision, 4);
  });
  const cloudStorage = load('lib/cloud-storage.ts');
  const structure = load('lib/progress-structure.ts', { './pouring-progress': model });
  const schedule = load('lib/progress-schedule.ts', { './pouring-progress': model, './date-only': load('lib/date-only.ts') });
  const rebaseMod = load('lib/progress-rebase.ts', { './cloud-storage': cloudStorage, './pouring-progress': model, './progress-structure': structure });
  await check('rebaseCellChanges merges non-overlapping cell edits and rejects overlap, rename, or deleted stages', () => {
    const base = document();
    const latest = structuredClone(base);
    latest.buildings[0].records.f3 = { date: '2026-08-15', status: 'done', color: '#FFC000' };
    const merged = rebaseMod.rebaseCellChanges(base, latest, ['b1:f1'], doc => {
      const b = doc.buildings.find(x => x.id === 'b1');
      b.records.f1 = { date: '2026-08-01', status: 'done', color: '#92D050', comparisonStage: schedule.previousStageId(b, 'f1') };
    });
    assert.ok(merged);
    assert.equal(merged.buildings[0].records.f1.date, '2026-08-01');
    assert.equal(merged.buildings[0].records.f3.date, '2026-08-15');
    // Same cell edited elsewhere -> reject
    const overlap = structuredClone(base);
    overlap.buildings[0].records.f2 = { date: '2026-08-09', status: 'done', color: '#284654' };
    assert.equal(rebaseMod.rebaseCellChanges(base, overlap, ['b1:f2'], () => {}), null);
    // Building renamed -> reject
    const renamedB = structuredClone(base); renamedB.buildings[0].name = '102동';
    assert.equal(rebaseMod.rebaseCellChanges(base, renamedB, ['b1:f1'], () => {}), null);
    // Stage renamed -> reject
    const renamedS = structuredClone(base); renamedS.buildings[0].stages.find(s => s.id === 'f1').name = '기준층';
    assert.equal(rebaseMod.rebaseCellChanges(base, renamedS, ['b1:f1'], () => {}), null);
    // Previous stage deleted in latest -> comparisonStage recomputed cleanly on latest without throwing
    const deletedPrev = structure.changeStage(base, 'b1', 'delete', 'f1');
    const mergedAfterDelete = rebaseMod.rebaseCellChanges(base, deletedPrev, ['b1:f3'], doc => {
      const b = doc.buildings.find(x => x.id === 'b1');
      b.records.f3 = { date: '2026-08-20', status: 'done', color: '#FFC000', comparisonStage: schedule.previousStageId(b, 'f3') };
    });
    assert.ok(mergedAfterDelete);
    assert.equal(mergedAfterDelete.buildings[0].records.f3.comparisonStage, 'f2');
    model.validateProgress(mergedAfterDelete);
  });
  await check('rebaseAddBuilding and rebaseAddStage safely merge additions and block duplicates or moved references', () => {
    const base = document();
    const latest = structuredClone(base);
    latest.buildings[0].records.f3 = { date: '2026-08-15', status: 'done', color: '#FFC000' };
    const newB = { id: 'b2', name: '102동', stages: model.presetStages(2, 1), records: {} };
    const addedB = rebaseMod.rebaseAddBuilding(latest, newB);
    assert.ok(addedB);
    assert.equal(addedB.buildings.length, 2);
    assert.equal(addedB.buildings[0].records.f3.date, '2026-08-15');
    // Duplicate building name -> reject
    assert.equal(rebaseMod.rebaseAddBuilding(addedB, { id: 'b3', name: '102', stages: model.presetStages(1, 0), records: {} }), null);
    // Add stage on unique name
    const addedS = rebaseMod.rebaseAddStage(base, latest, 'b1', 'new-s1', '4F', 'f3');
    assert.ok(addedS);
    assert.equal(addedS.stageId, 'new-s1');
    assert.ok(addedS.document.buildings[0].stages.some(s => s.id === 'new-s1' && s.name === '4F'));
    assert.equal(addedS.document.buildings[0].records.f3.date, '2026-08-15');
    // Another building concurrently added 4F -> join that shared row id
    const withB2 = structuredClone(base);
    withB2.buildings.push({ id: 'b2', name: '102동', stages: model.presetStages(3, 1), records: {} });
    const latestWithShared = structure.changeStage(withB2, 'b2', 'add', 'shared-f4', '4F', 'f3');
    const joined = rebaseMod.rebaseAddStage(withB2, latestWithShared, 'b1', 'fallback-f4', '4F', 'f3');
    assert.ok(joined);
    assert.equal(joined.stageId, 'shared-f4');
    assert.ok(joined.document.buildings[0].stages.some(s => s.id === 'shared-f4' && s.name === '4F'));
    // Expected join row disappeared in latest -> reject
    assert.equal(rebaseMod.rebaseAddStage(latestWithShared, withB2, 'b1', 'fallback-f4', '4F', 'f3'), null);
    // Duplicate stage in same building -> reject
    assert.equal(rebaseMod.rebaseAddStage(base, addedS.document, 'b1', 'new-s2', '4F', 'f3'), null);
    // Reference `above` stage deleted or renamed -> reject
    const deletedRef = structure.changeStage(base, 'b1', 'delete', 'f3');
    assert.equal(rebaseMod.rebaseAddStage(base, deletedRef, 'b1', 'new-s3', '4F', 'f3'), null);
    const renamedRef = structure.changeStage(base, 'b1', 'rename', 'f3', '최상층');
    assert.equal(rebaseMod.rebaseAddStage(base, renamedRef, 'b1', 'new-s4', '4F', 'f3'), null);
  });
  await check('saveProgressWithRebase retries at most once on conflict and preserves ProgressConflictError on rejection', async () => {
    const makeStore = (updates, selects) => {
      let updateCalls = 0, selectCalls = 0, savedPayloads = [];
      const mod = load('lib/progress-storage.ts', {
        './supabase': {
          supabase: {
            from() {
              let op = 'select', payload = null;
              const q = {
                update(v) { op = 'update'; payload = v; return q; },
                insert(v) { op = 'insert'; payload = v; return q; },
                eq() { return q; },
                select() { return q; },
                abortSignal() { return q; },
                single: async () => updates[updateCalls++] ?? { data: null, error: null },
                maybeSingle: async () => {
                  if (op === 'update') { savedPayloads.push(payload); return updates[updateCalls++] ?? { data: null, error: null }; }
                  return selects[selectCalls++] ?? { data: null, error: null };
                },
              };
              return q;
            },
          },
        },
        './pouring-progress': model, './request-timeout': requestTimeout, './cloud-storage': cloudStorage, './db-error': load('lib/db-error.ts'),
      });
      return { mod, stats: () => ({ updateCalls, selectCalls, savedPayloads }) };
    };
    const base = document();
    const latestDoc = structuredClone(base);
    latestDoc.buildings[0].records.f3 = { date: '2026-08-15', status: 'done', color: '#FFC000' };
    const ourDoc = structuredClone(base);
    ourDoc.buildings[0].records.f1 = { date: '2026-08-01', status: 'done', color: '#92D050' };
    const current = { document: base, revision: 3, mode: 'cloud' };
    // 1) Conflict -> fetch latest -> rebase -> 2nd save succeeds
    const ok = makeStore(
      [{ data: null, error: null }, { data: { revision: 5 }, error: null }],
      [{ data: { document: latestDoc, revision: 4 }, error: null }],
    );
    const res = await ok.mod.saveProgressWithRebase('site-a', current, ourDoc, (b, l) =>
      rebaseMod.rebaseCellChanges(b, l, ['b1:f1'], doc => {
        doc.buildings[0].records.f1 = { date: '2026-08-01', status: 'done', color: '#92D050' };
      }),
    );
    assert.equal(res.rebased, true);
    assert.equal(res.snapshot.revision, 5);
    assert.equal(res.snapshot.document.buildings[0].records.f1.date, '2026-08-01');
    assert.equal(res.snapshot.document.buildings[0].records.f3.date, '2026-08-15');
    assert.equal(ok.stats().updateCalls, 2);
    assert.equal(ok.stats().selectCalls, 1);
    // 2) Rebase returns null -> throws ProgressConflictError without 2nd update
    const rej = makeStore([{ data: null, error: null }], [{ data: { document: latestDoc, revision: 4 }, error: null }]);
    await assert.rejects(
      rej.mod.saveProgressWithRebase('site-a', current, ourDoc, () => null),
      e => rej.mod.isProgressConflictError(e) && e.name === 'Error' && e.dbCode === undefined,
    );
    assert.equal(rej.stats().updateCalls, 1);
    assert.equal(rej.stats().selectCalls, 1);
    // 3) 2nd save also conflicts -> stops after 1 retry
    const dbl = makeStore(
      [{ data: null, error: null }, { data: null, error: null }],
      [{ data: { document: latestDoc, revision: 4 }, error: null }],
    );
    await assert.rejects(
      dbl.mod.saveProgressWithRebase('site-a', current, ourDoc, (b, l) =>
        rebaseMod.rebaseCellChanges(b, l, ['b1:f1'], doc => {
          doc.buildings[0].records.f1 = { date: '2026-08-01', status: 'done', color: '#92D050' };
        }),
      ),
      e => dbl.mod.isProgressConflictError(e) && e.name === 'Error' && e.dbCode === undefined,
    );
    assert.equal(dbl.stats().updateCalls, 2);
    assert.equal(dbl.stats().selectCalls, 1);
    // 4) Excluded operation (no rebase callback) -> fails immediately without select
    const noRebase = makeStore([{ data: null, error: null }], []);
    await assert.rejects(
      noRebase.mod.saveProgressWithRebase('site-a', current, ourDoc),
      e => noRebase.mod.isProgressConflictError(e),
    );
    assert.equal(noRebase.stats().updateCalls, 1);
    assert.equal(noRebase.stats().selectCalls, 0);
  });
  await check('computeProgressRowSnapDelta snaps clipped first row under floating header to nearest row boundary', () => {
    // 잘린 높이가 행 높이(28px)의 절반 이하(10px)면 위로 올려 행 전체 노출(-10px)
    assert.equal(
      model.computeProgressRowSnapDelta(200, [{ top: 162, bottom: 190 }, { top: 190, bottom: 218 }, { top: 218, bottom: 246 }]),
      -10,
    );
    // 잘린 높이가 행 높이(28px)의 절반 초과(20px)면 다음 행 상단에 맞춤(+8px)
    assert.equal(
      model.computeProgressRowSnapDelta(200, [{ top: 180, bottom: 208 }, { top: 208, bottom: 236 }]),
      8,
    );
    // 페이지 바닥에 닿아 아래 여유가 부족하면(+8px > 2px) 위 경계로 올려 행 전체 노출(-20px)
    assert.equal(
      model.computeProgressRowSnapDelta(200, [{ top: 180, bottom: 208 }, { top: 208, bottom: 236 }], 2),
      -20,
    );
    // 이미 정수 행 경계에 맞으면 0
    assert.equal(
      model.computeProgressRowSnapDelta(200, [{ top: 172, bottom: 200 }, { top: 200, bottom: 228 }]),
      0,
    );
    assert.equal(model.computeProgressRowSnapDelta(200, []), 0);
  });
  await check('loadProgress throws ProgressMismatchError only for server/local divergence guards while keeping corrupt data as plain error', async () => {
    const cloud = load('lib/cloud-storage.ts');
    const timeout = load('lib/request-timeout.ts');
    const dbErrMod = load('lib/db-error.ts');
    const makeLoadMod = serverDoc => load('lib/progress-storage.ts', {
      './supabase': {
        supabase: {
          from() {
            return {
              select() { return this; },
              eq() { return this; },
              abortSignal() { return this; },
              maybeSingle: async () => ({ data: serverDoc ? { document: serverDoc, revision: 2 } : null, error: null }),
            };
          },
        },
      },
      './pouring-progress': model,
      './cloud-storage': cloud,
      './request-timeout': timeout,
      './db-error': dbErrMod,
    });

    const localDoc = document();
    const serverDoc = document();
    serverDoc.buildings[0].records.f2.date = '2026-09-09';
    const dataKey = 'cp_pouring_progress_v1:site-m';
    const markerKey = 'cp_progress_cloud_import:site-m';
    const mod = makeLoadMod(serverDoc);

    try {
      // 1) 마커 없이 서버·브라우저 불일치 -> ProgressMismatchError (name === 'Error', isProgressMismatch === true)
      entries.delete(markerKey);
      entries.set(dataKey, JSON.stringify({ document: localDoc, revision: 1 }));
      await assert.rejects(
        mod.loadProgress('site-m', true),
        e => /서로 다른 타설현황/.test(e.message) && mod.isProgressMismatchError(e) && e.name === 'Error' && e.dbCode === undefined,
      );

      // 2) 마커 이후 로컬 변경 -> ProgressMismatchError
      entries.set(markerKey, cloud.canonical(serverDoc));
      await assert.rejects(
        mod.loadProgress('site-m', true),
        e => /브라우저 자료가 변경/.test(e.message) && mod.isProgressMismatchError(e) && e.name === 'Error' && e.dbCode === undefined,
      );

      // 3) 로컬 저장 형식 손상(revision: 0) -> ProgressMismatchError가 아니어야 함 (error 유지)
      entries.delete(markerKey);
      entries.set(dataKey, JSON.stringify({ document: localDoc, revision: 0 }));
      await assert.rejects(
        mod.loadProgress('site-m', true),
        e => /저장 형식/.test(e.message) && !mod.isProgressMismatchError(e),
      );
    } finally {
      entries.delete(dataKey);
      entries.delete(markerKey);
    }
  });
  console.log(`${count} checks passed; no network calls.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
