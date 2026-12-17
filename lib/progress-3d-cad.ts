// 실측 CAD 3D 배치도 타입 정의, JSON 검증, 중복 요청 방지 로더 및 메모리 캐시.
export type Point2D = [number, number];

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
  penthousePolygons?: Point2D[][];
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

/** 동 이름에서 대표 숫자 동 번호(예: "101동(4type)" -> 101)를 추출한다. */
export function extractDongNumber(name: string): number | null {
  const match = name.trim().match(/^(\d{3,4})\s*(?:동|$|\()/);
  return match ? Number(match[1]) : null;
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

function parsePolygonList(value: unknown): Point2D[][] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value.filter(isPolygon);
  return list.length > 0 ? list : undefined;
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
      penthousePolygons: parsePolygonList(item.penthousePolygons),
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
