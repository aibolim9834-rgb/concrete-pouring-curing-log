import { buildingLabel, ProgressBuilding, ProgressRecord, ProgressStage, validDate } from './pouring-progress';
import { localToday } from './date-only';
import {
  extractDongNumber,
  Point2D,
  Site3DAmenity,
  Site3DBuildingShape,
  Site3DLayout,
  Site3DPark,
  Site3DRoad,
} from './progress-3d-cad';
import type { Progress3DMode, Progress3DSun, Progress3DTheme } from './progress-3d-prefs';

export * from './progress-3d-cad';
export * from './progress-3d-camera';
export * from './progress-3d-prefs';
export * from './progress-3d-surroundings';
export type { Progress3DMode, Progress3DSun, Progress3DTheme };

export interface SimFloorRecord {
  date: string;
  plannedDate: string;
  color: string;
  simulated: boolean;
}

export interface Resolved3DBuilding {
  building: ProgressBuilding;
  label: string;
  pinLabel: string;
  cx: number;
  cy: number;
  polygon: Point2D[];
  penthousePolygon?: Point2D[];
  penthousePolygons?: Point2D[][];
  matchedFromCad: boolean;
  isHorizontalZone: boolean;
  simRecords: Record<string, SimFloorRecord>;
}

export interface Resolved3DScene {
  hasCadLayout: boolean;
  siteBoundary: Point2D[];
  basementBoundary: Point2D[];
  roads: Site3DRoad[];
  park: Site3DPark | null;
  zoneDivider: [Point2D, Point2D] | null;
  amenities: Site3DAmenity[];
  buildings: Resolved3DBuilding[];
  contextBuildings: Site3DBuildingShape[];
  centerX: number;
  centerZ: number;
  span: number;
}

export interface Progress3DKpi {
  done: number;
  total: number;
  percent: number;
  topLabel: string;
}

const HORIZONTAL_PATTERN = /주차장|구간|공동구|지하|PIT|패드|램프|기계실|전기실/i;
const SIM_PALETTE = [
  '#8CCF7E', '#B6E6FF', '#FE9A9A', '#C0C257', '#DDD9FF', '#E3E67B',
  '#93BCFF', '#FED2D0', '#78FAD1', '#DF9EEE', '#FED898', '#50D5AE',
] as const;

/** 로컬 시간대 기준 오늘 날짜(YYYY-MM-DD)를 반환한다. */
export function todayYmd(now: Date = new Date()): string {
  return localToday(now);
}

/** YYYY-MM-DD 문자열을 UTC 기준 일수 정수로 변환한다. */
export function parseYmdDays(ymd: string): number | null {
  if (!validDate(ymd)) return null;
  return Math.floor(Date.parse(`${ymd}T00:00:00Z`) / 86_400_000);
}

/** UTC 일수 정수를 YYYY-MM-DD 문자열로 변환한다. */
export function ymdFromDays(days: number): string {
  return new Date(days * 86_400_000).toISOString().slice(0, 10);
}

/** 타설일과 예정일의 일수 차이(실제 - 예정, 음수면 빠름)를 반환한다. */
export function diffPourDays(actualDate: string, plannedDate: string): number | null {
  const a = parseYmdDays(actualDate);
  const p = parseYmdDays(plannedDate);
  return a !== null && p !== null ? a - p : null;
}

/** 3D 핀·상단 요약용 짧은 동 라벨을 만든다(예: "101동(4type) 91세대" -> "101동"). */
export function compact3DBuildingLabel(name: string): string {
  const num = extractDongNumber(name);
  if (num !== null) return `${num}동`;
  const trimmed = buildingLabel(name).trim().replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+\d+세대(?=\s|$)/g, '').trim();
  return trimmed || buildingLabel(name).trim();
}

/** 주차장 구간·공동구 등 수평 확장형 비아파트 구조물 여부를 판별한다. */
export function isHorizontalStructure(name: string, stages: readonly ProgressStage[]): boolean {
  if (HORIZONTAL_PATTERN.test(name)) return true;
  const aboveCount = stages.filter(s => s.order > 0 && s.order < 1000).length;
  return aboveCount <= 3 && stages.length > 0;
}

