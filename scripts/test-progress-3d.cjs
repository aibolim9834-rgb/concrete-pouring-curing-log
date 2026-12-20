// 3D 타설현황 데이터 매칭·폴백·타임라인·KPI 순수 로직 검증 (no WebGL/network).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.join(__dirname, '..');
function load(file, extras = {}, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(code, {
    module: mod,
    exports: mod.exports,
    require(id) {
      if (id in extras) return extras[id];
      if (id.startsWith('.')) {
        const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), id)) + '.ts';
        return load(resolved, extras, globals);
      }
      throw new Error(`Unexpected dependency ${id}`);
    },
    Error, Date, Math, JSON, Set, Map, Array, Number, Object, String, Boolean, RegExp, Infinity,
    Promise, encodeURIComponent, ArrayBuffer, Uint8Array, atob,
    ...globals,
  });
  return mod.exports;
}

const model = load('lib/pouring-progress.ts');
const p3d = load('lib/progress-3d.ts', { './pouring-progress': model });

let count = 0;
async function check(name, run) {
  await run();
  count++;
  console.log(`PASS ${name}`);
}

async function main() {
await check('validates all official site CAD JSON files in public/site-3d and rejects malformed payloads', () => {
  const dir = path.join(root, 'public/site-3d');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  assert(files.length >= 10, `expected >= 10 site CAD JSONs, got ${files.length}`);
  const fileSiteIds = files.map(f => f.replace(/\.json$/, ''));
  assert.deepEqual(Array.from(p3d.CAD_SITE_IDS).sort(), fileSiteIds, 'CAD_SITE_IDS must match public/site-3d/*.json');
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
  const tangjeong = p3d.validateSite3DLayout(
    JSON.parse(fs.readFileSync(path.join(dir, '90b8a0f8-674e-4b68-9f79-ca06b6fd7bc2.json'), 'utf8')),
  );
  assert.equal(tangjeong.buildings.length, 6);
  assert(tangjeong.basementBoundary && tangjeong.basementBoundary.length >= 20);
  assert(tangjeong.amenities && tangjeong.amenities.length >= 5);
  const gyosan = p3d.validateSite3DLayout(
    JSON.parse(fs.readFileSync(path.join(dir, 'e2b64a54-5b36-4c88-aff8-9f9cae65dcab.json'), 'utf8')),
  );
  assert.equal(gyosan.buildings.length, 10);
  assert.equal(gyosan.siteBoundary.length, 8);
  assert(gyosan.basementBoundary && gyosan.basementBoundary.length >= 20);
  for (const b of gyosan.buildings) {
    assert(b.polygon.length >= 14, `하남교산 ${b.dong}은 전체 주동 외곽선(14점 이상)이어야 한다`);
    let gArea = 0;
    for (let i = 0, j = b.polygon.length - 1; i < b.polygon.length; j = i++) {
      gArea += (b.polygon[j][0] + b.polygon[i][0]) * (b.polygon[j][1] - b.polygon[i][1]);
    }
    const roofArea = Math.abs(gArea) * 0.5;
    assert(roofArea >= 450, `하남교산 ${b.dong} 면적이 450m2 이상이어야 한다: ${roofArea.toFixed(1)}`);
    if (b.penthousePolygons) {
      let phSum = 0;
      for (const ph of b.penthousePolygons) {
        let pA = 0;
        for (let i = 0, j = ph.length - 1; i < ph.length; j = i++) {
          pA += (ph[j][0] + ph[i][0]) * (ph[j][1] - ph[i][1]);
        }
        phSum += Math.abs(pA) * 0.5;
      }
      assert(phSum / roofArea <= 0.32, `하남교산 ${b.dong} 옥탑 합계 면적 비율이 32% 이하여야 한다: ${(phSum / roofArea * 100).toFixed(1)}%`);
    }
  }
  for (const [bFile, bLabel] of [
    ['1e228e5d-a69d-43d1-8193-13bcdaca3f09.json', '평택역 센트럴시티'],
    ['8b27a12b-baf8-48f8-8663-d8b00339b8b9.json', '의왕역 SK'],
    ['95b5a74c-0d18-447f-b4b8-f41791bf0cc1.json', '평촌 자이 퍼스니티'],
  ]) {
    const lay = p3d.validateSite3DLayout(JSON.parse(fs.readFileSync(path.join(dir, bFile), 'utf8')));
    assert(lay && lay.basementBoundary && lay.basementBoundary.length >= 15, `${bLabel} basementBoundary가 15점 이상이어야 한다`);
  }
  const pyeongtaek = p3d.validateSite3DLayout(
    JSON.parse(fs.readFileSync(path.join(dir, '1e228e5d-a69d-43d1-8193-13bcdaca3f09.json'), 'utf8')),
  );
  for (const [dongName, minArea] of [['102동', 700], ['103동', 700], ['104동', 700], ['105동', 700], ['108동', 800], ['110동', 600], ['111동', 600], ['112동', 600]]) {
    const b = pyeongtaek.buildings.find(item => item.dong === dongName);
    assert(b && b.polygon.length >= 30, `평택역 ${dongName}은 전체 주동 외곽선(30점 이상)이어야 한다`);
    let bArea = 0;
    for (let i = 0, j = b.polygon.length - 1; i < b.polygon.length; j = i++) {
      bArea += (b.polygon[j][0] + b.polygon[i][0]) * (b.polygon[j][1] - b.polygon[i][1]);
    }
    assert(Math.abs(bArea) * 0.5 >= minArea, `평택역 ${dongName} 면적이 ${minArea}m2 이상이어야 한다: ${(Math.abs(bArea) * 0.5).toFixed(1)}`);
  }
  assert.equal(p3d.validateSite3DLayout(null), null);
  assert.equal(p3d.validateSite3DLayout({ version: 2 }), null);
  assert.equal(p3d.validateSite3DLayout({ version: 1, siteId: 'x', siteBoundary: [[0, 0]], buildings: [] }), null);
});

await check('matches DB building names (with type/unit suffixes) to CAD shapes and separates context buildings', () => {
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
  assert.equal(scene.buildings[0].label, '101동(4type) 91세대');
  assert.equal(scene.buildings[0].pinLabel, '101동');
  assert.equal(p3d.compact3DBuildingLabel('전산동(본관) 12세대'), '전산동');
  assert.equal(p3d.compute3DKpi(scene.buildings, '2026-12-14', 'actual').topLabel, '101동 B1F');
  assert.equal(scene.contextBuildings.length, 6);
});

await check('falls back cleanly to architectural grid for sites without CAD JSON and flags horizontal parking zones', () => {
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

await check('builds actual/simulated timelines, computes KPIs, and calculates pour schedule variance', () => {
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
  // Detects basement-only progress so underground x-ray opens automatically on initial sites
  assert.equal(p3d.hasOnlyBasementPours([{
    id: 'b1',
    name: '101동',
    stages: [{ id: 'bl', name: '버림', order: -102 }, { id: 'f1', name: '1F', order: 1 }],
    records: { bl: { date: '2026-11-13', status: 'done' } },
  }], '2026-12-15'), true);
  assert.equal(p3d.hasOnlyBasementPours([{
    id: 'b1',
    name: '101동',
    stages: [{ id: 'bl', name: '버림', order: -102 }, { id: 'f1', name: '1F', order: 1 }],
    records: { bl: { date: '2026-11-13', status: 'done' }, f1: { date: '2026-12-01', status: 'done' } },
  }], '2026-12-15'), false);
  assert.equal(p3d.hasOnlyBasementPours([{
    id: 'b1',
    name: '101동',
    stages: [{ id: 'bl', name: '버림', order: -102 }, { id: 'f1', name: '1F', order: 1 }],
    records: {},
  }], '2026-12-15'), false);
});

await check('skips fetch for unregistered sites, caches CAD layouts, coalesces in-flight requests, and retries transient errors', async () => {
  const samplePayload = JSON.parse(
    fs.readFileSync(path.join(root, 'public/site-3d/1e51ea86-5e2b-4c4c-976a-f4f36eae7468.json'), 'utf8'),
  );
  const okId = '1e51ea86-5e2b-4c4c-976a-f4f36eae7468';
  const missing404Id = '049a3f6b-bdbc-477e-8908-fc58ecaa55cb';
  const flakyId = '2e8810f2-1f3e-490f-9812-86e8fa0a9962';
  const unregisteredId = '00000000-0000-4000-8000-000000000000';
  const calls = [];
  let failOnce = true;
  let releasePending;
  const pendingGate = new Promise(resolve => { releasePending = resolve; });

  const mockFetch = async url => {
    calls.push(url);
    if (url.includes(okId)) {
      await pendingGate;
      return { ok: true, status: 200, json: async () => samplePayload };
    }
    if (url.includes(missing404Id)) {
      return { ok: false, status: 404, json: async () => ({}) };
    }
    if (url.includes(flakyId)) {
      if (failOnce) {
        failOnce = false;
        throw new Error('network down');
      }
      return { ok: true, status: 200, json: async () => samplePayload };
    }
    return { ok: false, status: 500, json: async () => ({}) };
  };

  const cachedP3d = load('lib/progress-3d.ts', { './pouring-progress': model }, { fetch: mockFetch });
  cachedP3d.clearSite3DLayoutCache();

  // Unregistered site immediately resolves to null with zero fetch calls (no 404 console error)
  assert.equal(cachedP3d.hasSite3DCadLayout(unregisteredId), false);
  assert.equal(cachedP3d.getCachedSite3DLayout(unregisteredId), null);
  cachedP3d.prefetchSite3DLayout(unregisteredId);
  assert.equal(await cachedP3d.loadSite3DLayout(unregisteredId), null);
  assert.equal(calls.length, 0);

  assert.equal(cachedP3d.getCachedSite3DLayout(okId), undefined);

  // Concurrent loads + prefetch coalesce into a single fetch
  const p1 = cachedP3d.loadSite3DLayout(okId);
  const p2 = cachedP3d.loadSite3DLayout(okId);
  cachedP3d.prefetchSite3DLayout(okId);
  assert.equal(calls.length, 1);
  releasePending();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert(r1 && r1.siteId === samplePayload.siteId);
  assert.equal(r1, r2);
  assert.equal(cachedP3d.getCachedSite3DLayout(okId), r1);

  // Subsequent load & prefetch hit memory cache without calling fetch
  const r3 = await cachedP3d.loadSite3DLayout(okId);
  cachedP3d.prefetchSite3DLayout(okId);
  assert.equal(r3, r1);
  assert.equal(calls.length, 1);

  // Unexpected 404 on a registered ID is cached as null
  assert.equal(await cachedP3d.loadSite3DLayout(missing404Id), null);
  assert.equal(cachedP3d.getCachedSite3DLayout(missing404Id), null);
  assert.equal(await cachedP3d.loadSite3DLayout(missing404Id), null);
  assert.equal(calls.filter(u => u.includes(missing404Id)).length, 1);

  // Transient network failure is not cached, allowing retry to succeed
  assert.equal(await cachedP3d.loadSite3DLayout(flakyId), null);
  assert.equal(cachedP3d.getCachedSite3DLayout(flakyId), undefined);
  const retried = await cachedP3d.loadSite3DLayout(flakyId);
  assert(retried && retried.siteId === samplePayload.siteId);
  assert.equal(calls.filter(u => u.includes(flakyId)).length, 2);
});

await check('resolves PNG dong label collisions without overlap and builds theme-accurate PNG legends', () => {
  const boxes = p3d.resolvePngLabelBoxes(
    [
      { text: '201동', sub: '26F · 90%', done: false, context: false, ax: 400, ay: 300, z: 0.2, bw: 90, bh: 38 },
      { text: '202동', sub: '24F · 82%', done: false, context: false, ax: 410, ay: 295, z: 0.4, bw: 90, bh: 38 },
      { text: '203동', sub: '22F · 78%', done: false, context: false, ax: 12, ay: 28, z: 0.5, bw: 90, bh: 38 },
    ],
    1440,
    810,
    1,
    16,
  );
  assert.equal(boxes.length, 3);
  const front = boxes.find(b => b.text === '201동');
  const back = boxes.find(b => b.text === '202동');
  const edge = boxes.find(b => b.text === '203동');
  assert(front && back && edge);
  assert(back.by <= front.by - front.bh, 'back label should shift above overlapping front label');
  assert(edge.bx >= edge.bw * 0.5 + 14, 'edge label should clamp inside left margin');
  assert(edge.by >= 16 + edge.bh, 'edge label should clamp inside top safe area');

  const darkLegend = p3d.buildPngLegendItems('dark', []);
  assert.equal(darkLegend.length, 3);
  assert.equal(darkLegend[1].color, '#D6D9E0');
  assert.equal(darkLegend[2].glass, true);

  const lightLegend = p3d.buildPngLegendItems('maquette', []);
  assert.equal(lightLegend[1].color, '#EFECE4');

  const monthLegend = p3d.buildPngLegendItems('month', [['2026-11', '#F9A8D4'], ['2026-12', '#EA580C']]);
  assert.deepEqual(
    Array.from(monthLegend, i => i.label),
    ['26.11월', '26.12월', '미타설'],
  );
  assert.equal(monthLegend[0].color, '#F9A8D4');
  assert.equal(p3d.buildPngLegendItems('month', []).length, 3);

  assert.equal(p3d.compute3DCompassDegrees(0, 120), 0);
  assert.equal(p3d.compute3DCompassDegrees(120, 0), 90);
  assert.equal(p3d.compute3DCompassDegrees(0, -120), 180);
  assert.equal(p3d.compute3DCompassDegrees(-120, 0), -90);
  assert.equal(p3d.compute3DCompassDegrees(0, 0), 0);
  assert.equal(p3d.compute3DCompassDegrees(1, 100), 0.6);

  // 프레임률 독립 감쇠: 120Hz 두 프레임 누적 감쇠는 60Hz 한 프레임 감쇠와 동일해야 한다.
  const damp60 = p3d.computeOrbitDampingFactor(1 / 60);
  const damp120 = p3d.computeOrbitDampingFactor(1 / 120);
  assert(Math.abs(Math.pow(1 - damp120, 2) - (1 - damp60)) < 1e-12, '120Hz two-frame decay must match 60Hz one-frame decay');
  assert(damp60 > 0.03 && damp60 < 0.06, '60Hz damping must stay silky and smooth');
  assert.equal(p3d.computeOrbitDampingFactor(0), damp60);
  assert.equal(p3d.computeOrbitDampingFactor(1), p3d.computeOrbitDampingFactor(0.05));

  // 휠 확대·축소 감속: 120Hz 두 프레임 누적 이동량은 60Hz 한 프레임과 동일해야 하며, epsilon 이하는 즉시 종료된다.
  const z60 = p3d.computeWheelZoomStep(0.175, 1 / 60);
  const z120a = p3d.computeWheelZoomStep(0.175, 1 / 120);
  const z120b = p3d.computeWheelZoomStep(z120a.nextRemaining, 1 / 120);
  assert(Math.abs((z120a.step + z120b.step) - z60.step) < 1e-12, '120Hz two-frame zoom must match 60Hz one-frame zoom');
  assert(z60.step > 0.02 && z60.step < 0.032, '60Hz single zoom frame must stay responsive and smooth');
  const zTiny = p3d.computeWheelZoomStep(0.0002, 1 / 60);
  assert.equal(zTiny.nextRemaining, 0);
  assert.equal(zTiny.step, 0.0002);

  // 반대 방향 휠 입력은 직전 잔여 관성을 상쇄시키지 않고 즉시 새 방향으로 전환해야 한다.
  assert(Math.abs(p3d.accumulateWheelZoomRemaining(-0.4, -0.2, 1.4) - (-0.6)) < 1e-12);
  assert.equal(p3d.accumulateWheelZoomRemaining(-1.2, -0.5, 1.4), -1.4);
  assert.equal(p3d.accumulateWheelZoomRemaining(-0.6, 0.2, 1.4), 0.2);
  assert.equal(p3d.accumulateWheelZoomRemaining(0.5, -0.175, 1.4), -0.175);

  // 구면 원호 보간: 180도 반대편에서 정북 정렬 시 건물 중앙(반경 0)을 관통하지 않고 외곽 원호를 유지해야 한다.
  const halfArc = p3d.interpolateOrbitArc([0, 100, -200], [0, 20, 0], [0, 100, 200], [0, 20, 0], 0.5);
  const halfRadius = Math.hypot(halfArc.pos[0], halfArc.pos[1] - 20, halfArc.pos[2]);
  const startRadius = Math.hypot(0, 80, -200);
  assert(Math.abs(halfRadius - startRadius) < 1e-6, '180-degree arc must preserve orbit radius');
  // 최단 각도 경로: +170°와 -170° 사이는 0° 쪽이 아니라 ±180° 쪽으로 20°만 이동해야 한다.
  const deg = (a) => (a * Math.PI) / 180;
  const wrapMid = p3d.interpolateOrbitArc(
    [Math.sin(deg(170)) * 100, 50, Math.cos(deg(170)) * 100],
    [0, 0, 0],
    [Math.sin(deg(-170)) * 100, 50, Math.cos(deg(-170)) * 100],
    [0, 0, 0],
    0.5,
  );
  assert(wrapMid.pos[2] < -90, 'shortest arc across +-180deg must stay on the -Z side');

  // 세로 모바일 원거리 카메라·밝은 테마에서도 건물 최원단(camDist + span/2)보다 안개 시작 거리가 멀어야 한다.
  const pcDarkFog = p3d.compute3DFogRange(420, 305, true);
  const mobileLightFog = p3d.compute3DFogRange(900, 305, false);
  assert(pcDarkFog.near > 420 + 305 * 0.5, 'PC dark fog near must sit behind buildings');
  assert(pcDarkFog.far > pcDarkFog.near * 2, 'PC dark fog far must fade cleanly past near');
  assert(mobileLightFog.near > 900 + 305 * 0.5, 'Mobile light fog near must stay behind distant buildings');
  assert(mobileLightFog.near > pcDarkFog.near, 'Longer mobile camera distance must push fog farther out');
  const lightSameDist = p3d.compute3DFogRange(420, 305, false);
  assert(lightSameDist.near > pcDarkFog.near, 'Light themes must start fog farther than dark theme');

  // Portrait camera scale keeps PC unchanged (1.0) and backs off on narrow portrait screens so buildings stay in view
  assert.equal(p3d.computePortraitCameraScale(1440, 900), 1);
  assert.equal(p3d.computePortraitCameraScale(1280, 900), 1);
  assert(p3d.computePortraitCameraScale(390, 844) > 2.7 && p3d.computePortraitCameraScale(390, 844) <= 2.85);
  assert.equal(p3d.computePortraitCameraScale(320, 900), 2.85);

  assert.equal(p3d.resolve3DShortcutAction({ key: 'Escape' }), 'close');
  assert.equal(p3d.resolve3DShortcutAction({ key: ' ', code: 'Space' }), 'togglePlay');
  assert.equal(p3d.resolve3DShortcutAction({ key: 'ArrowLeft' }), 'stepPrev');
  assert.equal(p3d.resolve3DShortcutAction({ key: 'ArrowRight' }), 'stepNext');
  assert.equal(p3d.resolve3DShortcutAction({ key: 'n' }), 'alignNorth');
  assert.equal(p3d.resolve3DShortcutAction({ key: 'N' }), 'alignNorth');
  // 한글 입력 모드(ㅜ + KeyN)에서도 정북 정렬이 동작하고, Space·N 길게 누름(repeat)은 무시하되 방향키 반복은 허용한다.
  assert.equal(p3d.resolve3DShortcutAction({ key: 'ㅜ', code: 'KeyN' }), 'alignNorth');
  assert.equal(p3d.resolve3DShortcutAction({ key: ' ', code: 'Space', repeat: true }), null);
  assert.equal(p3d.resolve3DShortcutAction({ key: 'n', code: 'KeyN', repeat: true }), null);
  assert.equal(p3d.resolve3DShortcutAction({ key: 'ArrowLeft', repeat: true }), 'stepPrev');
  assert.equal(p3d.resolve3DShortcutAction({ key: 'ArrowRight', repeat: true }), 'stepNext');
  assert.equal(p3d.resolve3DShortcutAction({ key: 'ArrowLeft', targetTag: 'INPUT', targetType: 'range' }), 'stepPrev');
  assert.equal(p3d.resolve3DShortcutAction({ key: 'ArrowLeft', targetTag: 'INPUT', targetType: 'text' }), null);
  assert.equal(p3d.resolve3DShortcutAction({ key: 'Escape', targetTag: 'INPUT', targetType: 'text' }), 'close');
  assert.equal(p3d.resolve3DShortcutAction({ key: ' ', code: 'Space', ctrlKey: true }), null);
  assert.equal(p3d.resolve3DShortcutAction({ key: 'n', isComposing: true }), null);
  // 버튼에 키보드 포커스(:focus-visible)가 있을 때만 Space를 버튼 클릭에 양보하고, 마우스 클릭 직후나 다른 단축키는 유지한다.
  assert.equal(p3d.resolve3DShortcutAction({ key: ' ', code: 'Space', targetTag: 'BUTTON', targetFocusVisible: true }), null);
  assert.equal(p3d.resolve3DShortcutAction({ key: ' ', code: 'Space', targetTag: 'BUTTON', targetFocusVisible: false }), 'togglePlay');
  assert.equal(p3d.resolve3DShortcutAction({ key: 'ArrowLeft', targetTag: 'BUTTON', targetFocusVisible: true }), 'stepPrev');
  assert.equal(p3d.resolve3DShortcutAction({ key: 'n', targetTag: 'BUTTON', targetFocusVisible: true }), 'alignNorth');

  // 지하 투시 해제 시 지상 카메라 보정 계산 검증
  const defaultMaxPolar = Math.PI / 2 - 0.04;
  assert.equal(p3d.computeXrayExitPose([0, 120, 140], [0, 20, 0], defaultMaxPolar, 4), null);
  const restoredFromBelow = p3d.computeXrayExitPose([0, -30, 100], [0, 0, 0], defaultMaxPolar, 4);
  assert(restoredFromBelow !== null, 'below-ground camera must restore above ground');
  assert.equal(restoredFromBelow.target[1], 0);
  assert(restoredFromBelow.pos[1] >= 4, 'restored camera must sit at or above minCamY');
  assert(Math.abs(Math.hypot(restoredFromBelow.pos[0], restoredFromBelow.pos[1], restoredFromBelow.pos[2]) - Math.hypot(0, -30, 100)) < 1e-4);
  assert(restoredFromBelow.pos[2] > 0, 'azimuth direction should be preserved');
  const restoredTarget = p3d.computeXrayExitPose([10, -4, 70], [10, -8, 20], defaultMaxPolar, 4);
  assert(restoredTarget !== null && restoredTarget.target[1] === 0 && restoredTarget.pos[1] >= 4);

  // 패닝 타깃 클램프: 단지 외곽 반경과 지반·상공 높이 범위를 벗어나지 않도록 제한한다.
  const clampedPan = p3d.clampOrbitTarget([310, -25, 400], 10, 0, 150, 0, 110);
  assert(Math.abs(Math.hypot(clampedPan[0] - 10, clampedPan[2]) - 150) < 1e-6, 'horizontal pan must clamp to maxRadius');
  assert.equal(clampedPan[1], 0, 'normal mode pan must not go below ground');
  assert.equal(p3d.clampOrbitTarget([10, 180, 0], 10, 0, 150, 0, 110)[1], 110, 'pan Y must clamp to maxY');
  assert.equal(p3d.clampOrbitTarget([10, -12, 0], 10, 0, 150, -20, 110)[1], -12, 'xray mode allows underground pan down to minY');

  // 전 현장 자동 최적 정면샷: 동서 일렬 배치는 남쪽 정면 저고도각, 남쪽 인접 동 차단 시 반대편 우회, 세로 화면은 거리 확대.
  const rectPoly = (cx, cy, w, d) => [
    [cx - w / 2, cy - d / 2],
    [cx + w / 2, cy - d / 2],
    [cx + w / 2, cy + d / 2],
    [cx - w / 2, cy + d / 2],
  ];
  const rowBuildings = [
    { cx: -60, cy: 0, polygon: rectPoly(-60, 0, 30, 14), height: 75 },
    { cx: 0, cy: 0, polygon: rectPoly(0, 0, 30, 14), height: 85 },
    { cx: 60, cy: 0, polygon: rectPoly(60, 0, 30, 14), height: 70 },
  ];
  const rowPosePc = p3d.computeOptimalFrontCameraPose(rowBuildings, [], 0, 0, 160, 85, 1440, 900);
  assert(rowPosePc.pos[2] > 100, 'east-west row should face from south (+Z) toward buildings');
  const rowDistPc = Math.hypot(rowPosePc.pos[0] - rowPosePc.target[0], rowPosePc.pos[1] - rowPosePc.target[1], rowPosePc.pos[2] - rowPosePc.target[2]);
  const rowElevDeg = (Math.asin((rowPosePc.pos[1] - rowPosePc.target[1]) / rowDistPc) * 180) / Math.PI;
  assert(rowElevDeg >= 10 && rowElevDeg <= 18, 'front elevation angle should stay in low architectural range');

  const southBlocked = [
    { cx: -50, cy: -55 },
    { cx: 0, cy: -55 },
    { cx: 50, cy: -55 },
  ];
  const unblockedPose = p3d.computeOptimalFrontCameraPose(rowBuildings, southBlocked, 0, 0, 160, 85, 1440, 900);
  assert(unblockedPose.pos[2] < -100, 'front view must avoid foreground context buildings blocking the south side');

  const rowPoseMobile = p3d.computeOptimalFrontCameraPose(rowBuildings, [], 0, 0, 160, 85, 390, 844);
  const rowDistMobile = Math.hypot(rowPoseMobile.pos[0] - rowPoseMobile.target[0], rowPoseMobile.pos[1] - rowPoseMobile.target[1], rowPoseMobile.pos[2] - rowPoseMobile.target[2]);
  assert(rowDistMobile > rowDistPc * 1.35, 'narrow mobile portrait must pull back so all buildings stay framed');

  // 단지 평면 직교 프러스텀: 화면 비율 유지 및 인접 동 포함 여부에 따른 중심·폭 확장 검증.
  const planPc = p3d.computePlanOrthoFrustum(
    rectPoly(0, 0, 100, 80),
    [{ polygon: rectPoly(-20, 0, 20, 20) }],
    [{ polygon: rectPoly(140, 0, 30, 30) }],
    false,
    1440,
    900,
  );
  assert(Math.abs((planPc.halfW / planPc.halfH) - (1440 / 900)) < 1e-6, 'ortho frustum must match viewport aspect ratio');
  assert(Math.abs(planPc.cx) < 1e-6 && Math.abs(planPc.cz) < 1e-6, 'without context, center matches site boundary');
  const planWithCtx = p3d.computePlanOrthoFrustum(
    rectPoly(0, 0, 100, 80),
    [{ polygon: rectPoly(-20, 0, 20, 20) }],
    [{ polygon: rectPoly(140, 0, 30, 30) }],
    true,
    1440,
    900,
  );
  assert(planWithCtx.halfW > planPc.halfW, 'including distant context buildings expands plan frustum');
  assert(planWithCtx.cx > 20, 'including east context shifts plan center east');

  // 100% completed building highlight suppression (removes orange recent tint & active cap)
  const inProgressRecent = p3d.resolve3DFloorHighlight(true, 100, 110, true, false);
  assert.equal(inProgressRecent.isRecent, true);
  assert.equal(inProgressRecent.isActiveCap, true);
  const inProgressOldTop = p3d.resolve3DFloorHighlight(true, 70, 110, true, false);
  assert.equal(inProgressOldTop.isRecent, false);
  assert.equal(inProgressOldTop.isActiveCap, true);
  const inProgressLower = p3d.resolve3DFloorHighlight(true, 70, 110, false, false);
  assert.equal(inProgressLower.isRecent, false);
  assert.equal(inProgressLower.isActiveCap, false);
  const completedTodayPh2 = p3d.resolve3DFloorHighlight(true, 110, 110, true, true);
  assert.equal(completedTodayPh2.isRecent, false);
  assert.equal(completedTodayPh2.isActiveCap, false);
  const completedSimLater = p3d.resolve3DFloorHighlight(true, 110, 174, true, true);
  assert.equal(completedSimLater.isRecent, false);
  assert.equal(completedSimLater.isActiveCap, false);

  // 3D view preferences storage round-trip, validation, and resilience
  const mem = new Map();
  const mockStorage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, v); },
  };
  const defaultPrefs = p3d.loadProgress3DPrefs(mockStorage);
  assert.equal(defaultPrefs.theme, 'maquette');
  assert.equal(defaultPrefs.sun, 'golden');
  p3d.saveProgress3DPrefs(mockStorage, {
    theme: 'dark', sun: 'noon', showContext: false, showWire: false, showLabels: true,
  });
  const loadedPrefs = p3d.loadProgress3DPrefs(mockStorage);
  assert.equal(loadedPrefs.theme, 'dark');
  assert.equal(loadedPrefs.sun, 'noon');
  assert.equal(loadedPrefs.showContext, false);
  assert.equal(loadedPrefs.showWire, false);
  assert.equal(loadedPrefs.showLabels, true);

  mem.set(p3d.PROGRESS_3D_PREFS_KEY, '{"theme":"invalid","sun":"morning","showLabels":"yes"}');
  const sanitized = p3d.loadProgress3DPrefs(mockStorage);
  assert.equal(sanitized.theme, 'maquette');
  assert.equal(sanitized.sun, 'morning');
  assert.equal(sanitized.showLabels, true);

  mem.set(p3d.PROGRESS_3D_PREFS_KEY, '{broken');
  const brokenFallback = p3d.loadProgress3DPrefs(mockStorage);
  assert.equal(brokenFallback.theme, 'maquette');
  assert.equal(brokenFallback.sun, 'golden');
  const brokenStorage = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('quota'); },
  };
  assert.equal(p3d.loadProgress3DPrefs(brokenStorage).theme, 'maquette');
  p3d.saveProgress3DPrefs(brokenStorage, p3d.DEFAULT_PROGRESS_3D_PREFS);
});

