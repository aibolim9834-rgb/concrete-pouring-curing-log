// 3D 타설현황 데이터 매칭·폴백·타임라인·KPI 순수 로직 검증 (no WebGL/network).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.join(__dirname, '..');
function load(file, extras = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require(id) {
      if (id in extras) return extras[id];
      throw new Error(`Unexpected dependency ${id}`);
    },
    Error, Date, Math, JSON, Set, Map, Array, Number, Object, String, Boolean, RegExp, Infinity,
  });
  return mod.exports;
}

const model = load('lib/pouring-progress.ts');
const p3d = load('lib/progress-3d.ts', { './pouring-progress': model });

let count = 0;
function check(name, run) {
  run();
  count++;
  console.log(`PASS ${name}`);
}

check('validates all official site CAD JSON files in public/site-3d and rejects malformed payloads', () => {
  const dir = path.join(root, 'public/site-3d');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  assert(files.length >= 10, `expected >= 10 site CAD JSONs, got ${files.length}`);
  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const layout = p3d.validateSite3DLayout(raw);
    assert(layout !== null, `invalid layout in ${file}`);
    assert.equal(`${layout.siteId}.json`, file, `filename mismatch for ${file}`);
    assert(layout.buildings.length > 0, `empty buildings in ${file}`);
    assert(layout.siteBoundary.length >= 3, `invalid siteBoundary in ${file}`);
  }
  const godeok = p3d.validateSite3DLayout(
    JSON.parse(fs.readFileSync(path.join(dir, '1e51ea86-5e2b-4c4c-976a-f4f36eae7468.json'), 'utf8')),
  );
  assert.equal(godeok.buildings.length, 12);
  assert(godeok.basementBoundary && godeok.basementBoundary.length >= 20);
  assert.equal(p3d.validateSite3DLayout(null), null);
  assert.equal(p3d.validateSite3DLayout({ version: 2 }), null);
  assert.equal(p3d.validateSite3DLayout({ version: 1, siteId: 'x', siteBoundary: [[0, 0]], buildings: [] }), null);
});

check('matches DB building names (with type/unit suffixes) to CAD shapes and separates context buildings', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(root, 'public/site-3d/1e51ea86-5e2b-4c4c-976a-f4f36eae7468.json'), 'utf8'));
  const layout = p3d.validateSite3DLayout(raw);
  const stages = [
    { id: 'b1', name: 'B1F', order: -1 },
    { id: 'f1', name: '1F', order: 1 },
    { id: 'f2', name: '2F', order: 2 },
  ];
  const dbBuildings = [
    { id: 'd1', name: '101동(4type) 91세대', stages, records: { b1: { date: '2026-10-10', status: 'done', color: '#8CCF7E' } } },
    { id: 'd2', name: '102동 (7type) 80세대', stages, records: {} },
    { id: 'd3', name: '103동 (6type) 144세대', stages, records: {} },
    { id: 'd4', name: '104동 (6type) 149세대', stages, records: {} },
    { id: 'd5', name: '111동 (6type) 137세대', stages, records: {} },
    { id: 'd6', name: '112동 (8type) 88세대', stages, records: {} },
  ];
  const scene = p3d.resolve3DScene(dbBuildings, layout, '2026-12-14');
  assert.equal(scene.hasCadLayout, true);
  assert.equal(scene.buildings.length, 6);
  assert(scene.buildings.every(b => b.matchedFromCad));
  assert.equal(scene.contextBuildings.length, 6);
});

check('falls back cleanly to architectural grid for sites without CAD JSON and flags horizontal parking zones', () => {
  const towerStages = Array.from({ length: 20 }, (_, i) => ({ id: `f${i + 1}`, name: `${i + 1}F`, order: i + 1 }));
  const parkStages = [{ id: 'b2', name: 'B2F', order: -2 }, { id: 'b1', name: 'B1F', order: -1 }, { id: 'f1', name: '1F', order: 1 }];
  const scene = p3d.resolve3DScene(
    [
      { id: 'a', name: '아파트동', stages: towerStages, records: { f1: { date: '2026-11-01', status: 'done', color: '#B6E6FF' } } },
      { id: 'p', name: '주차장 A구간', stages: parkStages, records: {} },
    ],
    null,
    '2026-12-14',
  );
  assert.equal(scene.hasCadLayout, false);
  assert.equal(scene.buildings.length, 2);
  assert.equal(scene.buildings[0].isHorizontalZone, false);
  assert.equal(scene.buildings[1].isHorizontalZone, true);
  assert.equal(scene.siteBoundary.length, 4);
});

check('builds actual/simulated timelines, computes KPIs, and calculates pour schedule variance', () => {
  const stages = [
    { id: 'f1', name: '1F', order: 1 },
    { id: 'f2', name: '2F', order: 2 },
    { id: 'ph1', name: 'PH1', order: 1001 },
  ];
  const scene = p3d.resolve3DScene(
    [{
      id: 'b1',
      name: '101동',
      stages,
      records: {
        f1: { date: '2026-11-01', plannedDate: '2026-11-04', status: 'done', color: '#8CCF7E' },
      },
    }],
    null,
    '2026-12-14',
  );
  const actualTl = p3d.build3DTimeline(scene.buildings, 'actual', '2026-12-14');
  const simTl = p3d.build3DTimeline(scene.buildings, 'sim', '2026-12-14');
  assert.deepEqual(Array.from(actualTl), ['2026-11-01']);
  assert(simTl.length > 1);
  assert.equal(p3d.compute3DKpi(scene.buildings, '2026-11-01', 'actual').done, 1);
  assert.equal(p3d.compute3DKpi(scene.buildings, simTl[simTl.length - 1], 'sim').done, 3);
  assert.equal(p3d.compute3DKpi(scene.buildings, simTl[simTl.length - 1], 'sim').percent, 100);
  assert.equal(p3d.diffPourDays('2026-11-01', '2026-11-04'), -3);
  assert.equal(p3d.diffPourDays('2026-11-06', '2026-11-04'), 2);
});

console.log(`${count} 3D progress checks passed; no WebGL or network calls.`);