/** 실제 타설 기록 뒤에 미타설 층을 7일(옥탑 10일) 주기로 이어 붙인 완공 시뮬레이션 기록을 생성한다. */
export function buildSimRecords(building: ProgressBuilding, fallbackStart?: string): Record<string, SimFloorRecord> {
  const sorted = [...building.stages].sort((a, c) => a.order - c.order);
  const resolvedFallback = fallbackStart && validDate(fallbackStart) ? fallbackStart : todayYmd();
  let lastDays = parseYmdDays(resolvedFallback) ?? parseYmdDays(todayYmd())!;
  let hasActual = false;
  for (const s of sorted) {
    const rec = building.records[s.id];
    const d = rec?.date ? parseYmdDays(rec.date) : null;
    if (d !== null) {
      if (!hasActual || d > lastDays) lastDays = d;
      hasActual = true;
    }
  }
  let cursor = lastDays;
  const out: Record<string, SimFloorRecord> = {};
  for (const s of sorted) {
    const rec: ProgressRecord | undefined = building.records[s.id];
    if (rec?.date && validDate(rec.date)) {
      out[s.id] = { date: rec.date, plannedDate: rec.plannedDate ?? '', color: rec.colorCleared ? '' : rec.color, simulated: false };
      continue;
    }
    const plannedDays = rec?.plannedDate ? parseYmdDays(rec.plannedDate) : null;
    cursor = plannedDays !== null && plannedDays > cursor ? plannedDays : cursor + (s.order >= 1000 ? 10 : 7);
    const simYmd = ymdFromDays(cursor);
    const paletteIdx = (Number(simYmd.slice(0, 4)) * 12 + Number(simYmd.slice(5, 7))) % SIM_PALETTE.length;
    out[s.id] = { date: simYmd, plannedDate: rec?.plannedDate ?? '', color: SIM_PALETTE[paletteIdx], simulated: true };
  }
  return out;
}

function rectPolygon(cx: number, cy: number, halfW: number, halfD: number): Point2D[] {
  return [
    [cx - halfW, cy - halfD],
    [cx + halfW, cy - halfD],
    [cx + halfW, cy + halfD],
    [cx - halfW, cy + halfD],
  ];
}

function findMatchingShape(
  building: ProgressBuilding,
  shapes: readonly Site3DBuildingShape[],
  usedIndices: Set<number>,
): { shape: Site3DBuildingShape; index: number } | null {
  const label = buildingLabel(building.name).trim();
  const num = extractDongNumber(building.name);
  const matchers: ((shape: Site3DBuildingShape) => boolean)[] = [
    s => Boolean(s.id && s.id === building.id),
    s => s.dong.trim() === label || s.dong.trim() === building.name.trim(),
    s => num !== null && (s.num === num || extractDongNumber(s.dong) === num),
  ];
  for (const test of matchers) {
    for (let i = 0; i < shapes.length; i++) {
      if (!usedIndices.has(i) && test(shapes[i])) return { shape: shapes[i], index: i };
    }
  }
  return null;
}