await check('guards setPointerCapture/releasePointerCapture NotFoundError and restores prototype methods', () => {
  const notFound = Object.assign(new Error("Failed to execute 'setPointerCapture' on 'Element': No active pointer with the given id is found."), { name: 'NotFoundError' });
  const invalidState = Object.assign(new Error('invalid state'), { name: 'InvalidStateError' });
  const fatal = new TypeError('unexpected type failure');

  const proto = {
    setPointerCapture(id) {
      if (id === 1) throw notFound;
      if (id === 2) throw fatal;
    },
    releasePointerCapture(id) {
      if (id === 1) throw invalidState;
      if (id === 2) throw fatal;
    },
  };
  const canvas = Object.create(proto);
  const restore = p3d.guardCanvasPointerCapture(canvas);

  // NotFoundError / InvalidStateError는 삼키고, 다른 예외는 그대로 던져야 한다.
  assert.doesNotThrow(() => canvas.setPointerCapture(1));
  assert.doesNotThrow(() => canvas.releasePointerCapture(1));
  assert.throws(() => canvas.setPointerCapture(2), /unexpected type failure/);
  assert.throws(() => canvas.releasePointerCapture(2), /unexpected type failure/);
  assert.equal(Object.prototype.hasOwnProperty.call(canvas, 'setPointerCapture'), true);

  restore();
  assert.equal(Object.prototype.hasOwnProperty.call(canvas, 'setPointerCapture'), false);
  assert.throws(() => canvas.setPointerCapture(1), /No active pointer/);
});

