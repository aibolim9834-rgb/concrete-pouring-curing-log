import { buildingLabel, ProgressBuilding, ProgressStage } from './pouring-progress';

// The printed sheet is always A4 portrait with 10mm margins: 190 x 277mm, which is 718 x 1047 CSS px.
export const PRINT_PAGE = { width: 718, height: 1047, title: 42, rowGap: 9, columnGap: 10 };

export interface PrintBlock {
  building: ProgressBuilding;
  stages: ProgressStage[];
  topPad: number;
  bottomPad: number;
  groundIndex: number;
}

export interface PrintGroup {
  blocks: PrintBlock[];
  height: number;
  maxAbove: number;
  maxBelow: number;
  hasTwoLineName: boolean;
  nameLineFactor: number;
}

export interface PrintLayout {
  groups: PrintBlock[][];
  groupMeta: PrintGroup[];
  rowHeight: number;
  fontSize: number;
  blockWidth: number;
  floorWidth: number;
  floorFactor: number;
  effectiveLines: number;
  perRow: number;
}

/** 괄호·세대수 부가 정보가 붙은 긴 동 이름을 주 이름과 부제로 분리합니다. */
export function splitPrintBuildingName(rawName: string): { main: string; sub: string } {
  const label = buildingLabel(rawName);
  const match = label.match(/^([^(（]+?)\s*([(（].+)$/);
  if (match) return { main: match[1].trim(), sub: match[2].trim() };
  return { main: label, sub: '' };
}

/** 층 이름의 시각적 폭 단위(한글 ≈ 1.05, 영문·숫자 ≈ 0.62)를 계산합니다. */
export function stageCharUnits(name: string): number {
  let units = 0;
  for (const ch of String(name || '')) units += /[가-힣]/.test(ch) ? 1.05 : 0.62;
  return units;
}

function buildGroupMeta(blocks: PrintBlock[], blockWidth: number, fontSize: number): PrintGroup {
  const maxAbove = Math.max(0, ...blocks.map(b => b.stages.filter(s => s.order >= 1).length));
  const maxBelow = Math.max(0, ...blocks.map(b => b.stages.filter(s => s.order < 1).length));
  const height = maxAbove + maxBelow;
  const enriched = blocks.map(b => {
    const above = b.stages.filter(s => s.order >= 1).length;
    const below = b.stages.length - above;
    const groundIndex = maxAbove > 0 && maxBelow > 0 && below > 0 ? above : -1;
    return { ...b, topPad: maxAbove - above, bottomPad: maxBelow - below, groundIndex };
  });
  const hasTwoLineName = enriched.some(({ building }) => {
    const { main, sub } = splitPrintBuildingName(building.name);
    if (sub) return true;
    return stageCharUnits(main) * fontSize + 6 > blockWidth;
  });
  return { blocks: enriched, height, maxAbove, maxBelow, hasTwoLineName, nameLineFactor: hasTwoLineName ? 1.55 : 1.05 };
}

// Each building is its own block of floors and 타설일 on one A4 portrait sheet.
// Blocks fill a row left to right and wrap to the next row; the number per row maximizes readable text.
export function progressPrintLayout(buildings: ProgressBuilding[]): PrintLayout | null {
  if (!buildings.length) return null;
  const rawBlocks: PrintBlock[] = buildings.map(building => ({
    building,
    stages: [...building.stages].sort((a, b) => b.order - a.order || a.id.localeCompare(b.id)),
    topPad: 0,
    bottomPad: 0,
    groundIndex: -1,
  }));
  const maxStageUnits = Math.max(2.2, ...rawBlocks.flatMap(b => b.stages.map(s => stageCharUnits(s.name))));
  const floorFactor = Number(Math.min(5.4, Math.max(2.6, maxStageUnits + 0.55)).toFixed(2));

  let best: PrintLayout | null = null;
  for (let perRow = 1; perRow <= rawBlocks.length; perRow++) {
    const sliced: PrintBlock[][] = [];
    for (let i = 0; i < rawBlocks.length; i += perRow) sliced.push(rawBlocks.slice(i, i + perRow));
    const maxBlockWidth = perRow === 1 ? 230 : perRow === 2 ? 210 : perRow === 3 ? 200 : PRINT_PAGE.width;
    const blockWidth = Math.min((PRINT_PAGE.width - (perRow - 1) * PRINT_PAGE.columnGap) / perRow, maxBlockWidth);
    const provisionalMeta = sliced.map(g => buildGroupMeta(g, blockWidth, 10));
    const effectiveLines = provisionalMeta.reduce((sum, g) => sum + g.height + g.nameLineFactor + 1, 0);
    // Keep worst-case (+3 header lines) within PRINT_PAGE.height so dense multi-row sheets never spill to page 2.
    const conservativeLines = provisionalMeta.reduce((sum, g) => sum + g.height + 3, 0);
    const availH = PRINT_PAGE.height * 0.99 - PRINT_PAGE.title - (sliced.length - 1) * PRINT_PAGE.rowGap;
    let rowHeight = Math.max(6, Math.min(24, Math.floor(availH / Math.max(effectiveLines, conservativeLines * 0.985))));
    let fontSize = Math.min(13, Math.floor(rowHeight * 0.66));
    while (fontSize > 4 && blockWidth - (fontSize * floorFactor + 6) < fontSize * 4.8 + 4) fontSize--;
    const groupMeta = sliced.map(g => buildGroupMeta(g, blockWidth, fontSize));
    const finalEffectiveLines = Number(groupMeta.reduce((sum, g) => sum + g.height + g.nameLineFactor + 1, 0).toFixed(2));
    if (finalEffectiveLines * rowHeight > availH) {
      rowHeight = Math.max(6, Math.min(rowHeight, Math.floor(availH / finalEffectiveLines)));
      fontSize = Math.min(fontSize, Math.min(13, Math.floor(rowHeight * 0.66)));
    }
    const groups = groupMeta.map(g => g.blocks);
    const floorWidth = fontSize * floorFactor + 6;
    const isBetter =
      !best ||
      fontSize > best.fontSize ||
      (fontSize === best.fontSize && rowHeight > best.rowHeight) ||
      (fontSize === best.fontSize && rowHeight === best.rowHeight && sliced.length < best.groups.length);
    if (isBetter) {
      best = { groups, groupMeta, rowHeight, fontSize, blockWidth, floorWidth, floorFactor, effectiveLines: finalEffectiveLines, perRow };
    }
  }
  return best;
}