function computePointBounds(pts: readonly Point2D[]): { minX: number; maxX: number; minY: number; maxY: number } | null {
  if (!pts.length) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const x = pts[i][0];
    const y = pts[i][1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

function computeSceneBounds(boundary: readonly Point2D[], buildings: readonly Resolved3DBuilding[]): { centerX: number; centerZ: number; span: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let hasPoint = false;
  const expand = (pts: readonly Point2D[]): void => {
    for (let i = 0; i < pts.length; i++) {
      const x = pts[i][0];
      const y = pts[i][1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      hasPoint = true;
    }
  };
  expand(boundary);
  for (const b of buildings) expand(b.polygon);
  if (!hasPoint) return { centerX: 0, centerZ: 0, span: 120 };
  return {
    centerX: (minX + maxX) / 2,
    centerZ: -((minY + maxY) / 2),
    span: Math.max(85, maxX - minX, maxY - minY),
  };
}

/** 타설현황 동 목록을 실측 도면 JSON과 매칭하고, 미등록 현장·동은 자동 격자 매스로 보완한다. */
export function resolve3DScene(
  buildings: readonly ProgressBuilding[],
  layout: Site3DLayout | null,
  fallbackDate: string,
): Resolved3DScene {
  const shapes = layout?.buildings ?? [];
  const used = new Set<number>();
  const matched: Resolved3DBuilding[] = [];
  const unmatched: ProgressBuilding[] = [];

  for (const b of buildings) {
    const hit = layout ? findMatchingShape(b, shapes, used) : null;
    if (hit) {
      used.add(hit.index);
      matched.push({
        building: b,
        label: buildingLabel(b.name),
        pinLabel: compact3DBuildingLabel(b.name),
        cx: hit.shape.cx,
        cy: hit.shape.cy,
        polygon: hit.shape.polygon,
        penthousePolygon: hit.shape.penthousePolygon,
        penthousePolygons: hit.shape.penthousePolygons,
        matchedFromCad: true,
        isHorizontalZone: isHorizontalStructure(b.name, b.stages),
        simRecords: buildSimRecords(b, fallbackDate),
      });
    } else {
      unmatched.push(b);
    }
  }

  // Place unmatched buildings in a clean architectural grid (offset outside CAD footprint if mixed)
  const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(unmatched.length))));
  const rows = Math.ceil(unmatched.length / cols);
  const spacingX = 52;
  const spacingY = 44;
  const layoutBounds = layout && matched.length > 0 ? computePointBounds(layout.siteBoundary) : null;
  const baseOffsetY = layoutBounds ? layoutBounds.minY - 42 : 0;

  unmatched.forEach((b, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const colsInRow = r === rows - 1 ? unmatched.length - r * cols : cols;
    const cx = (c - (colsInRow - 1) / 2) * spacingX;
    const cy = baseOffsetY - (r - (rows - 1) / 2) * spacingY;
    const horizontal = isHorizontalStructure(b.name, b.stages);
    matched.push({
      building: b,
      label: buildingLabel(b.name),
      pinLabel: compact3DBuildingLabel(b.name),
      cx,
      cy,
      polygon: horizontal ? rectPolygon(cx, cy, 16, 11) : rectPolygon(cx, cy, 18, 7.5),
      matchedFromCad: false,
      isHorizontalZone: horizontal,
      simRecords: buildSimRecords(b, fallbackDate),
    });
  });

  const siteBoundary = layout
    ? layout.siteBoundary
    : (() => {
      const b = computePointBounds(matched.flatMap(item => item.polygon));
      if (!b) return rectPolygon(0, 0, 60, 45);
      const minX = b.minX - 24;
      const maxX = b.maxX + 24;
      const minY = b.minY - 24;
      const maxY = b.maxY + 24;
      return [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]] as Point2D[];
    })();

  const contextBuildings = shapes.filter((_, idx) => !used.has(idx));
  const bounds = computeSceneBounds(siteBoundary, matched);

  return {
    hasCadLayout: Boolean(layout && matched.some(b => b.matchedFromCad)),
    siteBoundary,
    basementBoundary: layout?.basementBoundary ?? [],
    roads: layout?.roads ?? [],
    park: layout?.park ?? null,
    zoneDivider: layout?.zoneDivider ?? null,
    amenities: layout?.amenities ?? [],
    buildings: matched,
    contextBuildings,
    ...bounds,
  };
}

/** 기준일 슬라이더용 날짜 배열을 생성한다. */
export function build3DTimeline(
  buildings: readonly Resolved3DBuilding[],
  mode: Progress3DMode,
  fallbackDate: string,
): string[] {
  const dates: string[] = [];
  for (const item of buildings) {
    const map = mode === 'sim' ? item.simRecords : item.building.records;
    for (const rec of Object.values(map)) {
      if (rec?.date && validDate(rec.date)) dates.push(rec.date);
    }
  }
  dates.sort();
  if (!dates.length) return [validDate(fallbackDate) ? fallbackDate : todayYmd()];
  const minD = parseYmdDays(dates[0])!;
  const maxD = parseYmdDays(dates[dates.length - 1])!;
  const span = maxD - minD;
  const step = span > 260 ? 3 : span > 120 ? 2 : 1;
  const list: string[] = [];
  for (let d = minD; d <= maxD; d += step) list.push(ymdFromDays(d));
  const last = dates[dates.length - 1];
  if (list[list.length - 1] !== last) list.push(last);
  return list;
}