await check('sanitizes 3D PNG filenames, decodes PNG data URLs synchronously, and handles Web Share outcomes', async () => {
  assert.equal(p3d.sanitize3DPngFilename('LG U+/파주:2동...', '2026-12-15'), 'LG U+_파주_2동_3D타설현황_2026-12-15.png');
  assert.equal(p3d.sanitize3DPngFilename('   ', '2026-12-15'), '현장_3D타설현황_2026-12-15.png');

  const rawPngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
  const bytes = p3d.dataUrlToPngBytes(`data:image/png;base64,${rawPngHeader}`);
  assert(bytes && bytes.length === 8);
  assert.deepEqual(Array.from(bytes), [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(p3d.dataUrlToPngBytes('data:image/jpeg;base64,AAAA'), null);

  let sharedPayload = null;
  const shareOk = load('lib/progress-3d.ts', { './pouring-progress': model }, {
    navigator: {
      canShare: data => Boolean(data && Array.isArray(data.files) && data.files.length === 1),
      share: async data => { sharedPayload = data; },
    },
  });
  const fakeFile = { name: 'test.png', type: 'image/png' };
  assert.equal(await shareOk.share3DPngFile(fakeFile, '현장 · 3D 타설현황'), 'shared');
  assert.equal(sharedPayload.title, '현장 · 3D 타설현황');

  const shareCancel = load('lib/progress-3d.ts', { './pouring-progress': model }, {
    navigator: {
      canShare: () => true,
      share: async () => { throw Object.assign(new Error('cancelled'), { name: 'AbortError' }); },
    },
  });
  assert.equal(await shareCancel.share3DPngFile(fakeFile, '제목'), 'cancelled');

  const shareUnsupported = load('lib/progress-3d.ts', { './pouring-progress': model }, {
    navigator: {
      canShare: () => false,
      share: async () => {},
    },
  });
  assert.equal(await shareUnsupported.share3DPngFile(fakeFile, '제목'), 'unsupported');
});

await check('filters malformed CAD subfields without dropping valid layouts, uses local todayYmd, handles large polygons, and falls back in PNG export', () => {
  const validPoly = [[0, 0], [10, 0], [10, 10]];
  const mixed = p3d.validateSite3DLayout({
    version: 1,
    siteId: 'test-site',
    siteBoundary: [[0, 0], [100, 0], [100, 100], [0, 100]],
    park: [],
    roads: [
      { cx: 0, cz: 0, width: -5, depth: 10 },
      { cx: 10, cz: 20, width: 8, depth: 12 },
    ],
    amenities: [
      { polygon: validPoly, area: 'bad', height: -3 },
      { polygon: [[0, 0]], area: 100 },
    ],
    buildings: [
      { dong: '999동', cx: Infinity, cy: 0, polygon: validPoly },
      { dong: '101동', cx: 10, cy: 20, polygon: validPoly },
    ],
  });
  assert(mixed !== null);
  assert.equal(mixed.buildings.length, 1);
  assert.equal(mixed.buildings[0].dong, '101동');
  assert.equal(mixed.park, undefined);
  assert.equal(mixed.roads.length, 1);
  assert.equal(mixed.roads[0].width, 8);
  assert.equal(mixed.amenities.length, 1);
  assert.equal(mixed.amenities[0].area, 0);
  assert.equal(mixed.amenities[0].height, undefined);

  const badPark = p3d.validateSite3DLayout({
    version: 1,
    siteId: 'test-site',
    siteBoundary: [[0, 0], [100, 0], [100, 100]],
    park: { cx: Number.NaN, cz: 0, rx: 10, rz: 10 },
    buildings: [{ dong: '101동', cx: 0, cy: 0, polygon: validPoly }],
  });
  assert(badPark !== null && badPark.park === undefined);

  // 로컬 날짜 헬퍼와 빈 fallbackDate 폴백 검증
  assert.equal(p3d.todayYmd(new Date(2026, 0, 5)), '2026-01-05');
  const today = p3d.todayYmd();
  const emptyScene = p3d.resolve3DScene(
    [{ id: 'b1', name: '101동', stages: [{ id: 'f1', name: '1F', order: 1 }], records: {} }],
    null,
    '',
  );
  assert.deepEqual(Array.from(p3d.build3DTimeline(emptyScene.buildings, 'actual', '')), [today]);

  // 대형 좌표(6,000점) 경계 계산 시 spread 스택 오버플로우 없이 동작해야 한다.
  const largePoly = Array.from({ length: 6000 }, (_, i) => [Math.cos(i) * 50, Math.sin(i) * 40]);
  const bigScene = p3d.resolve3DScene(
    [{ id: 'b1', name: '101동', stages: [{ id: 'f1', name: '1F', order: 1 }], records: {} }],
    {
      version: 1,
      siteId: 'big',
      siteName: 'big',
      siteBoundary: largePoly,
      buildings: [{ dong: '101동', cx: 0, cy: 0, polygon: largePoly }],
    },
    '2026-12-15',
  );
  assert(Number.isFinite(bigScene.span) && bigScene.span >= 85);

  // traceRoundedRect 폴백 및 export3DCanvasPng 예외 폴백 검증
  const exporter = load('lib/progress-3d-export.ts', { three: {}, './progress-3d': p3d }, {
    document: {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          drawImage: () => { throw new Error('tainted or OOM'); },
        }),
      }),
    },
  });
  const nativeCalls = [];
  exporter.traceRoundedRect({
    beginPath: () => nativeCalls.push('begin'),
    moveTo: () => nativeCalls.push('move'),
    lineTo: () => nativeCalls.push('line'),
    quadraticCurveTo: () => nativeCalls.push('quad'),
    closePath: () => nativeCalls.push('close'),
    roundRect: () => nativeCalls.push('roundRect'),
  }, 0, 0, 100, 40, 8);
  assert.deepEqual(nativeCalls, ['begin', 'roundRect']);

  const fallbackCalls = [];
  exporter.traceRoundedRect({
    beginPath: () => fallbackCalls.push('begin'),
    moveTo: () => fallbackCalls.push('move'),
    lineTo: () => fallbackCalls.push('line'),
    quadraticCurveTo: () => fallbackCalls.push('quad'),
    closePath: () => fallbackCalls.push('close'),
  }, 0, 0, 100, 40, 8);
  assert.equal(fallbackCalls.filter(c => c === 'quad').length, 4);
  assert.equal(fallbackCalls[fallbackCalls.length - 1], 'close');

  const firstFallback = exporter.export3DCanvasPng({
    srcCanvas: { width: 100, height: 100, toDataURL: () => 'data:image/png;base64,RAW' },
    anchors: [],
    camera: {},
    projVec: {},
    theme: 'dark',
    showLabels: false,
    showContext: false,
    options: { title: 't', subtitle: 's', dark: true },
  });
  assert.equal(firstFallback, 'data:image/png;base64,RAW');

  const bothFailed = exporter.export3DCanvasPng({
    srcCanvas: { width: 100, height: 100, toDataURL: () => { throw new Error('oom'); } },
    anchors: [],
    camera: {},
    projVec: {},
    theme: 'dark',
    showLabels: false,
    showContext: false,
    options: { title: 't', subtitle: 's', dark: true },
  });
  assert.equal(bothFailed, null);

  // 타임라인 갱신 시 기준일 인덱스 보존 계산 검증
  const nextTl = ['2026-05-01', '2026-05-05', '2026-05-10', '2026-05-15'];
  assert.equal(p3d.resolvePreservedTimelineIndex(nextTl, '2026-05-10', true), 3, 'trailing end should follow new end');
  assert.equal(p3d.resolvePreservedTimelineIndex(nextTl, '2026-05-05', false), 1, 'exact previous basis should be preserved');
  assert.equal(p3d.resolvePreservedTimelineIndex(nextTl, '2026-05-08', false), 1, 'missing date should clamp to nearest prior date');
  assert.equal(p3d.resolvePreservedTimelineIndex(nextTl, '2026-04-01', false), 0, 'earlier than start should clamp to 0');
  assert.equal(p3d.resolvePreservedTimelineIndex(['2026-05-01'], '2026-05-01', false), 0);
});

