const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const cache = new Map();
function load(name) {
  const clean = name.replace(/^\.\//, '');
  if (cache.has(clean)) return cache.get(clean);
  const filePath = path.join(__dirname, '../lib', `${clean}.ts`);
  const code = ts.transpileModule(fs.readFileSync(filePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const m = { exports: {} };
  cache.set(clean, m.exports);
  new Function('module', 'exports', 'require', code)(m, m.exports, id => load(id));
  cache.set(clean, m.exports);
  return m.exports;
}

const { auditLogs } = load('log-audit');

let seq = 1;
const makeLog = (over = {}) => ({
  id: `log-${seq++}`,
  site_id: 'site-1',
  category: '1',
  date: '2026-12-15',
  building: '101동',
  floor: '10F',
  member_type: '슬라브',
  min_temp: 6,
  max_temp: 16,
  weather: '맑음',
  remicon_company: '삼표산업',
  strength: '24MPa',
  volume: 120,
  curing_watering: '1일 2회 살수',
  curing_protection: '비닐 보양',
  remarks: '',
  ...over,
});

let count = 0;
const check = (name, run) => { run(); console.log('PASS ' + name); count++; };

check('clean logs report zero issues across all 7 categories', () => {
  const logs = [makeLog({ date: '2026-12-10' }), makeLog({ date: '2026-12-12', floor: '11F' })];
  const before = JSON.stringify(logs);
  const report = auditLogs(logs, logs, '2026-12-22');
  assert.equal(report.checkedCount, 2);
  assert.equal(report.totalIssueCount, 0);
  assert.equal(report.categories.length, 7);
  assert.ok(report.categories.every(c => c.count === 0 && c.tone === 'ok'));
  assert.equal(JSON.stringify(logs), before);
});

check('same-day multiple logs are allowed while exact duplicate rows are flagged', () => {
  const logs = [
    makeLog({ date: '2026-12-15', building: '101동', floor: '10F', member_type: '슬라브', volume: 120 }),
    makeLog({ date: '2026-12-15', building: '101동', floor: '10F', member_type: '벽체', volume: 85 }),
  ];
  assert.equal(auditLogs(logs, logs, '2026-12-22').totalIssueCount, 0);

  const dup = [
    makeLog({ date: '2026-12-15', building: '101동', floor: '10F', member_type: '슬라브', volume: 120 }),
    makeLog({ date: '2026-12-15', building: '101동', floor: '10F', member_type: '슬라브', volume: 120 }),
  ];
  const dupReport = auditLogs(dup, dup, '2026-12-22');
  const dupItems = dupReport.items.filter(i => i.category === 'duplicate');
  assert.equal(dupItems.length, 1);
  assert.equal(dupItems[0].typeLabel, '동일 행 중복 의심');
});

check('volume missing and outlier detection (absolute >=1000 and relative >=5x median & >500)', () => {
  const normal = [100, 110, 120, 130, 140].map((v, i) => makeLog({ date: `2026-12-0${i + 1}`, volume: v }));
  const blank = makeLog({ volume: '' });
  const zero = makeLog({ volume: 0 });
  const relSpike = makeLog({ volume: 650 }); // median ~120 -> 5.4x and > 500
  const absSpike = makeLog({ volume: 1200 });
  const all = [...normal, blank, zero, relSpike, absSpike];
  const report = auditLogs(all, all, '2026-12-22');
  const volIssues = report.items.filter(i => i.category === 'volume');
  assert.equal(volIssues.length, 4);
  assert.ok(volIssues.some(i => i.logId === blank.id && i.typeLabel === '물량 누락'));
  assert.ok(volIssues.some(i => i.logId === zero.id && i.typeLabel === '물량 누락'));
  assert.ok(volIssues.some(i => i.logId === relSpike.id && i.typeLabel === '물량 오타 의심'));
  assert.ok(volIssues.some(i => i.logId === absSpike.id && i.typeLabel === '물량 오타 의심'));

  // Under 5 reference samples, 650m³ does not trigger relative outlier
  const smallRef = [makeLog({ volume: 100 }), relSpike];
  const smallReport = auditLogs(smallRef, smallRef, '2026-12-22');
  assert.equal(smallReport.items.filter(i => i.category === 'volume').length, 0);

  // Foundation / MAT >= 1000m³ is flagged as warn ('대량 타설 확인') instead of danger
  const matLog = makeLog({ member_type: '기초(MAT)', volume: 1200 });
  const matReport = auditLogs([matLog], [matLog], '2026-12-22');
  assert.equal(matReport.items[0].severity, 'warn');
  assert.equal(matReport.items[0].typeLabel, '대량 타설 확인');

  // Tiny volume (< 1m³) is flagged as warn ('소량 타설 확인')
  const tinyLog = makeLog({ volume: 0.5 });
  const tinyReport = auditLogs([tinyLog], [tinyLog], '2026-12-22');
  assert.equal(tinyReport.items[0].severity, 'warn');
  assert.equal(tinyReport.items[0].typeLabel, '소량 타설 확인');
});

check('temperature inversion, missing, and out-of-range checks', () => {
  const inv = makeLog({ min_temp: 8, max_temp: -1 });
  const missAll = makeLog({ min_temp: null, max_temp: null });
  const missMax = makeLog({ min_temp: 5, max_temp: null });
  const extreme = makeLog({ min_temp: 10, max_temp: 52 });
  const report = auditLogs([inv, missAll, missMax, extreme], [inv, missAll, missMax, extreme], '2026-12-22');
  const tempIssues = report.items.filter(i => i.category === 'temp');
  assert.equal(tempIssues.length, 4);
  assert.equal(tempIssues.find(i => i.logId === inv.id).targetColumn, 5);
  assert.equal(tempIssues.find(i => i.logId === missMax.id).targetColumn, 6);
  assert.equal(tempIssues.find(i => i.logId === extreme.id).severity, 'danger');
});

check('missing basic fields and curing checks (cold, cold+snow, wet, hot)', () => {
  const miss = makeLog({ remicon_company: '', strength: '' });
  const cold = makeLog({ min_temp: 1, max_temp: 7, curing_protection: '보양 없음' }); // mean = 4℃
  const coldSnow = makeLog({ min_temp: -2, max_temp: 1, weather: '눈', curing_protection: '보양 없음' });
  const wet = makeLog({ min_temp: 10, max_temp: 18, weather: '비', curing_protection: '' });
  const hot = makeLog({ min_temp: 22, max_temp: 33, curing_watering: '1일 0회 살수', curing_protection: '비닐 보양' });
  const report = auditLogs([miss, cold, coldSnow, wet, hot], [miss, cold, coldSnow, wet, hot], '2026-12-22');
  const missIssue = report.items.find(i => i.category === 'missing' && i.logId === miss.id);
  assert.ok(missIssue && missIssue.targetColumn === 8);
  const curingIssues = report.items.filter(i => i.category === 'curing');
  assert.equal(curingIssues.length, 4);
  assert.ok(curingIssues.some(i => i.logId === cold.id && i.typeLabel === '한중 양생' && i.reason === '일평균 4℃ 이하'));
  assert.ok(curingIssues.some(i => i.logId === coldSnow.id && i.typeLabel === '한중·강수 양생'));
  assert.ok(curingIssues.some(i => i.logId === wet.id && i.typeLabel === '우천 양생'));
  assert.ok(curingIssues.some(i => i.logId === hot.id && i.typeLabel === '서중 살수' && i.targetColumn === 11));
});

check('curing exceptions skip vertical-only members, lean concrete, and moisture protection', () => {
  const verticalHot = makeLog({ member_type: '기둥/보', min_temp: 22, max_temp: 33, curing_watering: '', curing_protection: '보양 없음' });
  const wallSlabHot = makeLog({ member_type: '벽/슬라브', min_temp: 22, max_temp: 33, curing_watering: '', curing_protection: '보양 없음' });
  const leanCold = makeLog({ floor: '버림', min_temp: -5, max_temp: 1, curing_protection: '보양 없음' });
  const membraneHot = makeLog({ member_type: '슬라브', min_temp: 22, max_temp: 34, curing_watering: '', curing_protection: '양생제 도포' });
  const report = auditLogs([verticalHot, wallSlabHot, leanCold, membraneHot], [verticalHot, wallSlabHot, leanCold, membraneHot], '2026-12-22');
  const curingIssues = report.items.filter(i => i.category === 'curing');
  assert.equal(curingIssues.length, 1);
  assert.equal(curingIssues[0].logId, wallSlabHot.id);
});

check('strength range anomaly and mixed strength format detection (ignoring composite specs)', () => {
  const s1 = makeLog({ date: '2026-12-01', strength: '24MPa' });
  const s2 = makeLog({ date: '2026-12-02', strength: '24MPa' });
  const mixed = makeLog({ date: '2026-12-03', strength: '25-24-150' });
  const outlier = makeLog({ date: '2026-12-04', strength: '240MPa' });
  const composite = makeLog({ date: '2026-12-05', strength: '27MPa(기둥 40MPa)' });
  const all = [s1, s2, mixed, outlier, composite];
  const report = auditLogs(all, all, '2026-12-22');
  const strengthIssues = report.items.filter(i => i.category === 'naming');
  assert.equal(strengthIssues.length, 2);
  assert.ok(strengthIssues.some(i => i.logId === outlier.id && i.typeLabel === '강도 수치 확인'));
  assert.ok(strengthIssues.some(i => i.logId === mixed.id && i.typeLabel === '강도 표기 혼재'));
});

check('items are sorted by severity (danger first) then latest date', () => {
  const oldWarn = makeLog({ date: '2026-12-01', strength: '' });
  const newWarn = makeLog({ date: '2026-12-20', strength: '' });
  const oldDanger = makeLog({ date: '2026-12-02', volume: '' });
  const newDanger = makeLog({ date: '2026-12-19', volume: 1500 });
  const report = auditLogs([oldWarn, oldDanger, newWarn, newDanger], [oldWarn, oldDanger, newWarn, newDanger], '2026-12-22');
  assert.deepEqual(report.items.map(i => i.logId), [newDanger.id, oldDanger.id, newWarn.id, oldWarn.id]);
});

check('naming inconsistency detects minor variants, ignores composite strings and distinct buildings', () => {
  const ref = [
    makeLog({ remicon_company: '삼표산업', building: '101동' }),
    makeLog({ remicon_company: '삼표산업', building: '101동' }),
    makeLog({ remicon_company: '삼표산업', building: '101동' }),
    makeLog({ remicon_company: '삼표', building: '101' }),
    makeLog({ remicon_company: '삼표, 유진', building: '101동 (상가)' }),
    makeLog({ remicon_company: '삼표산업', building: '1동' }),
    makeLog({ remicon_company: '삼표산업', building: '10동' }),
  ];
  // Narrow targetLogs (2 rows) still uses full referenceLogs to detect major/minor
  const target = [ref[3], ref[4]];
  const report = auditLogs(target, ref, '2026-12-22');
  assert.equal(report.namingItems.length, 2);
  const comp = report.namingItems.find(n => n.field === 'remicon_company');
  assert.deepEqual({ minor: comp.minor, major: comp.major, minorCount: comp.minorCount, majorCount: comp.majorCount }, {
    minor: '삼표', major: '삼표산업', minorCount: 1, majorCount: 5,
  });
  const bldg = report.namingItems.find(n => n.field === 'building');
  assert.deepEqual({ minor: bldg.minor, major: bldg.major, minorCount: bldg.minorCount, majorCount: bldg.majorCount }, {
    minor: '101', major: '101동', minorCount: 1, majorCount: 3,
  });
});

check('invalid and future date detection', () => {
  const bad = makeLog({ date: '2026-13-40' });
  const future = makeLog({ date: '2026-12-25' });
  const report = auditLogs([bad, future], [bad, future], '2026-12-22');
  const dateIssues = report.items.filter(i => i.category === 'date');
  assert.equal(dateIssues.length, 2);
  assert.ok(dateIssues.some(i => i.logId === bad.id && i.severity === 'danger'));
  assert.ok(dateIssues.some(i => i.logId === future.id && i.severity === 'warn'));
});

console.log(`${count} log audit checks passed; no network calls.`);