/** 타임라인이 갱신될 때 이전에 보고 있던 기준일(또는 최신 종료일)을 새 배열의 인덱스로 매핑한다. */
export function resolvePreservedTimelineIndex(
  nextTimeline: readonly string[],
  prevBasis: string,
  wasAtEnd: boolean,
): number {
  if (nextTimeline.length <= 1) return 0;
  if (wasAtEnd || !validDate(prevBasis)) return nextTimeline.length - 1;
  const exact = nextTimeline.indexOf(prevBasis);
  if (exact !== -1) return exact;
  let candidate = 0;
  for (let i = 0; i < nextTimeline.length; i++) {
    if (nextTimeline[i] <= prevBasis) candidate = i;
    else break;
  }
  return candidate;
}

/** 특정 기준일 시점의 전체 완료 층수·공정률·최고 완료 층을 계산한다. */
export function compute3DKpi(
  buildings: readonly Resolved3DBuilding[],
  basis: string,
  mode: Progress3DMode,
): Progress3DKpi {
  let done = 0;
  let total = 0;
  let topOrder = -Infinity;
  let topLabel = '-';
  for (const item of buildings) {
    const recMap = mode === 'sim' ? item.simRecords : item.building.records;
    for (const stage of item.building.stages) {
      total++;
      const rec = recMap[stage.id];
      if (rec?.date && rec.date <= basis) {
        done++;
        if (stage.order > topOrder) {
          topOrder = stage.order;
          topLabel = `${item.pinLabel} ${stage.name}`;
        }
      }
    }
  }
  const percent = total > 0 ? Math.round((done / total) * 1000) / 10 : 0;
  return { done, total, percent, topLabel };
}

/** 지상 타설은 아직 없고 지하 단계(버림·기초·B1F~)만 완료된 초기 현장인지 판별한다. */
export function hasOnlyBasementPours(
  buildings: readonly ProgressBuilding[],
  basis: string,
): boolean {
  let aboveDone = 0;
  let belowDone = 0;
  for (const b of buildings) {
    for (const stage of b.stages) {
      const rec = b.records[stage.id];
      if (!rec?.date || rec.date > basis) continue;
      if (stage.order < 0) belowDone++;
      else aboveDone++;
    }
  }
  return aboveDone === 0 && belowDone > 0;
}

export interface PngLabelSeed {
  text: string;
  sub: string;
  done: boolean;
  context: boolean;
  ax: number;
  ay: number;
  z: number;
  bw: number;
  bh: number;
}

export interface PngLabelBox extends PngLabelSeed {
  bx: number;
  by: number;
}

export interface PngLegendItem {
  label: string;
  color: string;
  glass: boolean;
}

function labelBoxCollides(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  placed: readonly PngLabelBox[],
  gapX: number,
  gapY: number,
): boolean {
  for (const prev of placed) {
    const dx = Math.abs(ax - prev.bx);
    const aTop = ay - ah;
    const pTop = prev.by - prev.bh;
    const overlapY = !(ay + gapY <= pTop || prev.by + gapY <= aTop);
    if (dx < (aw + prev.bw) * 0.5 + gapX && overlapY) {
      return true;
    }
  }
  return false;
}