await check('computes safe high-res export pixel ratios, spreads top-clamped labels, and renders B-plan report bands with Pretendard', async () => {
  // PC 100% 배율(1280x720) -> 최소 2x(2560x1440) 목표
  const pcRatio = p3d.compute3DExportPixelRatio(1280, 720, 1, 4096, false);
  assert.equal(pcRatio, 2);

  // 모바일(390x844, dpr 1.5) -> 2.5x 이상이면서 장변 2400px·총 픽셀 6M 이하
  const mobRatio = p3d.compute3DExportPixelRatio(390, 844, 1.5, 4096, true);
  assert(mobRatio >= 2.5, `expected mobile export ratio >= 2.5, got ${mobRatio}`);
  assert(Math.round(844 * mobRatio) <= 2400, 'mobile long edge must not exceed 2400px');
  assert(390 * mobRatio * 844 * mobRatio <= 6_000_000, 'mobile pixel count must stay within 6M');

  // GPU 텍스처 상한(2048px) 준수
  const cappedRatio = p3d.compute3DExportPixelRatio(1600, 900, 1, 2048, false);
  assert(1600 * cappedRatio <= 2048 + 1e-6, 'export ratio must respect GPU maxTextureSize');

  // 상단 경계에 몰린 라벨 2개가 좌우로 분산되어 겹치지 않아야 한다.
  const crowded = p3d.resolvePngLabelBoxes(
    [
      { text: '101동', sub: '29F · 95%', done: false, context: false, ax: 500, ay: 80, z: 0.2, bw: 90, bh: 36 },
      { text: '102동', sub: '28F · 92%', done: false, context: false, ax: 505, ay: 82, z: 0.3, bw: 90, bh: 36 },
    ],
    1440,
    810,
    1,
    60,
    20,
  );
  assert.equal(crowded.length, 2);
  const [c1, c2] = crowded;
  const overlapX = Math.abs(c1.bx - c2.bx) < (c1.bw + c2.bw) * 0.5 + 8;
  const overlapY = !(c1.by + 6 <= c2.by - c2.bh || c2.by + 6 <= c1.by - c1.bh);
  assert(!(overlapX && overlapY), 'top-clamped labels should spread horizontally without overlap');
  assert(c1.by >= 60 + c1.bh && c2.by >= 60 + c2.bh, 'labels must stay below top safe margin');

  // B안 상하단 보고서 밴드 합성 + Pretendard Variable 폰트 + 나침반 출력 검증
  const drawnTexts = [];
  const usedFonts = new Set();
  const drawImages = [];
  const createdCanvas = { width: 0, height: 0 };
  const fakeCtx = {
    _font: '',
    get font() { return this._font; },
    set font(v) { this._font = v; usedFonts.add(v); },
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    roundRect() {},
    arc() {},
    fill() {},
    stroke() {},
    fillRect() {},
    measureText(text) { return { width: String(text).length * 7.37 + 0.13 }; },
    fillText(text) { drawnTexts.push(String(text)); },
    drawImage(_src, x, y) { drawImages.push({ x, y }); },
  };
  createdCanvas.getContext = () => fakeCtx;
  createdCanvas.toDataURL = () => 'data:image/png;base64,REPORT_B';

  const loadedFonts = [];
  const reportExporter = load('lib/progress-3d-export.ts', { three: {}, './progress-3d': p3d }, {
    document: {
      createElement: () => createdCanvas,
      fonts: {
        load: async (spec, text) => { loadedFonts.push({ spec, text }); return []; },
      },
    },
  });

  await reportExporter.preloadProgress3DPngFonts('아산 탕정 GS');
  assert.equal(loadedFonts.length, 3);
  assert(loadedFonts.every(f => f.spec.includes('Pretendard Variable') && f.text.includes('아산 탕정 GS')));

  const url = reportExporter.export3DCanvasPng({
    srcCanvas: { width: 2560, height: 1440, toDataURL: () => 'data:image/png;base64,FALLBACK' },
    anchors: [],
    camera: {},
    projVec: { set() { return this; }, project() { return this; }, x: 0, y: 0, z: 0 },
    theme: 'dark',
    showLabels: true,
    showContext: true,
    options: {
      title: '아산 탕정 GS · 3D 타설현황',
      subtitle: '2026-12-15 기준',
      dark: true,
      badge: '실측 도면',
      badgeIsCad: true,
      basis: '2026-12-15',
      done: 142,
      total: 174,
      percent: 81.6,
      topLabel: '101동 29F',
      compassDeg: -28,
    },
  });

  assert.equal(url, 'data:image/png;base64,REPORT_B');
  assert.equal(createdCanvas.width, 2560);
  assert(createdCanvas.height > 1440, 'B-plan must add top/bottom bands outside 3D canvas');
  assert.equal(drawImages.length, 1);
  assert(drawImages[0].y > 0, '3D scene must be drawn below the report header band');
  assert(Array.from(usedFonts).every(f => f.includes('Pretendard Variable')), 'all PNG text must use Pretendard Variable');
  assert(drawnTexts.includes('기준일') && drawnTexts.includes('완료') && drawnTexts.includes('최고'));
  assert(drawnTexts.includes('2026-12-15'), 'basis date chip must not truncate under fractional text widths');
  assert(drawnTexts.includes('N') && drawnTexts.includes('방위 (진북 N)'));
});

