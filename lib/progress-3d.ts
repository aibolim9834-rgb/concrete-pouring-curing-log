import { buildingLabel, ProgressBuilding, ProgressRecord, ProgressStage, validDate } from './pouring-progress';

export type Point2D = [number, number];
export type Progress3DTheme = 'dark' | 'maquette' | 'month';
export type Progress3DMode = 'actual' | 'sim';
export type Progress3DSun = 'morning' | 'noon' | 'golden';

export interface Site3DRoad {
  cx: number;
  cz: number;
  width: number;
  depth: number;
}

export interface Site3DPark {
  cx: number;
  cz: number;
  rx: number;
  rz: number;
}

export interface Site3DAmenity {
  area: number;
  polygon: Point2D[];
  height?: number;
}

export interface Site3DBuildingShape {
  id?: string;
  dong: string;
  num?: number;
  zone?: 1 | 2;
  cx: number;
  cy: number;
  polygon: Point2D[];
  penthousePolygon?: Point2D[];
  contextFloors?: number;
}

export interface Site3DLayout {
  version: 1;
  siteId: string;
  siteName: string;
  siteBoundary: Point2D[];
  basementBoundary?: Point2D[];
  roads?: Site3DRoad[];
  park?: Site3DPark;
  zoneDivider?: [Point2D, Point2D];
  amenities?: Site3DAmenity[];
  buildings: Site3DBuildingShape[];
}

export interface SimFloorRecord {
  date: string;
  plannedDate: string;
  color: string;
  simulated: boolean;
}

export interface Resolved3DBuilding {
  building: ProgressBuilding;
  label: string;
  cx: number;
  cy: number;
  polygon: Point2D[];
  penthousePolygon?: Point2D[];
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

/** 동 이름에서 대표 숫자 동 번호(예: "101동(4type)" -> 101)를 추출한다. */
export function extractDongNumber(name: string): number | null {
  const match = name.trim().match(/^(\d{3,4})\s*(?:동|$|\()/);
  return match ? Number(match[1]) : null;
}

/** 주차장 구간·공동구 등 수평 확장형 비아파트 구조물 여부를 판별한다. */
export function isHorizontalStructure(name: string, stages: readonly ProgressStage[]): boolean {
  if (HORIZONTAL_PATTERN.test(name)) return true;
  const aboveCount = stages.filter(s => s.order > 0 && s.order < 1000).length;
  return aboveCount <= 3 && stages.length > 0;
}

function isPoint2D(value: unknown): value is Point2D {
  return Array.isArray(value)
    && value.length === 2
    && typeof value[0] === 'number'
    && Number.isFinite(value[0])
    && typeof value[1] === 'number'
    && Number.isFinite(value[1]);
}

function isPolygon(value: unknown): value is Point2D[] {
  return Array.isArray(value) && value.length >= 3 && value.every(isPoint2D);
}

/** 외부에서 로드한 3D 도면 JSON이 유효한 Site3DLayout인지 검증한다. */
export function validateSite3DLayout(raw: unknown): Site3DLayout | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1 || typeof obj.siteId !== 'string' || !isPolygon(obj.siteBoundary) || !Array.isArray(obj.buildings)) {
    return null;
  }
  const buildings: Site3DBuildingShape[] = [];
  for (const item of obj.buildings) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.dong !== 'string' || typeof rec.cx !== 'number' || typeof rec.cy !== 'number' || !isPolygon(rec.polygon)) {
      continue;
    }
    buildings.push({
      id: typeof rec.id === 'string' ? rec.id : undefined,
      dong: rec.dong,
      num: typeof rec.num === 'number' ? rec.num : extractDongNumber(rec.dong) ?? undefined,
      zone: rec.zone === 2 ? 2 : 1,
      cx: rec.cx,
      cy: rec.cy,
      polygon: rec.polygon,
      penthousePolygon: isPolygon(rec.penthousePolygon) ? rec.penthousePolygon : undefined,
      contextFloors: typeof rec.contextFloors === 'number' && rec.contextFloors > 0 ? rec.contextFloors : undefined,
    });
  }
  if (!buildings.length) return null;
  return {
    version: 1,
    siteId: obj.siteId,
    siteName: typeof obj.siteName === 'string' ? obj.siteName : '',
    siteBoundary: obj.siteBoundary,
    basementBoundary: isPolygon(obj.basementBoundary) ? obj.basementBoundary : undefined,
    roads: Array.isArray(obj.roads) ? (obj.roads as Site3DRoad[]) : undefined,
    park: obj.park && typeof obj.park === 'object' ? (obj.park as Site3DPark) : undefined,
    zoneDivider: Array.isArray(obj.zoneDivider) && obj.zoneDivider.length === 2 && isPoint2D(obj.zoneDivider[0]) && isPoint2D(obj.zoneDivider[1])
      ? [obj.zoneDivider[0], obj.zoneDivider[1]]
      : undefined,
    amenities: Array.isArray(obj.amenities)
      ? (obj.amenities as Site3DAmenity[]).filter(a => a && isPolygon(a.polygon))
      : undefined,
    buildings,
  };
}

/** 실제 타설 기록 뒤에 미타설 층을 7일(옥탑 10일) 주기로 이어 붙인 완공 시뮬레이션 기록을 생성한다. */
export function buildSimRecords(building: ProgressBuilding, fallbackStart = '2026-12-14'): Record<string, SimFloorRecord> {
  const sorted = [...building.stages].sort((a, c) => a.order - c.order);
  let lastDays = parseYmdDays(fallbackStart) ?? parseYmdDays('2026-12-14')!;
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

function computeSceneBounds(boundary: readonly Point2D[], buildings: readonly Resolved3DBuilding[]): { centerX: number; centerZ: number; span: number } {
  const pts: Point2D[] = [...boundary];
  for (const b of buildings) pts.push(...b.polygon);
  if (!pts.length) return { centerX: 0, centerZ: 0, span: 120 };
  const xs = pts.map(p => p[0]);
  const ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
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
        cx: hit.shape.cx,
        cy: hit.shape.cy,
        polygon: hit.shape.polygon,
        penthousePolygon: hit.shape.penthousePolygon,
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
  const baseOffsetY = layout && matched.length > 0
    ? Math.min(...layout.siteBoundary.map(p => p[1])) - 42
    : 0;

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
      const allPts = matched.flatMap(b => b.polygon);
      if (!allPts.length) return rectPolygon(0, 0, 60, 45);
      const minX = Math.min(...allPts.map(p => p[0])) - 24;
      const maxX = Math.max(...allPts.map(p => p[0])) + 24;
      const minY = Math.min(...allPts.map(p => p[1])) - 24;
      const maxY = Math.max(...allPts.map(p => p[1])) + 24;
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
  if (!dates.length) return [validDate(fallbackDate) ? fallbackDate : '2026-12-14'];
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
          topLabel = `${item.label} ${stage.name}`;
        }
      }
    }
  }
  const percent = total > 0 ? Math.round((done / total) * 1000) / 10 : 0;
  return { done, total, percent, topLabel };
}