/** PNG 캡처 시 겹치는 동 라벨을 뒤쪽 동부터 위로 이동하고, 상단 경계에 걸리면 좌우로 분산해 가독성을 확보한다. */
export function resolvePngLabelBoxes(
  seeds: readonly PngLabelSeed[],
  canvasW: number,
  canvasH: number,
  scale: number,
  safeTop: number,
  safeBottom = 14 * scale,
): PngLabelBox[] {
  const stem = 22 * scale;
  const gapX = 8 * scale;
  const gapY = 6 * scale;
  const pad = 14 * scale;
  const maxBy = Math.max(safeTop + 1, canvasH - safeBottom);
  const items: PngLabelBox[] = seeds
    .map(s => ({ ...s, bx: s.ax, by: s.ay - stem }))
    .sort((a, b) => a.z - b.z);

  const placed: PngLabelBox[] = [];
  for (const item of items) {
    const halfW = item.bw * 0.5;
    const minBx = halfW + pad;
    const maxBx = Math.max(minBx, canvasW - halfW - pad);
    const minBy = safeTop + item.bh;
    item.bx = Math.max(minBx, Math.min(maxBx, item.bx));
    item.by = Math.max(minBy, Math.min(maxBy, item.by));

    for (let iter = 0; iter < 6; iter++) {
      let collided = false;
      for (const prev of placed) {
        const dx = Math.abs(item.bx - prev.bx);
        const aTop = item.by - item.bh;
        const pTop = prev.by - prev.bh;
        if (dx < (item.bw + prev.bw) * 0.5 + gapX && !(item.by + gapY <= pTop || prev.by + gapY <= aTop)) {
          item.by = prev.by - prev.bh - gapY;
          collided = true;
        }
      }
      if (!collided) break;
    }

    item.by = Math.max(minBy, Math.min(maxBy, item.by));
    // 상단 경계에 막혀 여전히 겹치면 좌·우·하단 후보 위치를 탐색해 겹침을 해소한다.
    if (labelBoxCollides(item.bx, item.by, item.bw, item.bh, placed, gapX, gapY)) {
      const stepX = item.bw * 0.65 + gapX;
      const stepY = item.bh + gapY;
      const offsets: readonly [number, number][] = [
        [-stepX, 0], [stepX, 0], [-stepX, -stepY * 0.5], [stepX, -stepY * 0.5],
        [-stepX * 1.6, 0], [stepX * 1.6, 0], [0, stepY], [-stepX, stepY], [stepX, stepY],
      ];
      for (const [ox, oy] of offsets) {
        const cx = Math.max(minBx, Math.min(maxBx, item.bx + ox));
        const cy = Math.max(minBy, Math.min(maxBy, item.by + oy));
        if (!labelBoxCollides(cx, cy, item.bw, item.bh, placed, gapX, gapY)) {
          item.bx = cx;
          item.by = cy;
          break;
        }
      }
    }
    placed.push(item);
  }
  return placed;
}

export interface LivePinSeed {
  index: number;
  ax: number;
  ay: number;
  z: number;
  bw: number;
  bh: number;
  context: boolean;
}

export interface LivePinPlaced {
  index: number;
  ax: number;
  ay: number;
  px: number;
  py: number;
  zIndex: number;
  hasLeader: boolean;
}

/** 실시간 3D DOM 동 라벨의 거리순 z-index와 수직 충돌 회피·1px 지시선 여부를 계산한다. */
export function resolveLiveDomPinLayout(seeds: readonly LivePinSeed[]): LivePinPlaced[] {
  const gapX = 6;
  const gapY = 5;
  const sorted = [...seeds].sort((a, b) => {
    if (a.context !== b.context) return a.context ? 1 : -1;
    return a.z - b.z;
  });

  const placed: (LivePinPlaced & { bw: number; bh: number })[] = [];
  let activeRank = 0;
  let contextRank = 0;

  for (const seed of sorted) {
    const px = seed.ax;
    let py = seed.ay;
    for (let iter = 0; iter < 8; iter++) {
      let nextPy = py;
      for (const prev of placed) {
        const dx = Math.abs(px - prev.px);
        const aTop = nextPy - seed.bh;
        const pTop = prev.py - prev.bh;
        if (dx < (seed.bw + prev.bw) * 0.5 + gapX && !(nextPy + gapY <= pTop || prev.py + gapY <= aTop)) {
          nextPy = Math.min(nextPy, prev.py - prev.bh - gapY);
        }
      }
      if (nextPy === py) break;
      py = nextPy;
    }
    py = Math.max(seed.bh + 6, py);
    const zIndex = seed.context
      ? Math.max(10, 80 - contextRank++)
      : Math.max(90, 200 - activeRank++);
    placed.push({
      index: seed.index,
      ax: seed.ax,
      ay: seed.ay,
      px,
      py,
      zIndex,
      hasLeader: seed.ay - py >= 6,
      bw: seed.bw,
      bh: seed.bh,
    });
  }

  return placed.map(({ index, ax, ay, px, py, zIndex, hasLeader }) => ({
    index,
    ax,
    ay,
    px,
    py,
    zIndex,
    hasLeader,
  }));
}