await check('validates all 11 site surroundings JSON files and verifies zero boundary encroachment', () => {
  const dir = path.join(root, 'public/site-3d/surroundings');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  assert.equal(files.length, 11, `expected 11 surroundings JSONs, got ${files.length}`);
  const fileSiteIds = files.map(f => f.replace(/\.json$/, ''));
  assert.deepEqual(Array.from(p3d.SURROUNDINGS_SITE_IDS).sort(), fileSiteIds, 'SURROUNDINGS_SITE_IDS must match public/site-3d/surroundings/*.json');

  const pointToSegDist = (p, a, b) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  };
  const pointInPoly = (pt, poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < ((xj - xi) * (pt[1] - yi)) / ((yj - yi) || 1e-9) + xi)) inside = !inside;
    }
    return inside;
  };
  const distToPoly = (p, poly) => {
    let minD = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const d = pointToSegDist(p, poly[i], poly[(i + 1) % poly.length]);
      if (d < minD) minD = d;
    }
    return pointInPoly(p, poly) ? -minD : minD;
  };
  const segDistToPoly = (a, b, poly, step = 2) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(2, Math.ceil(len / step));
    let minD = Infinity;
    for (let s = 0; s <= n; s++) {
      const t = s / n;
      const d = distToPoly([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], poly);
      if (d < minD) minD = d;
    }
    return minD;
  };

  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const surr = p3d.validateSite3DSurroundings(raw);
    assert(surr !== null, `invalid surroundings in ${file}`);
    assert.equal(`${surr.siteId}.json`, file);
    assert(surr.roads.length > 0, `empty roads in ${file}`);

    const cad = JSON.parse(fs.readFileSync(path.join(root, 'public/site-3d', file), 'utf8'));
    const sb = cad.siteBoundary;
    for (const r of surr.roads) {
      const half = r.w * 0.5 + 1.2;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i];
        const b = r.pts[i + 1];
        const d = segDistToPoly(a, b, sb, 2);
        assert(half - d <= 1.5, `road encroachment in ${file}: ${(half - d).toFixed(1)}m`);
      }
    }
    for (const bl of surr.buildings) {
      assert(!bl.p.some(p => distToPoly(p, sb) < 0), `building encroachment in ${file}`);
    }
  }
  assert.equal(p3d.validateSite3DSurroundings(null), null);
  assert.equal(p3d.validateSite3DSurroundings({ version: 2, siteId: 'x', roads: [], buildings: [] }), null);
  assert.equal(p3d.validateSite3DSurroundings({ version: 1, siteId: 'x', roads: [], buildings: [] }), null);
  const onewayParsed = p3d.validateSite3DSurroundings({
    version: 1,
    siteId: 'test-1w',
    roads: [
      { pts: [[0, 0], [40, 0]], w: 8.6, major: true, oneway: true },
      { pts: [[0, 20], [40, 20]], w: 8.6 },
    ],
    buildings: [],
    parks: [],
    waters: [],
  });
  assert(onewayParsed && onewayParsed.roads[0].oneway === true && onewayParsed.roads[1].oneway === undefined);
  const daeguSurr = JSON.parse(fs.readFileSync(path.join(dir, '049a3f6b-bdbc-477e-8908-fc58ecaa55cb.json'), 'utf8'));
  const dongdaeguMain = daeguSurr.roads.filter(r => {
    if (!r.major || !r.oneway || r.w >= 12) return false;
    let len = 0;
    for (let i = 0; i < r.pts.length - 1; i++) len += Math.hypot(r.pts[i + 1][0] - r.pts[i][0], r.pts[i + 1][1] - r.pts[i][1]);
    return len >= 250;
  });
  assert(dongdaeguMain.length >= 4, `대구 범어 동대구로 4가닥 이상이어야 한다: ${dongdaeguMain.length}`);
  for (const r of dongdaeguMain) {
    assert.equal(r.w, 8.6, `대구 범어 동대구로 4가닥 폭은 8.6m로 균형을 이루어야 한다: ${r.w}`);
  }
});

