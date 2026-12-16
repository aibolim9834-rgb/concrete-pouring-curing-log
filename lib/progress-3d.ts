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
  pinLabel: string;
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

/** 로컬 시간대 기준 오늘 날짜(YYYY-MM-DD)를 반환한다. */
export function todayYmd(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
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

/** 동 이름에서 대표 숫자 동 번호(예: "101동(4type)" -> 101)를 추출한다. */
export function extractDongNumber(name: string): number | null {
  const match = name.trim().match(/^(\d{3,4})\s*(?:동|$|\()/);
  return match ? Number(match[1]) : null;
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

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPositiveNumber(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isPoint2D(value: unknown): value is Point2D {
  return Array.isArray(value)
    && value.length === 2
    && isFiniteNumber(value[0])
    && isFiniteNumber(value[1]);
}

function isPolygon(value: unknown): value is Point2D[] {
  return Array.isArray(value) && value.length >= 3 && value.every(isPoint2D);
}

function parseRoad(raw: unknown): Site3DRoad | null {
  if (!isPlainObject(raw)) return null;
  if (!isFiniteNumber(raw.cx) || !isFiniteNumber(raw.cz) || !isPositiveNumber(raw.width) || !isPositiveNumber(raw.depth)) {
    return null;
  }
  return { cx: raw.cx, cz: raw.cz, width: raw.width, depth: raw.depth };
}

function parsePark(raw: unknown): Site3DPark | null {
  if (!isPlainObject(raw)) return null;
  if (!isFiniteNumber(raw.cx) || !isFiniteNumber(raw.cz) || !isPositiveNumber(raw.rx) || !isPositiveNumber(raw.rz)) {
    return null;
  }
  return { cx: raw.cx, cz: raw.cz, rx: raw.rx, rz: raw.rz };
}

function parseAmenity(raw: unknown): Site3DAmenity | null {
  if (!isPlainObject(raw) || !isPolygon(raw.polygon)) return null;
  const area = isFiniteNumber(raw.area) && raw.area >= 0 ? raw.area : 0;
  const height = isPositiveNumber(raw.height) ? raw.height : undefined;
  return { area, polygon: raw.polygon, height };
}

/** 외부에서 로드한 3D 도면 JSON이 유효한 Site3DLayout인지 검증한다. */
export function validateSite3DLayout(raw: unknown): Site3DLayout | null {
  if (!isPlainObject(raw)) return null;
  if (raw.version !== 1 || typeof raw.siteId !== 'string' || !isPolygon(raw.siteBoundary) || !Array.isArray(raw.buildings)) {
    return null;
  }
  const buildings: Site3DBuildingShape[] = [];
  for (const item of raw.buildings) {
    if (!isPlainObject(item)) continue;
    if (typeof item.dong !== 'string' || !isFiniteNumber(item.cx) || !isFiniteNumber(item.cy) || !isPolygon(item.polygon)) {
      continue;
    }
    buildings.push({
      id: typeof item.id === 'string' ? item.id : undefined,
      dong: item.dong,
      num: isFiniteNumber(item.num) ? item.num : extractDongNumber(item.dong) ?? undefined,
      zone: item.zone === 2 ? 2 : 1,
      cx: item.cx,
      cy: item.cy,
      polygon: item.polygon,
      penthousePolygon: isPolygon(item.penthousePolygon) ? item.penthousePolygon : undefined,
      contextFloors: isPositiveNumber(item.contextFloors) ? item.contextFloors : undefined,
    });
  }
  if (!buildings.length) return null;
  const roads = Array.isArray(raw.roads)
    ? raw.roads.map(parseRoad).filter((r): r is Site3DRoad => r !== null)
    : undefined;
  const amenities = Array.isArray(raw.amenities)
    ? raw.amenities.map(parseAmenity).filter((a): a is Site3DAmenity => a !== null)
    : undefined;
  return {
    version: 1,
    siteId: raw.siteId,
    siteName: typeof raw.siteName === 'string' ? raw.siteName : '',
    siteBoundary: raw.siteBoundary,
    basementBoundary: isPolygon(raw.basementBoundary) ? raw.basementBoundary : undefined,
    roads,
    park: parsePark(raw.park) ?? undefined,
    zoneDivider: Array.isArray(raw.zoneDivider) && raw.zoneDivider.length === 2 && isPoint2D(raw.zoneDivider[0]) && isPoint2D(raw.zoneDivider[1])
      ? [raw.zoneDivider[0], raw.zoneDivider[1]]
      : undefined,
    amenities,
    buildings,
  };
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

/** public/site-3d/<siteId>.json 실측 CAD 배치도가 배포된 현장 ID 목록 */
export const CAD_SITE_IDS: ReadonlySet<string> = new Set([
  '049a3f6b-bdbc-477e-8908-fc58ecaa55cb',
  '1e228e5d-a69d-43d1-8193-13bcdaca3f09',
  '1e51ea86-5e2b-4c4c-976a-f4f36eae7468',
  '2e8810f2-1f3e-490f-9812-86e8fa0a9962',
  '4c3ae6a5-5d25-4abb-be04-cc7d53863242',
  '50e878f3-6ed0-4a2a-9d71-bf084a4933b0',
  '8b27a12b-baf8-48f8-8663-d8b00339b8b9',
  '90b8a0f8-674e-4b68-9f79-ca06b6fd7bc2',
  '95b5a74c-0d18-447f-b4b8-f41791bf0cc1',
  'db20c5cd-9781-4b50-84bb-ef6f3e5154c4',
  'e2b64a54-5b36-4c88-aff8-9f9cae65dcab',
]);

/** 해당 현장에 실측 CAD 3D JSON이 배포되어 있는지 확인한다. */
export function hasSite3DCadLayout(siteId: string): boolean {
  return Boolean(siteId) && CAD_SITE_IDS.has(siteId);
}

const siteLayoutCache = new Map<string, Site3DLayout | null>();
const siteLayoutInFlight = new Map<string, Promise<Site3DLayout | null>>();

/** 메모리에 캐시된 현장 3D 배치도를 조회한다(미등록 현장은 즉시 null, 미조회 등록 현장은 undefined). */
export function getCachedSite3DLayout(siteId: string): Site3DLayout | null | undefined {
  if (!hasSite3DCadLayout(siteId)) return null;
  return siteLayoutCache.has(siteId) ? siteLayoutCache.get(siteId) : undefined;
}

/** 현장 3D 배치도 JSON을 중복 요청 없이 로드하고 결과를 메모리 캐시에 보관한다. */
export async function loadSite3DLayout(siteId: string): Promise<Site3DLayout | null> {
  if (!hasSite3DCadLayout(siteId)) return null;
  if (siteLayoutCache.has(siteId)) return siteLayoutCache.get(siteId) ?? null;
  const pending = siteLayoutInFlight.get(siteId);
  if (pending) return pending;

  const task = (async (): Promise<Site3DLayout | null> => {
    try {
      // 세션 내 중복 호출은 siteLayoutCache가 막고, 재방문 시에는 ETag 검증으로 최신 CAD JSON을 즉시 반영한다.
      const res = await fetch(`/site-3d/${encodeURIComponent(siteId)}.json`, { cache: 'no-cache' });
      if (!res.ok) {
        if (res.status === 404) siteLayoutCache.set(siteId, null);
        return null;
      }
      const json: unknown = await res.json();
      const layout = validateSite3DLayout(json);
      siteLayoutCache.set(siteId, layout);
      return layout;
    } catch {
      return null;
    } finally {
      siteLayoutInFlight.delete(siteId);
    }
  })();

  siteLayoutInFlight.set(siteId, task);
  return task;
}

/** 3D 보기 버튼 호버·포커스 시 현장 배치도 JSON을 미리 불러온다. */
export function prefetchSite3DLayout(siteId: string): void {
  if (!hasSite3DCadLayout(siteId) || siteLayoutCache.has(siteId) || siteLayoutInFlight.has(siteId)) return;
  void loadSite3DLayout(siteId);
}

/** 단위 테스트용으로 현장 3D 배치도 메모리 캐시를 초기화한다. */
export function clearSite3DLayoutCache(): void {
  siteLayoutCache.clear();
  siteLayoutInFlight.clear();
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

/** 카메라→타깃 수평 벡터(dx, dz)에서 진북(-Z) 기준 2D 나침반 회전각(0.1도 단위)을 계산한다. */
export function compute3DCompassDegrees(dx: number, dz: number): number {
  if (Math.hypot(dx, dz) < 1e-6) return 0;
  const deg = Math.round(((Math.atan2(dx, dz) * 180) / Math.PI) * 10) / 10;
  return Object.is(deg, -0) ? 0 : deg;
}

/** 프레임 간격(dtSec, 초)에 관계없이 동일한 물리 감속을 유지하는 OrbitControls 감쇠 계수를 계산한다. */
export function computeOrbitDampingFactor(dtSec: number, rate = 2.7): number {
  if (!Number.isFinite(dtSec) || dtSec <= 0) return 1 - Math.exp(-rate / 60);
  const clampedDt = Math.min(0.05, dtSec);
  return 1 - Math.exp(-rate * clampedDt);
}

/** 휠 확대·축소 잔여량에서 프레임률 독립 지수 감쇠 한 스텝과 남은 잔여량을 계산한다. */
export function computeWheelZoomStep(
  remaining: number,
  dtSec: number,
  rate = 9.5,
  epsilon = 0.0003,
): { step: number; nextRemaining: number } {
  if (!Number.isFinite(remaining) || remaining === 0) {
    return { step: 0, nextRemaining: 0 };
  }
  const factor = computeOrbitDampingFactor(dtSec, rate);
  let step = remaining * factor;
  let nextRemaining = remaining - step;
  if (Math.abs(nextRemaining) < epsilon) {
    step += nextRemaining;
    nextRemaining = 0;
  }
  return { step, nextRemaining };
}

/** 휠 입력을 누적하되 반대 방향 입력이 들어오면 이전 방향 잔여 관성을 비워 즉시 방향을 전환한다. */
export function accumulateWheelZoomRemaining(
  current: number,
  delta: number,
  maxRemaining = 1.4,
): number {
  if (!Number.isFinite(delta) || delta === 0) {
    return Number.isFinite(current) ? current : 0;
  }
  const base = Number.isFinite(current) && Math.sign(current) === Math.sign(delta) ? current : 0;
  return Math.max(-maxRemaining, Math.min(maxRemaining, base + delta));
}

/** 시작·도착 카메라 포즈 사이를 직선 관통 대신 최단 방위각 구면 원호로 보간한다. */
export function interpolateOrbitArc(
  p0: readonly [number, number, number],
  t0: readonly [number, number, number],
  p1: readonly [number, number, number],
  t1: readonly [number, number, number],
  ease: number,
): CameraPose3D {
  const k = Math.max(0, Math.min(1, ease));
  const tx = t0[0] + (t1[0] - t0[0]) * k;
  const ty = t0[1] + (t1[1] - t0[1]) * k;
  const tz = t0[2] + (t1[2] - t0[2]) * k;

  const dx0 = p0[0] - t0[0];
  const dy0 = p0[1] - t0[1];
  const dz0 = p0[2] - t0[2];
  const r0 = Math.hypot(dx0, dy0, dz0);
  const dx1 = p1[0] - t1[0];
  const dy1 = p1[1] - t1[1];
  const dz1 = p1[2] - t1[2];
  const r1 = Math.hypot(dx1, dy1, dz1);

  if (r0 < 1e-4 || r1 < 1e-4) {
    return {
      pos: [
        p0[0] + (p1[0] - p0[0]) * k,
        p0[1] + (p1[1] - p0[1]) * k,
        p0[2] + (p1[2] - p0[2]) * k,
      ],
      target: [tx, ty, tz],
    };
  }

  const phi0 = Math.acos(Math.max(-1, Math.min(1, dy0 / r0)));
  const phi1 = Math.acos(Math.max(-1, Math.min(1, dy1 / r1)));
  const theta0 = Math.atan2(dx0, dz0);
  const theta1 = Math.atan2(dx1, dz1);
  let dTheta = theta1 - theta0;
  while (dTheta > Math.PI) dTheta -= Math.PI * 2;
  while (dTheta < -Math.PI) dTheta += Math.PI * 2;

  const r = r0 + (r1 - r0) * k;
  const phi = phi0 + (phi1 - phi0) * k;
  const theta = theta0 + dTheta * k;
  const sinPhi = Math.sin(phi);
  return {
    pos: [
      tx + r * sinPhi * Math.sin(theta),
      ty + r * Math.cos(phi),
      tz + r * sinPhi * Math.cos(theta),
    ],
    target: [tx, ty, tz],
  };
}

export interface FrontCameraBuildingInput {
  cx: number;
  cy: number;
  polygon: readonly Point2D[];
  height: number;
}

interface ProjectedFrontFootprint {
  uMin: number;
  uMax: number;
  uMid: number;
  w: number;
  dMin: number;
  dMax: number;
  dMid: number;
  h: number;
}

function projectFootprintAlongAxis(
  b: FrontCameraBuildingInput,
  centerX: number,
  centerZ: number,
  ux: number,
  uz: number,
  vx: number,
  vz: number,
): ProjectedFrontFootprint {
  let uMin = Infinity;
  let uMax = -Infinity;
  let dMin = Infinity;
  let dMax = -Infinity;
  const pts = b.polygon.length > 0 ? b.polygon : ([[b.cx, b.cy]] as readonly Point2D[]);
  for (const [px, py] of pts) {
    const rx = px - centerX;
    const rz = -py - centerZ;
    const u = rx * ux + rz * uz;
    const d = rx * vx + rz * vz;
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (d < dMin) dMin = d;
    if (d > dMax) dMax = d;
  }
  return {
    uMin,
    uMax,
    uMid: (uMin + uMax) / 2,
    w: Math.max(6, uMax - uMin),
    dMin,
    dMax,
    dMid: (dMin + dMax) / 2,
    h: Math.max(6, b.height),
  };
}

function scoreFrontAzimuth(
  buildings: readonly FrontCameraBuildingInput[],
  contextBuildings: readonly Pick<Site3DBuildingShape, 'cx' | 'cy'>[],
  centerX: number,
  centerZ: number,
  rad: number,
): { score: number; uMin: number; uMax: number; dMin: number; dMax: number } {
  const vx = Math.sin(rad);
  const vz = Math.cos(rad);
  const ux = Math.cos(rad);
  const uz = -Math.sin(rad);
  const proj = buildings.map(b => projectFootprintAlongAxis(b, centerX, centerZ, ux, uz, vx, vz));
  const uMin = Math.min(...proj.map(p => p.uMin));
  const uMax = Math.max(...proj.map(p => p.uMax));
  const dMin = Math.min(...proj.map(p => p.dMin));
  const dMax = Math.max(...proj.map(p => p.dMax));
  const spanU = Math.max(10, uMax - uMin);
  const spanD = Math.max(1, dMax - dMin);

  if (proj.length === 1) {
    const obliqueScore = spanU * 1.5 + Math.min(spanU * 0.42, spanD) * 0.9;
    let ctxPen = 0;
    for (const cb of contextBuildings) {
      const rx = cb.cx - centerX;
      const rz = -cb.cy - centerZ;
      const cu = rx * ux + rz * uz;
      const cd = rx * vx + rz * vz;
      if (cd > proj[0].dMid + 8 && Math.abs(cu - proj[0].uMid) < proj[0].w * 1.3) ctxPen += 70;
    }
    return { score: obliqueScore - ctxPen + Math.cos(rad) * 8 + Math.sin(rad) * 3, uMin, uMax, dMin, dMax };
  }

  let overlapPen = 0;
  let sepPen = 0;
  for (let i = 0; i < proj.length; i++) {
    for (let k = i + 1; k < proj.length; k++) {
      const front = proj[i].dMid >= proj[k].dMid ? proj[i] : proj[k];
      const back = front === proj[i] ? proj[k] : proj[i];
      const ov = Math.max(0, Math.min(front.uMax, back.uMax) - Math.max(front.uMin, back.uMin));
      if (ov > 0) {
        const ratio = ov / Math.min(front.w, back.w);
        const heightWeight = front.h >= back.h * 0.92 ? 1.5 : 0.75 + 0.75 * (front.h / Math.max(1, back.h));
        overlapPen += ratio * ratio * 160 * heightWeight;
      }
      const cGap = Math.abs(front.uMid - back.uMid);
      if (cGap < 14) sepPen += (14 - cGap) * 2.2;
    }
  }
  const avgH = proj.reduce((s, p) => s + p.h, 0) / proj.length;
  let stadiumBonus = 0;
  for (const p of proj) {
    stadiumBonus -= ((p.h - avgH) * p.dMid) / Math.max(40, spanU) * 0.6;
  }
  let ctxBlockPen = 0;
  for (const cb of contextBuildings) {
    const rx = cb.cx - centerX;
    const rz = -cb.cy - centerZ;
    const cu = rx * ux + rz * uz;
    const cd = rx * vx + rz * vz;
    for (const a of proj) {
      if (cd > a.dMid + 8 && Math.abs(cu - a.uMid) < a.w * 1.3) {
        ctxBlockPen += 70;
      }
    }
  }
  const sunBonus = Math.cos(rad) * 8 + Math.sin(rad) * 3;
  return {
    score: spanU * 1.4 - overlapPen - sepPen + stadiumBonus - ctxBlockPen + sunBonus,
    uMin,
    uMax,
    dMin,
    dMax,
  };
}

/** 모든 현장(실측·자동 배치·신규 현장)의 주동 배치와 높이를 분석해 가림이 최소인 낮은 정면 투시 카메라 포즈를 계산한다. */
export function computeOptimalFrontCameraPose(
  buildings: readonly FrontCameraBuildingInput[],
  contextBuildings: readonly Pick<Site3DBuildingShape, 'cx' | 'cy'>[],
  fallbackCenterX: number,
  fallbackCenterZ: number,
  fallbackSpan: number,
  maxHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  fovDeg = 36,
): CameraPose3D {
  const safeH = Math.max(12, maxHeight);
  const aspect = Math.max(0.42, Math.max(1, viewportWidth) / Math.max(1, viewportHeight));
  if (buildings.length === 0) {
    const dist = Math.max(140, fallbackSpan * 1.15) * computePortraitCameraScale(viewportWidth, viewportHeight);
    const ty = Math.max(10, safeH * 0.46);
    return { pos: [fallbackCenterX, Math.max(20, ty + dist * 0.22), fallbackCenterZ + dist], target: [fallbackCenterX, ty, fallbackCenterZ] };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const b of buildings) {
    const pts = b.polygon.length > 0 ? b.polygon : ([[b.cx, b.cy]] as readonly Point2D[]);
    for (const [px, py] of pts) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      const pz = -py;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
  }
  const baseCenterX = Number.isFinite(minX) ? (minX + maxX) / 2 : fallbackCenterX;
  const baseCenterZ = Number.isFinite(minZ) ? (minZ + maxZ) / 2 : fallbackCenterZ;

  let bestRad = 0;
  let best = scoreFrontAzimuth(buildings, contextBuildings, baseCenterX, baseCenterZ, 0);
  for (let deg = -180; deg < 180; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const candidate = scoreFrontAzimuth(buildings, contextBuildings, baseCenterX, baseCenterZ, rad);
    if (candidate.score > best.score) {
      best = candidate;
      bestRad = rad;
    }
  }

  const ux = Math.cos(bestRad);
  const uz = -Math.sin(bestRad);
  const vx = Math.sin(bestRad);
  const vz = Math.cos(bestRad);
  const uShift = (best.uMin + best.uMax) / 2;
  const dShift = (best.dMin + best.dMax) / 2;
  const targetX = baseCenterX + uShift * ux + dShift * vx;
  const targetZ = baseCenterZ + uShift * uz + dShift * vz;
  const targetY = Math.max(10, safeH * 0.46);

  const spanU = Math.max(24, best.uMax - best.uMin);
  const spanD = Math.max(12, best.dMax - best.dMin);
  const depthRatio = spanD / Math.max(24, safeH);
  const elevDeg = 12 + Math.min(4, Math.max(0, (depthRatio - 1) * 2.5));
  const elevRad = (elevDeg * Math.PI) / 180;

  const vFov = (fovDeg * Math.PI) / 180;
  const tanHalfV = Math.tan(vFov / 2);
  const tanHalfH = tanHalfV * aspect;
  const halfW = spanU * 0.5;
  const halfH = (safeH * Math.cos(elevRad) + spanD * Math.sin(elevRad)) * 0.52;
  const widthFill = aspect < 0.8 ? 0.78 : 0.68;
  const heightFill = aspect < 0.8 ? 0.50 : 0.56;
  const distW = halfW / (tanHalfH * widthFill) + spanD * 0.35;
  const distH = halfH / (tanHalfV * heightFill) + spanD * 0.35;
  const dist = Math.max(95, distW, distH);

  const horizDist = dist * Math.cos(elevRad);
  return {
    pos: [
      targetX + horizDist * vx,
      Math.max(18, targetY + dist * Math.sin(elevRad)),
      targetZ + horizDist * vz,
    ],
    target: [targetX, targetY, targetZ],
  };
}

export interface PlanOrthoFrustum {
  cx: number;
  cz: number;
  halfW: number;
  halfH: number;
}

/** 단지 평면(직교 정사영)에서 대지 외곽과 표시 중인 동 전체가 여백을 두고 딱 들어맞는 직교 프러스텀을 계산한다. */
export function computePlanOrthoFrustum(
  siteBoundary: readonly Point2D[],
  buildings: readonly Pick<Site3DBuildingShape, 'polygon'>[],
  contextBuildings: readonly Pick<Site3DBuildingShape, 'polygon'>[],
  showContext: boolean,
  viewportWidth: number,
  viewportHeight: number,
): PlanOrthoFrustum {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const includePoly = (poly: readonly Point2D[]): void => {
    for (const [px, py] of poly) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      const pz = -py;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
  };
  includePoly(siteBoundary);
  for (const b of buildings) includePoly(b.polygon);
  if (showContext) {
    for (const cb of contextBuildings) includePoly(cb.polygon);
  }
  if (!Number.isFinite(minX)) {
    minX = -60;
    maxX = 60;
    minZ = -60;
    maxZ = 60;
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const spanX = Math.max(40, maxX - minX);
  const spanZ = Math.max(40, maxZ - minZ);
  const aspect = Math.max(0.42, Math.max(1, viewportWidth) / Math.max(1, viewportHeight));
  // 상단 툴바·하단 타임라인 여백을 감안해 세로 여백을 조금 더 넉넉히 잡는다.
  const padX = 1.18;
  const padZ = 1.32;
  let halfW = (spanX * padX) / 2;
  let halfH = (spanZ * padZ) / 2;
  if (halfW / halfH > aspect) {
    halfH = halfW / aspect;
  } else {
    halfW = halfH * aspect;
  }
  return { cx, cz, halfW, halfH };
}

/** 패닝 중 OrbitControls 타깃이 단지 외곽 밖이나 지반 아래·과도한 상공으로 벗어나지 않도록 클램프한다. */
export function clampOrbitTarget(
  target: readonly [number, number, number],
  centerX: number,
  centerZ: number,
  maxRadius: number,
  minY: number,
  maxY: number,
): [number, number, number] {
  let dx = target[0] - centerX;
  let dz = target[2] - centerZ;
  const dist = Math.hypot(dx, dz);
  if (maxRadius > 0 && dist > maxRadius) {
    const scale = maxRadius / dist;
    dx *= scale;
    dz *= scale;
  }
  const y = Math.max(minY, Math.min(maxY, target[1]));
  return [centerX + dx, y, centerZ + dz];
}

/** 세로 화면(스마트폰 등)에서 가로 화각 축소로 주동이 좌우로 잘리지 않도록 카메라 거리 배수를 계산한다. */
export function computePortraitCameraScale(width: number, height: number): number {
  const aspect = Math.max(1, width) / Math.max(1, height);
  if (aspect >= 1.12) return 1;
  return Math.min(2.85, 1.28 / Math.max(0.42, aspect));
}

export type Progress3DShortcutAction = 'close' | 'togglePlay' | 'stepPrev' | 'stepNext' | 'alignNorth';

export interface Progress3DShortcutInput {
  key: string;
  code?: string;
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  targetTag?: string;
  targetType?: string;
  targetFocusVisible?: boolean;
}

/** 3D 모달 키보드 입력을 단축 동작으로 변환한다(조합키·IME 조합·텍스트 입력 중에는 무시). */
export function resolve3DShortcutAction(input: Progress3DShortcutInput): Progress3DShortcutAction | null {
  if (input.isComposing || input.ctrlKey || input.metaKey || input.altKey) return null;
  if (input.key === 'Escape') return 'close';

  const tag = (input.targetTag || '').toUpperCase();
  const type = (input.targetType || '').toLowerCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && type !== 'range')) {
    return null;
  }

  if (input.code === 'Space' || input.key === ' ') {
    if (input.repeat) return null;
    // 키보드 Tab(:focus-visible)으로 버튼에 포커스가 있을 때만 브라우저 기본 버튼 클릭에 Space를 양보한다.
    if (tag === 'BUTTON' && input.targetFocusVisible) return null;
    return 'togglePlay';
  }
  if (input.key === 'ArrowLeft') return 'stepPrev';
  if (input.key === 'ArrowRight') return 'stepNext';
  if (input.code === 'KeyN' || input.key === 'n' || input.key === 'N') {
    if (input.repeat) return null;
    return 'alignNorth';
  }
  return null;
}

export const PROGRESS_3D_PREFS_KEY = 'con1_progress_3d_prefs_v1';

export interface Progress3DStoredPrefs {
  theme: Progress3DTheme;
  sun: Progress3DSun;
  showContext: boolean;
  showWire: boolean;
  showLabels: boolean;
}

export const DEFAULT_PROGRESS_3D_PREFS: Progress3DStoredPrefs = {
  theme: 'dark',
  sun: 'golden',
  showContext: true,
  showWire: true,
  showLabels: true,
};

const VALID_THEMES: ReadonlySet<string> = new Set(['dark', 'maquette', 'month']);
const VALID_SUNS: ReadonlySet<string> = new Set(['morning', 'noon', 'golden']);

/** 저장된 3D 보기 설정을 검증해 불러오고, 없거나 손상된 경우 기본값(다크 스튜디오·노을)을 반환한다. */
export function loadProgress3DPrefs(storage: Pick<Storage, 'getItem'> | null | undefined): Progress3DStoredPrefs {
  if (!storage) return { ...DEFAULT_PROGRESS_3D_PREFS };
  try {
    const raw = storage.getItem(PROGRESS_3D_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PROGRESS_3D_PREFS };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_PROGRESS_3D_PREFS };
    }
    const rec = parsed as Record<string, unknown>;
    return {
      theme: typeof rec.theme === 'string' && VALID_THEMES.has(rec.theme)
        ? (rec.theme as Progress3DTheme)
        : DEFAULT_PROGRESS_3D_PREFS.theme,
      sun: typeof rec.sun === 'string' && VALID_SUNS.has(rec.sun)
        ? (rec.sun as Progress3DSun)
        : DEFAULT_PROGRESS_3D_PREFS.sun,
      showContext: typeof rec.showContext === 'boolean' ? rec.showContext : DEFAULT_PROGRESS_3D_PREFS.showContext,
      showWire: typeof rec.showWire === 'boolean' ? rec.showWire : DEFAULT_PROGRESS_3D_PREFS.showWire,
      showLabels: typeof rec.showLabels === 'boolean' ? rec.showLabels : DEFAULT_PROGRESS_3D_PREFS.showLabels,
    };
  } catch {
    return { ...DEFAULT_PROGRESS_3D_PREFS };
  }
}

/** 3D 보기 설정을 브라우저 저장소에 저장한다(용량 초과·차단 환경에서는 조용히 무시). */
export function saveProgress3DPrefs(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  prefs: Progress3DStoredPrefs,
): void {
  if (!storage) return;
  try {
    storage.setItem(PROGRESS_3D_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // 사생활 보호 모드나 저장 공간 제한 환경에서는 메모리 상태만 유지한다.
  }
}

export interface PointerCaptureTarget {
  setPointerCapture?: (pointerId: number) => void;
  releasePointerCapture?: (pointerId: number) => void;
}

/** 비활성 포인터 ID로 발생하는 setPointerCapture/releasePointerCapture 예외인지 판별한다. */
export function isPointerCaptureMismatchError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = 'name' in error ? String((error as { name?: unknown }).name ?? '') : '';
  if (name === 'NotFoundError' || name === 'InvalidStateError') return true;
  const message = 'message' in error ? String((error as { message?: unknown }).message ?? '') : '';
  return /No active pointer with the given id/i.test(message);
}

/** OrbitControls가 포인터 캡처 시 던지는 비활성 포인터 NotFoundError를 방어하고 원복 함수를 반환한다. */
export function guardCanvasPointerCapture(target: PointerCaptureTarget): () => void {
  const hadOwnSet = Object.prototype.hasOwnProperty.call(target, 'setPointerCapture');
  const hadOwnRelease = Object.prototype.hasOwnProperty.call(target, 'releasePointerCapture');
  const origSet = target.setPointerCapture;
  const origRelease = target.releasePointerCapture;

  if (typeof origSet === 'function') {
    target.setPointerCapture = function safeSetPointerCapture(this: PointerCaptureTarget, pointerId: number): void {
      try {
        origSet.call(this, pointerId);
      } catch (err) {
        if (!isPointerCaptureMismatchError(err)) throw err;
      }
    };
  }
  if (typeof origRelease === 'function') {
    target.releasePointerCapture = function safeReleasePointerCapture(this: PointerCaptureTarget, pointerId: number): void {
      try {
        origRelease.call(this, pointerId);
      } catch (err) {
        if (!isPointerCaptureMismatchError(err)) throw err;
      }
    };
  }

  return () => {
    if (typeof origSet === 'function') {
      if (hadOwnSet) target.setPointerCapture = origSet;
      else delete target.setPointerCapture;
    }
    if (typeof origRelease === 'function') {
      if (hadOwnRelease) target.releasePointerCapture = origRelease;
      else delete target.releasePointerCapture;
    }
  };
}

/** 3D PNG 저장·공유용 안전한 파일명을 생성한다. */
export function sanitize3DPngFilename(siteName: string, basis: string): string {
  const safeSite = siteName.trim().replace(/[\\/:*?"<>|]+/g, '_').replace(/\.+$/g, '').trim() || '현장';
  const safeBasis = basis.trim().replace(/[\\/:*?"<>|]+/g, '-') || '현재';
  return `${safeSite}_3D타설현황_${safeBasis}.png`;
}

/** PNG data URL을 동기적으로 바이트 배열로 디코딩한다(모바일 Web Share 사용자 제스처 유지). */
export function dataUrlToPngBytes(dataUrl: string): Uint8Array<ArrayBuffer> | null {
  const prefix = 'data:image/png;base64,';
  if (!dataUrl.startsWith(prefix) || typeof atob !== 'function') return null;
  try {
    const binary = atob(dataUrl.slice(prefix.length));
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/** 터치 모바일 브라우저에서 3D PNG 파일 Web Share 지원 여부를 판별한다. */
export function detect3DPngShareSupport(): boolean {
  try {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
    if (typeof window.matchMedia === 'function' && !window.matchMedia('(pointer: coarse)').matches) return false;
    if (typeof File === 'undefined') return false;
    const probe = new File([new Uint8Array(1)], 'probe.png', { type: 'image/png' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export type Share3DPngResult = 'shared' | 'cancelled' | 'unsupported';

/** Web Share API로 3D PNG 파일 1장을 공유한다. */
export async function share3DPngFile(file: File, title: string): Promise<Share3DPngResult> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return 'unsupported';
  }
  const withTitle: ShareData = { files: [file], title };
  const filesOnly: ShareData = { files: [file] };
  const payload = navigator.canShare(withTitle) ? withTitle : navigator.canShare(filesOnly) ? filesOnly : null;
  if (!payload) return 'unsupported';
  try {
    await navigator.share(payload);
    return 'shared';
  } catch (err) {
    const errName = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name ?? '') : '';
    if (errName === 'AbortError') return 'cancelled';
    throw err;
  }
}

/** 카메라 거리·단지 폭·테마에 맞춰 건물 본체가 안개에 가리지 않는 선형 안개(near, far) 범위를 계산한다. */
export function compute3DFogRange(
  camDist: number,
  span: number,
  dark: boolean,
): { near: number; far: number } {
  const safeDist = Number.isFinite(camDist) ? Math.max(80, camDist) : 240;
  const safeSpan = Number.isFinite(span) ? Math.max(40, span) : 120;
  const baseNear = Math.max(safeDist + safeSpan * 0.65, safeSpan * 2.2);
  const near = Math.round(baseNear * (dark ? 1.0 : 1.15));
  const far = Math.round(Math.max(near * 2.3, near + safeSpan * 2.8));
  return { near, far };
}

export interface CameraPose3D {
  pos: [number, number, number];
  target: [number, number, number];
}

/** 지하 투시 해제 시 카메라·타깃이 지면 아래에 머물러 있으면 방위와 거리를 유지한 채 지상 시점으로 보정한다. */
export function computeXrayExitPose(
  camPos: readonly [number, number, number],
  target: readonly [number, number, number],
  defaultMaxPolarAngle: number,
  minCamY = 4,
): CameraPose3D | null {
  const dx = camPos[0] - target[0];
  const dy = camPos[1] - target[1];
  const dz = camPos[2] - target[2];
  const dist = Math.hypot(dx, dy, dz);
  const nextTargetY = Math.max(0, target[1]);
  const minDy = Math.max(minCamY - nextTargetY, dist * Math.cos(defaultMaxPolarAngle));

  if (target[1] >= 0 && camPos[1] >= nextTargetY + minDy - 1e-3) {
    return null;
  }

  const safeDist = Math.max(dist, minDy + 0.1);
  const nextDy = Math.min(safeDist, Math.max(minDy, dy));
  const nextHoriz = Math.sqrt(Math.max(0, safeDist * safeDist - nextDy * nextDy));
  const horiz = Math.hypot(dx, dz);
  const ux = horiz > 1e-6 ? dx / horiz : 0;
  const uz = horiz > 1e-6 ? dz / horiz : 1;

  return {
    pos: [target[0] + ux * nextHoriz, nextTargetY + nextDy, target[2] + uz * nextHoriz],
    target: [target[0], nextTargetY, target[2]],
  };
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