export interface PlanTouchTransformInput {
  centerX: number;
  centerZ: number;
  zoom: number;
  halfW: number;
  halfH: number;
  rectLeft: number;
  rectTop: number;
  rectW: number;
  rectH: number;
  prevMidX: number;
  prevMidY: number;
  nextMidX: number;
  nextMidY: number;
  prevDist: number;
  nextDist: number;
  minZoom?: number;
  maxZoom?: number;
}

export interface PlanTouchTransformResult {
  centerX: number;
  centerZ: number;
  zoom: number;
  changed: boolean;
}

/** 평면(직교) 모드에서 두 손가락 핀치 줌과 중심점 이동을 손가락 기준 월드 좌표로 계산한다. */
export function computePlanTouchTransform(input: PlanTouchTransformInput): PlanTouchTransformResult {
  const { centerX, centerZ, zoom, halfW, halfH, rectLeft, rectTop, rectW, rectH } = input;
  if (rectW <= 0 || rectH <= 0 || zoom <= 0) {
    return { centerX, centerZ, zoom, changed: false };
  }
  const minZoom = input.minZoom ?? 0.45;
  const maxZoom = input.maxZoom ?? 6;
  const prevNdcX = ((input.prevMidX - rectLeft) / rectW) * 2 - 1;
  const prevNdcY = -((input.prevMidY - rectTop) / rectH) * 2 + 1;
  const worldX = centerX + (prevNdcX * halfW) / zoom;
  const worldZ = centerZ - (prevNdcY * halfH) / zoom;

  const nextZoom = input.prevDist >= 10 && input.nextDist >= 10
    ? Math.max(minZoom, Math.min(maxZoom, zoom * (input.nextDist / input.prevDist)))
    : zoom;
  const nextNdcX = ((input.nextMidX - rectLeft) / rectW) * 2 - 1;
  const nextNdcY = -((input.nextMidY - rectTop) / rectH) * 2 + 1;
  const nextCenterX = worldX - (nextNdcX * halfW) / nextZoom;
  const nextCenterZ = worldZ + (nextNdcY * halfH) / nextZoom;
  const changed = Math.abs(nextZoom - zoom) > 1e-4
    || Math.abs(nextCenterX - centerX) > 1e-4
    || Math.abs(nextCenterZ - centerZ) > 1e-4;
  return { centerX: nextCenterX, centerZ: nextCenterZ, zoom: nextZoom, changed };
}

/** 고해상도 3D PNG 캡처 시 기기 GPU 한계와 메모리 안전 범위 안에서 목표 픽셀 배율을 산출한다. */
export function compute3DExportPixelRatio(
  viewW: number,
  viewH: number,
  currentDpr: number,
  maxTextureSize: number,
  isCompact: boolean,
): number {
  const safeW = Math.max(1, viewW);
  const safeH = Math.max(1, viewH);
  const safeDpr = Number.isFinite(currentDpr) && currentDpr > 0 ? currentDpr : 1;
  const safeMaxTex = Number.isFinite(maxTextureSize) && maxTextureSize >= 512 ? maxTextureSize : 4096;

  const longEdge = Math.max(safeW, safeH);
  const targetLongEdge = isCompact ? 1920 : 2560;
  const maxLongEdge = Math.min(safeMaxTex, isCompact ? 2400 : 3200);
  const maxPixels = isCompact ? 6_000_000 : 10_000_000;
  const minRatio = isCompact ? Math.max(safeDpr, 2.5) : Math.max(safeDpr, 2);

  const desired = Math.max(minRatio, targetLongEdge / longEdge);
  const capByEdge = maxLongEdge / longEdge;
  const capByArea = Math.sqrt(maxPixels / (safeW * safeH));
  const capByTex = safeMaxTex / longEdge;
  const safeMax = Math.min(capByEdge, capByArea, capByTex);

  if (safeMax <= 0) return safeDpr;
  const resolved = Math.min(desired, safeMax);
  return Math.max(Math.min(safeDpr, capByTex), Math.round(resolved * 100) / 100);
}