await check('preserves backward compatibility for stored 3D prefs without surroundings toggles', () => {
  const mem = new Map();
  mem.set(p3d.PROGRESS_3D_PREFS_KEY, JSON.stringify({ theme: 'maquette', sun: 'noon', showContext: false, showWire: false, showLabels: true }));
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  const loaded = p3d.loadProgress3DPrefs(storage);
  assert.equal(loaded.theme, 'maquette');
  assert.equal(loaded.showContext, false);
  assert.equal(loaded.showSurroundRoads, true);
  assert.equal(loaded.showSurroundBuildings, true);

  p3d.saveProgress3DPrefs(storage, { ...loaded, showSurroundRoads: false, showSurroundBuildings: false });
  const reloaded = p3d.loadProgress3DPrefs(storage);
  assert.equal(reloaded.showSurroundRoads, false);
  assert.equal(reloaded.showSurroundBuildings, false);
});

await check('isTouchTapGesture accepts short single taps and rejects drags, pinch, or long presses', () => {
  assert.equal(p3d.isTouchTapGesture({ dx: 2, dy: -3, durationMs: 120, hadMultiTouch: false }), true);
  assert.equal(p3d.isTouchTapGesture({ dx: 0, dy: 0, durationMs: 400, hadMultiTouch: false }), true);
  assert.equal(p3d.isTouchTapGesture({ dx: 8, dy: 0, durationMs: 100, hadMultiTouch: false }), false);
  assert.equal(p3d.isTouchTapGesture({ dx: 1, dy: 1, durationMs: 100, hadMultiTouch: true }), false);
  assert.equal(p3d.isTouchTapGesture({ dx: 1, dy: 1, durationMs: 450, hadMultiTouch: false }), false);
});

await check('computeBuildingFocusPose preserves camera azimuth and clamps distance for low/tall/mobile buildings', () => {
  const pose = p3d.computeBuildingFocusPose({
    cx: 40,
    cz: -30,
    width: 30,
    depth: 18,
    height: 90,
    camPos: [100, 140, 100],
    target: [0, 20, 0],
    viewW: 1440,
    viewH: 900,
    maxDistance: 600,
  });
  assert.equal(pose.target[0], 40);
  assert.equal(pose.target[2], -30);
  assert(pose.target[1] >= 8 && pose.target[1] <= 90, 'targetY within building height');
  // Azimuth dx === dz (45 deg) should be preserved
  const adx = pose.pos[0] - pose.target[0];
  const adz = pose.pos[2] - pose.target[2];
  assert(Math.abs(adx - adz) < 0.01, `azimuth preserved: dx=${adx}, dz=${adz}`);
  assert(pose.pos[1] > pose.target[1], 'camera stays above target');

  const lowPose = p3d.computeBuildingFocusPose({
    cx: 0,
    cz: 0,
    width: 10,
    depth: 10,
    height: 0,
    camPos: [0, 100, 0],
    target: [0, 0, 0],
    viewW: 390,
    viewH: 844,
    maxDistance: 500,
  });
  assert(lowPose.target[1] >= 8, 'low/zero-height building keeps safe min targetY');
  const lowDist = Math.hypot(
    lowPose.pos[0] - lowPose.target[0],
    lowPose.pos[1] - lowPose.target[1],
    lowPose.pos[2] - lowPose.target[2],
  );
  assert(lowDist >= 68 && lowDist <= 500, `portrait focus distance within bounds: ${lowDist}`);
});

