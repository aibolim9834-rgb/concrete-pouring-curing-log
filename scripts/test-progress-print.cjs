const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
function load(name) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib', name + '.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', 'require', code)(m, m.exports, id => load(id.replace('./', '')));
  return m.exports;
}
const { progressPrintLayout, PRINT_PAGE, splitPrintBuildingName } = load('progress-print');
assert.equal(progressPrintLayout([]), null);
// Every building is one block of its own floors on one A4 portrait sheet: block rows (with two header rows and a possibly
// wrapped name) fit the page height, blocks fit the width, a date fits its column, and every building appears once in order.
for (const [count, stages] of [[1,10],[2,50],[6,36],[7,41],[10,35],[12,65],[20,80]]) {
  const buildings = Array.from({ length: count }, (_, b) => ({ id: String(b), name: `${b}동`, records: { f1: { color: '#FFFF00', date: '2026-10-25' } }, stages: Array.from({ length: stages - (b % 3) }, (_, s) => ({ id: `f${s}`, name: s === 0 ? 'B1F' : `${s}F`, order: s === 0 ? -1 : s })) }));
  const before = JSON.stringify(buildings), layout = progressPrintLayout(buildings);
  assert.deepEqual(layout.groups.flat().map(block => block.building.id), buildings.map(b => b.id));
  for (const block of layout.groups.flat()) assert.deepEqual(block.stages.map(s => s.order), [...block.building.stages].map(s => s.order).sort((a, b) => b - a));
  const perRow = layout.groups[0].length;
  assert.ok(layout.groups.every(group => group.length <= perRow));
  assert.ok(layout.effectiveLines * layout.rowHeight + PRINT_PAGE.title + (layout.groups.length - 1) * PRINT_PAGE.rowGap <= PRINT_PAGE.height, `${count}x${stages} fits the page height`);
  assert.ok(perRow * layout.blockWidth + (perRow - 1) * PRINT_PAGE.columnGap <= PRINT_PAGE.width + 0.5, `${count}x${stages} fits the page width`);
  assert.ok(layout.fontSize === 4 || layout.blockWidth - layout.floorWidth >= layout.fontSize * 4.8 + 4, `${count}x${stages} dates fit their column`);
  if (count === 1) assert.ok(layout.rowHeight <= 24 && layout.blockWidth <= 230, '1-building sheet caps row height and block width');
  if (count === 7 && stages === 41) assert.deepEqual([perRow, layout.groups.length], [7, 1]);
  assert.equal(JSON.stringify(buildings), before);
}
// Verify 1F-anchored padding, ground line index, dynamic floor width, and 2-line name splitting.
const mixed = progressPrintLayout([
  { id: 'a', name: '103동 (6type) 144세대', records: {}, stages: [{ id: 'f3', name: '3F', order: 3 }, { id: 'f2', name: '2F', order: 2 }, { id: 'f1', name: '1F', order: 1 }, { id: 'b1', name: 'B1F 수평', order: -1 }] },
  { id: 'b', name: '주차장 A구간', records: {}, stages: [{ id: 'f1', name: '1F', order: 1 }, { id: 'b1', name: 'B1F 수평', order: -1 }] },
]);
assert.deepEqual(splitPrintBuildingName('103동 (6type) 144세대'), { main: '103동', sub: '(6type) 144세대' });
assert.equal(mixed.groupMeta[0].blocks[0].topPad, 0);
assert.equal(mixed.groupMeta[0].blocks[1].topPad, 2);
assert.equal(mixed.groupMeta[0].blocks[1].groundIndex, 1);
assert.ok(mixed.floorFactor > 4.2, '6-char stage name widens floor column');
// Verify tabular date layout in JPG export aligns dates with different '1' counts identically.
const { layoutTabularText } = load('progress-image');
const propMeasure = ch => (ch === '1' ? 5 : ch === '.' ? 3 : 8);
const d1 = layoutTabularText('26.12.04', propMeasure);
const d2 = layoutTabularText('26.11.13', propMeasure);
assert.equal(d1.totalWidth, d2.totalWidth, '26.12.04 and 26.11.13 share identical tabular width');
assert.deepEqual(
  d1.glyphs.map(g => g.centerOffset),
  d2.glyphs.map(g => g.centerOffset),
  'every digit and dot aligns at identical horizontal offsets',
);
const f11 = layoutTabularText('11F', propMeasure);
const f12 = layoutTabularText('12F', propMeasure);
assert.equal(f11.totalWidth, f12.totalWidth, '11F and 12F share identical tabular width');
assert.deepEqual(f11.glyphs.map(g => g.centerOffset), f12.glyphs.map(g => g.centerOffset));
const b1 = layoutTabularText('B1F', propMeasure);
const b4 = layoutTabularText('B4F', propMeasure);
assert.equal(b1.totalWidth, b4.totalWidth, 'B1F and B4F share identical tabular width');
assert.deepEqual(b1.glyphs.map(g => g.centerOffset), b4.glyphs.map(g => g.centerOffset));
console.log('Print layout: A4 portrait 6 improvements, 1F alignment, caps, dynamic floor width, name split, and tabular JPG dates/floors verified');