/** 3D 테마와 실제 사용 월 목록에 맞는 PNG 범례 항목 배열을 생성한다. */
export function buildPngLegendItems(
  theme: Progress3DTheme,
  usedMonths: readonly [string, string][],
): PngLegendItem[] {
  if (theme === 'month' && usedMonths.length > 0) {
    return [
      ...usedMonths.map(([ym, color]) => ({
        label: `${ym.slice(2, 4)}.${ym.slice(5, 7)}월`,
        color,
        glass: false,
      })),
      { label: '미타설', color: '', glass: true },
    ];
  }
  return [
    { label: '최근 타설', color: '#EA580C', glass: false },
    { label: '타설 완료', color: theme === 'dark' ? '#D6D9E0' : '#EFECE4', glass: false },
    { label: '미타설', color: '', glass: true },
  ];
}

/** 3D 동·층의 최근 타설(주황) 강조와 최상단 활성 지붕 덮개 표시 여부를 판별한다. 100% 완공 동은 모두 끈다. */
export function resolve3DFloorHighlight(
  poured: boolean,
  recDays: number | null,
  basisDays: number,
  isTopPoured: boolean,
  isBuildingComplete: boolean,
): { isRecent: boolean; isActiveCap: boolean } {
  if (isBuildingComplete) {
    return { isRecent: false, isActiveCap: false };
  }
  const isRecent = poured
    && recDays !== null
    && basisDays - recDays >= 0
    && basisDays - recDays <= 21;
  return {
    isRecent,
    isActiveCap: isTopPoured,
  };
}

function pointInPolygon2D(px: number, py: number, poly: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function distPointToSegSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return (px - qx) * (px - qx) + (py - qy) * (py - qy);
}

function minDistToPolygonEdges(px: number, py: number, poly: readonly Point2D[]): number {
  let minSq = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = distPointToSegSq(px, py, poly[j][0], poly[j][1], poly[i][0], poly[i][1]);
    if (d < minSq) minSq = d;
  }
  return Math.sqrt(minSq);
}

function segmentsProperlyIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const cross = (ux: number, uy: number, vx: number, vy: number): number => ux * vy - uy * vx;
  const d1 = cross(bx - ax, by - ay, cx - ax, cy - ay);
  const d2 = cross(bx - ax, by - ay, dx - ax, dy - ay);
  const d3 = cross(dx - cx, dy - cy, ax - cx, ay - cy);
  const d4 = cross(dx - cx, dy - cy, bx - cx, by - cy);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9))
    && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}

function isPolygonContainedIn(inner: readonly Point2D[], outer: readonly Point2D[]): boolean {
  const n = inner.length;
  if (n < 3) return false;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    const a = inner[i];
    const b = inner[(i + 1) % n];
    sx += a[0];
    sy += a[1];
    if (!pointInPolygon2D(a[0], a[1], outer)) return false;
    if (!pointInPolygon2D((a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, outer)) return false;
    for (let j = 0, k = outer.length - 1; j < outer.length; k = j++) {
      if (segmentsProperlyIntersect(a[0], a[1], b[0], b[1], outer[k][0], outer[k][1], outer[j][0], outer[j][1])) {
        return false;
      }
    }
  }
  return pointInPolygon2D(sx / n, sy / n, outer);
}