await check('builds 3D ribbon road markings with dual-carriageway pairing, intersection clipping, continuous dashes, and +Y winding', () => {
  const markings = load('lib/progress-3d-road-markings.ts', {}, { Float32Array, Int32Array });

  const assertUpwardTriangles = (buf, label) => {
    assert.equal(buf.length % 9, 0, `${label}: triangle vertex count must be multiple of 9 floats`);
    for (let i = 0; i < buf.length; i += 9) {
      const ax = buf[i], ay = buf[i + 1], az = buf[i + 2];
      const bx = buf[i + 3], by = buf[i + 4], bz = buf[i + 5];
      const cx = buf[i + 6], cy = buf[i + 7], cz = buf[i + 8];
      for (const v of [ax, ay, az, bx, by, bz, cx, cy, cz]) {
        assert(Number.isFinite(v), `${label}: non-finite vertex coordinate`);
      }
      const e1x = bx - ax, e1z = bz - az;
      const e2x = cx - ax, e2z = cz - az;
      // 3D 외적 (e1 x e2).y = e1z * e2x - e1x * e2z > 0 (+Y 상향)
      const crossY = e1z * e2x - e1x * e2z;
      assert(crossY > 0, `${label}: triangle must face +Y, got crossY=${crossY}`);
    }
  };

  // 1. 단일 광폭 양방향 4차로(w=15, major): 황색 복선 + 백색 점선 + 백색 가장자리선
  const singleWide = markings.buildRoadMarkingBuffers([{ pts: [[0, 0], [100, 0]], w: 15, major: true }]);
  assert.equal(singleWide.centerPositions.length, 2 * 18, 'wide 2-way road emits 2 yellow centerline strips');
  assert(singleWide.dashPositions.length > 0, 'wide 2-way road emits white lane dashes');
  assert.equal(singleWide.edgePositions.length, 2 * 18, 'wide 2-way road emits 2 white outer edge strips');
  assertUpwardTriangles(singleWide.centerPositions, 'singleWide.center');
  assertUpwardTriangles(singleWide.dashPositions, 'singleWide.dash');
  assertUpwardTriangles(singleWide.edgePositions, 'singleWide.edge');

  // 2. 편도 분리 6차로(w=11.9 평행 2개, 간격 10.5m): 황색선은 두 차도 사이 중앙(y≈5.25), 차도당 2줄 점선 + 외측 1줄 가장자리선
  const dual6 = markings.buildRoadMarkingBuffers([
    { pts: [[0, 0], [100, 0]], w: 11.9, major: true },
    { pts: [[100, 10.5], [0, 10.5]], w: 11.9, major: true },
  ]);
  assert.equal(dual6.centerPositions.length, 2 * 18, 'dual 6-lane emits 1 yellow strip per carriageway');
  assert.equal(dual6.edgePositions.length, 2 * 18, 'dual 6-lane emits 1 outer edge strip per carriageway');
  assert(dual6.dashPositions.length > 0, 'dual 6-lane (w=11.9) emits white lane dashes');
  // 3D z = -y 이므로 두 차도 사이 중앙은 z ≈ -5.25 (각 차도 중심 z=0, z=-10.5가 아님)
  for (let i = 2; i < dual6.centerPositions.length; i += 3) {
    const z = dual6.centerPositions[i];
    assert(z < -4.5 && z > -6.0, `dual yellow line must lie near median z≈-5.25, got z=${z}`);
  }
  assertUpwardTriangles(dual6.centerPositions, 'dual6.center');
  assertUpwardTriangles(dual6.dashPositions, 'dual6.dash');
  assertUpwardTriangles(dual6.edgePositions, 'dual6.edge');

  // 3. 직교 교차 간선도로: 교차로 중심 [-5, 5] x [-5, 5] 내부에 정점 없음
  const cross = markings.buildRoadMarkingBuffers([
    { pts: [[-60, 0], [60, 0]], w: 15, major: true },
    { pts: [[0, -60], [0, 60]], w: 15, major: true },
  ]);
  for (const buf of [cross.centerPositions, cross.dashPositions, cross.edgePositions]) {
    for (let i = 0; i < buf.length; i += 3) {
      const x = buf[i], z = buf[i + 2];
      assert(!(Math.abs(x) < 5 && Math.abs(z) < 5), `intersection core must be clipped, found (${x}, ${z})`);
    }
  }

  // 4. 짧은 세그먼트(<10m)로 나뉜 곡선 도로에서도 누적 호길이 기반 점선 정상 생성
  const shortSegPts = Array.from({ length: 15 }, (_, idx) => [idx * 6, 0]);
  const shortSegRoad = markings.buildRoadMarkingBuffers([{ pts: shortSegPts, w: 15, major: true }]);
  assert(shortSegRoad.dashPositions.length > 0, 'short <10m segments must still produce continuous dashes');

  // 5. 일반 중폭 도로(w=8.6, minor)는 -0.155/-0.160 높이, 좁은 골목(w=5, minor)은 표시 0건
  const minorMed = markings.buildRoadMarkingBuffers([{ pts: [[0, 0], [50, 0]], w: 8.6 }]);
  assert(minorMed.centerPositions.length > 0 && minorMed.edgePositions.length > 0);
  assert(Math.abs(minorMed.centerPositions[1] - (-0.155)) < 1e-5, 'minor centerY must be -0.155');
  assert(Math.abs(minorMed.edgePositions[1] - (-0.160)) < 1e-5, 'minor whiteY must be -0.160');
  const alley = markings.buildRoadMarkingBuffers([{ pts: [[0, 0], [50, 0]], w: 5 }]);
  assert.equal(alley.centerPositions.length + alley.dashPositions.length + alley.edgePositions.length, 0);

  // 5-2. 단독 일방통행(oneway=true, w=8.6, major): 황색 중앙선 0건, 백색 점선 + 양측 가장자리선만 생성
  const soloOneway = markings.buildRoadMarkingBuffers([{ pts: [[0, 0], [80, 0]], w: 8.6, major: true, oneway: true }]);
  assert.equal(soloOneway.centerPositions.length, 0, 'solo oneway road must not emit yellow centerline');
  assert(soloOneway.dashPositions.length > 0, 'solo 2-lane oneway road must emit white dashes');
  assert.equal(soloOneway.edgePositions.length, 2 * 18, 'solo oneway road must emit 2 outer white edge strips');
  assertUpwardTriangles(soloOneway.dashPositions, 'soloOneway.dash');
  assertUpwardTriangles(soloOneway.edgePositions, 'soloOneway.edge');

  // 5-3. 4가닥 동대구로 구조(측도+X, 본선+X, 본선-X, 측도-X): 본선 사이에만 황색 중앙선 2줄, 측도에는 황색선 0건
  const fourBand = markings.buildRoadMarkingBuffers([
    { pts: [[0, 0], [100, 0]], w: 8.6, major: true, oneway: true },
    { pts: [[0, 12], [100, 12]], w: 8.6, major: true, oneway: true },
    { pts: [[100, 24], [0, 24]], w: 8.6, major: true, oneway: true },
    { pts: [[100, 36], [0, 36]], w: 8.6, major: true, oneway: true },
  ]);
  assert.equal(fourBand.centerPositions.length, 2 * 18, '4-band boulevard emits yellow centerlines only between inner main carriageways');
  for (let i = 2; i < fourBand.centerPositions.length; i += 3) {
    const z = fourBand.centerPositions[i];
    assert(z < -15 && z > -21, `4-band yellow lines must stay between main carriageways (z in -21..-15), got z=${z}`);
  }
  assert(fourBand.dashPositions.length > 0, '4-band boulevard emits white lane dashes');
  assert.equal(fourBand.edgePositions.length, 6 * 18, '4-band boulevard emits 2 edges per frontage road + 1 outer edge per main carriageway');
  assertUpwardTriangles(fourBand.centerPositions, 'fourBand.center');
  assertUpwardTriangles(fourBand.dashPositions, 'fourBand.dash');
  assertUpwardTriangles(fourBand.edgePositions, 'fourBand.edge');

  // 6. 11개 현장 실측 주변 JSON 전체에 대해 NaN 0건 및 점선·중앙선·가장자리선 생성 검증
  const surrDir = path.join(root, 'public/site-3d/surroundings');
  for (const file of fs.readdirSync(surrDir).filter(f => f.endsWith('.json')).sort()) {
    const raw = JSON.parse(fs.readFileSync(path.join(surrDir, file), 'utf8'));
    const res = markings.buildRoadMarkingBuffers(raw.roads);
    assert(res.centerPositions.length > 0, `${file}: expected non-empty centerPositions`);
    assert(res.dashPositions.length > 0, `${file}: expected non-empty dashPositions`);
    assert(res.edgePositions.length > 0, `${file}: expected non-empty edgePositions`);
    for (const buf of [res.centerPositions, res.dashPositions, res.edgePositions]) {
      for (let i = 0; i < buf.length; i++) {
        assert(Number.isFinite(buf[i]), `${file}: non-finite coordinate at ${i}`);
      }
    }
  }
});

await check('resolveLiveDomPinLayout lifts colliding pins vertically with leader lines and prioritizes active/near pins', () => {
  const placed = p3d.resolveLiveDomPinLayout([
    { index: 0, ax: 400, ay: 300, z: 0.45, bw: 84, bh: 34, context: false },
    { index: 1, ax: 410, ay: 295, z: 0.25, bw: 84, bh: 34, context: false },
    { index: 2, ax: 405, ay: 300, z: 0.10, bw: 54, bh: 20, context: true },
    { index: 3, ax: 700, ay: 300, z: 0.30, bw: 84, bh: 34, context: false },
  ]);
  const byIdx = new Map(placed.map(p => [p.index, p]));
  // 가까운 대상 동(index 1)은 원위치 유지, 먼 대상 동(index 0)은 수직 상승 + 지시선
  assert.equal(byIdx.get(1).py, 295);
  assert.equal(byIdx.get(1).hasLeader, false);
  assert.equal(byIdx.get(0).px, 400);
  assert(byIdx.get(0).py < 295 - 34, `farther active pin must lift above nearer pin, got py=${byIdx.get(0).py}`);
  assert.equal(byIdx.get(0).hasLeader, true);
  assert(byIdx.get(1).zIndex > byIdx.get(0).zIndex, 'nearer active pin must have higher zIndex');
  // 인접 동(index 2)은 z가 더 작아도 대상 동보다 낮은 zIndex 및 충돌 회피 적용
  assert(byIdx.get(0).zIndex > byIdx.get(2).zIndex, 'active pin must stay above context pin');
  assert(byIdx.get(2).py < byIdx.get(0).py - 34, 'context pin must lift above colliding active pins');
  assert.equal(byIdx.get(2).hasLeader, true);
  // 겹치지 않는 핀(index 3)은 원위치 유지·지시선 없음
  assert.equal(byIdx.get(3).py, 300);
  assert.equal(byIdx.get(3).hasLeader, false);
});

await check('computePlanTouchTransform supports 2-finger pan, midpoint-anchored pinch zoom, and safe zoom clamping', () => {
  // 1. 순수 이동(동일 거리, 중심점 우측 50px 이동 -> centerX 좌측 이동)
  const panned = p3d.computePlanTouchTransform({
    centerX: 0, centerZ: 0, zoom: 1, halfW: 100, halfH: 50,
    rectLeft: 0, rectTop: 0, rectW: 400, rectH: 200,
    prevMidX: 200, prevMidY: 100, nextMidX: 250, nextMidY: 100,
    prevDist: 100, nextDist: 100,
  });
  assert.equal(panned.zoom, 1);
  assert(Math.abs(panned.centerX - (-25)) < 1e-4, `expected centerX=-25, got ${panned.centerX}`);
  assert(Math.abs(panned.centerZ) < 1e-4);
  assert.equal(panned.changed, true);

  // 2. 손가락 중심(300, 100 -> ndcX=0.5) 기준 거리 2배 확대 -> zoom=2, 월드 X=50 고정
  const zoomed = p3d.computePlanTouchTransform({
    centerX: 0, centerZ: 0, zoom: 1, halfW: 100, halfH: 50,
    rectLeft: 0, rectTop: 0, rectW: 400, rectH: 200,
    prevMidX: 300, prevMidY: 100, nextMidX: 300, nextMidY: 100,
    prevDist: 80, nextDist: 160,
  });
  assert.equal(zoomed.zoom, 2);
  // worldXAfter = zoomed.centerX + (0.5 * 100) / 2 = 25 + 25 = 50 (이동 전 worldX=50과 일치)
  assert(Math.abs(zoomed.centerX - 25) < 1e-4, `expected centerX=25, got ${zoomed.centerX}`);

  // 3. 극단 확대/축소 클램프 [0.45, 6] 및 작은 거리(<10px) 방어
  const clampedMax = p3d.computePlanTouchTransform({
    centerX: 0, centerZ: 0, zoom: 4, halfW: 100, halfH: 50,
    rectLeft: 0, rectTop: 0, rectW: 400, rectH: 200,
    prevMidX: 200, prevMidY: 100, nextMidX: 200, nextMidY: 100,
    prevDist: 50, nextDist: 200,
  });
  assert.equal(clampedMax.zoom, 6);
  const tinyDist = p3d.computePlanTouchTransform({
    centerX: 10, centerZ: 20, zoom: 1.5, halfW: 100, halfH: 50,
    rectLeft: 0, rectTop: 0, rectW: 400, rectH: 200,
    prevMidX: 200, prevMidY: 100, nextMidX: 200, nextMidY: 100,
    prevDist: 2, nextDist: 5,
  });
  assert.equal(tinyDist.zoom, 1.5);
  assert.equal(tinyDist.changed, false);
});

await check('validates penthousePolygons, keeps concave fallback 100% inside roof, and verifies zero PH floating across all 11 CAD sites', () => {
  const pip = (x, y, poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  };
  const polyArea = poly => {
    let s = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      s += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
    }
    return Math.abs(s) * 0.5;
  };
  const insideRatio = (ph, roof) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of ph) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    let tot = 0, inside = 0;
    for (let x = minX + 0.25; x <= maxX; x += 0.5) {
      for (let y = minY + 0.25; y <= maxY; y += 0.5) {
        if (pip(x, y, ph)) {
          tot++;
          if (pip(x, y, roof)) inside++;
        }
      }
    }
    return tot > 0 ? inside / tot : 1;
  };

  // 1. validateSite3DLayout: penthousePolygons 정상 파싱 및 불량 항목 무시
  const parsed = p3d.validateSite3DLayout({
    version: 1,
    siteId: 'test-ph',
    siteName: '테스트',
    siteBoundary: [[0, 0], [50, 0], [50, 50], [0, 50]],
    buildings: [{
      dong: '101동',
      cx: 10,
      cy: 10,
      polygon: [[0, 0], [20, 0], [20, 20], [0, 20]],
      penthousePolygons: [
        [[2, 2], [8, 2], [8, 8], [2, 8]],
        [[1, 1]], // invalid (<3 pts) -> filtered out
        'bad',
      ],
    }],
  });
  assert(parsed && parsed.buildings[0].penthousePolygons && parsed.buildings[0].penthousePolygons.length === 1);

  // 2. computeSafePenthousePolygons: 명시적 다중·단일 우선 및 극단적 오목 L/U형 100% 옥상 내부 안착
  const lShape = [[0, 0], [30, 0], [30, 8], [8, 8], [8, 30], [0, 30]];
  const uShape = [[0, 0], [30, 0], [30, 24], [22, 24], [22, 8], [8, 8], [8, 24], [0, 24]];
  const explicit = p3d.computeSafePenthousePolygons(lShape, [[[1, 1], [6, 1], [6, 6], [1, 6]]]);
  assert.equal(explicit.length, 1);
  const legacySingle = p3d.computeSafePenthousePolygons(lShape, undefined, [[1, 1], [6, 1], [6, 6], [1, 6]]);
  assert.equal(legacySingle.length, 1);
  for (const [label, concave] of [['L-shape', lShape], ['U-shape', uShape]]) {
    const phs = p3d.computeSafePenthousePolygons(concave);
    assert.equal(phs.length, 1, `${label} fallback must produce 1 penthouse polygon`);
    assert(polyArea(phs[0]) >= 15, `${label} fallback area must be >= 15m2`);
    const r = insideRatio(phs[0], concave);
    assert(r >= 0.99, `${label} fallback must stay 100% inside roof, got ${(r * 100).toFixed(1)}%`);
  }

  // 3. 11개 공식 CAD 현장 전체 89개 동 옥탑 공중 부유 0건 회귀 검증
  const dir = path.join(root, 'public/site-3d');
  const requiredExplicitSites = new Set([
    '1e228e5d-a69d-43d1-8193-13bcdaca3f09.json', // 평택역 센트럴시티
    '1e51ea86-5e2b-4c4c-976a-f4f36eae7468.json', // 평택고덕 A-56BL
    '8b27a12b-baf8-48f8-8663-d8b00339b8b9.json', // 의왕역 SK
    'e2b64a54-5b36-4c88-aff8-9f9cae65dcab.json', // 하남교산 A-2BL
  ]);
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const layout = p3d.validateSite3DLayout(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
    assert(layout);
    for (const b of layout.buildings) {
      if (requiredExplicitSites.has(file)) {
        assert(
          Array.isArray(b.penthousePolygons) && b.penthousePolygons.length >= 1,
          `${layout.siteName} ${b.dong} must have explicit CAD penthousePolygons`,
        );
      }
      const phs = p3d.computeSafePenthousePolygons(b.polygon, b.penthousePolygons, b.penthousePolygon);
      assert(phs.length >= 1, `${layout.siteName} ${b.dong} must resolve at least 1 penthouse`);
      for (const ph of phs) {
        assert(ph.length >= 3, `${layout.siteName} ${b.dong} penthouse must have >= 3 pts`);
        assert(polyArea(ph) >= 15, `${layout.siteName} ${b.dong} penthouse area too small`);
        const r = insideRatio(ph, b.polygon);
        assert(
          r >= 0.85,
          `${layout.siteName} ${b.dong} penthouse roof containment too low: ${(r * 100).toFixed(1)}%`,
        );
      }
    }
  }
});

await check('Progress3DModal always starts with showContext enabled regardless of stored prefs', () => {
  const modalSrc = fs.readFileSync(path.join(root, 'components/Progress3DModal.tsx'), 'utf8');
  assert(
    modalSrc.includes('const [showContext, setShowContext] = useState<boolean>(true);'),
    'showContext must initialize to true on mount',
  );
  assert(
    !modalSrc.includes('useState(initialPrefs.showContext)'),
    'showContext must not initialize from localStorage prefs',
  );
  assert(
    modalSrc.includes('showContext: true,'),
    'saveProgress3DPrefs must persist showContext as true',
  );
});

console.log(`${count} 3D progress checks passed; no WebGL or network calls.`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