function findInteriorPole(poly: readonly Point2D[]): { x: number; y: number; radius: number } {
  const b = computePointBounds(poly);
  if (!b) return { x: 0, y: 0, radius: 1 };
  const steps = 24;
  const stepX = (b.maxX - b.minX) / steps;
  const stepY = (b.maxY - b.minY) / steps;
  let bestX = (b.minX + b.maxX) * 0.5;
  let bestY = (b.minY + b.maxY) * 0.5;
  let bestR = -1;
  for (let ix = 0; ix <= steps; ix++) {
    const x = b.minX + ix * stepX;
    for (let iy = 0; iy <= steps; iy++) {
      const y = b.minY + iy * stepY;
      if (!pointInPolygon2D(x, y, poly)) continue;
      const r = minDistToPolygonEdges(x, y, poly);
      if (r > bestR) { bestR = r; bestX = x; bestY = y; }
    }
  }
  if (bestR < 0) return { x: bestX, y: bestY, radius: 0.5 };
  let rx = stepX;
  let ry = stepY;
  for (let iter = 0; iter < 2; iter++) {
    const subX = rx * 0.5;
    const subY = ry * 0.5;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        const x = bestX + dx * subX;
        const y = bestY + dy * subY;
        if (!pointInPolygon2D(x, y, poly)) continue;
        const r = minDistToPolygonEdges(x, y, poly);
        if (r > bestR) { bestR = r; bestX = x; bestY = y; }
      }
    }
    rx = subX;
    ry = subY;
  }
  return { x: bestX, y: bestY, radius: bestR };
}

function orientedRect(cx: number, cy: number, hw: number, hd: number, cosA: number, sinA: number): Point2D[] {
  const ux = cosA * hw;
  const uy = sinA * hw;
  const vx = -sinA * hd;
  const vy = cosA * hd;
  return [
    [cx - ux - vx, cy - uy - vy],
    [cx + ux - vx, cy + uy - vy],
    [cx + ux + vx, cy + uy + vy],
    [cx - ux + vx, cy - uy + vy],
  ];
}

function buildInscribedPenthouseRect(poly: readonly Point2D[]): Point2D[] {
  const pole = findInteriorPole(poly);
  const b = computePointBounds(poly);
  const spanX = b ? b.maxX - b.minX : 20;
  const spanY = b ? b.maxY - b.minY : 20;
  const maxHw = Math.min(9.5, Math.max(4.5, spanX * 0.24));
  const maxHd = Math.min(6.5, Math.max(3.5, spanY * 0.18));
  let bestPoly: Point2D[] | null = null;
  let bestArea = 0;

  for (let k = 0; k < 8; k++) {
    const ang = (k * Math.PI) / 8;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    let lo = 0.2;
    let hi = 1.0;
    let validScale = 0;
    for (let it = 0; it < 10; it++) {
      const mid = (lo + hi) * 0.5;
      const cand = orientedRect(pole.x, pole.y, maxHw * mid, maxHd * mid, cosA, sinA);
      if (isPolygonContainedIn(cand, poly)) {
        validScale = mid;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    if (validScale > 0) {
      const hw = maxHw * validScale;
      const hd = maxHd * validScale;
      const area = 4 * hw * hd;
      if (area > bestArea) {
        bestArea = area;
        bestPoly = orientedRect(pole.x, pole.y, hw, hd, cosA, sinA);
      }
    }
  }
  if (bestPoly) return bestPoly;
  const safeHalf = Math.max(0.5, pole.radius * 0.65);
  return rectPolygon(pole.x, pole.y, safeHalf, safeHalf);
}

/** 주동 옥탑(PH) 폴리곤 목록을 반환한다. 실측 옥탑이 없으면 오목 주동에서도 옥상 밖으로 뜨지 않는 내부 폴리곤을 생성한다. */
export function computeSafePenthousePolygons(
  polygon: readonly Point2D[],
  explicitMulti?: readonly (readonly Point2D[])[],
  explicitSingle?: readonly Point2D[],
): Point2D[][] {
  if (explicitMulti && explicitMulti.length > 0) {
    const valid = explicitMulti.filter(p => p.length >= 3).map(p => p.map(([x, y]): Point2D => [x, y]));
    if (valid.length > 0) return valid;
  }
  if (explicitSingle && explicitSingle.length >= 3) {
    return [explicitSingle.map(([x, y]): Point2D => [x, y])];
  }
  if (polygon.length < 3) return [];
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < polygon.length; i++) {
    cx += polygon[i][0];
    cy += polygon[i][1];
  }
  cx /= polygon.length;
  cy /= polygon.length;
  const scaled: Point2D[] = polygon.map(([x, y]): Point2D => [cx + (x - cx) * 0.56, cy + (y - cy) * 0.56]);
  if (isPolygonContainedIn(scaled, polygon)) return [scaled];
  return [buildInscribedPenthouseRect(polygon)];
}
