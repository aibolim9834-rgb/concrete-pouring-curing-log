// 3D 타설현황 주변 OSM 도로·건물·공원·하천 정적 JSON 타입, 검증 및 비동기 로더(Three.js 비의존).
import type { Point2D } from './progress-3d-cad';

export interface SurroundRoad {
  pts: Point2D[];
  w: number;
  major?: boolean;
  oneway?: boolean;
}

export interface SurroundBuilding {
  p: Point2D[];
  h: number;
}

export interface SurroundPark {
  p: Point2D[];
}

export interface SurroundWater {
  pts: Point2D[];
  closed: boolean;
  w: number;
}

export interface Site3DSurroundings {
  version: 1;
  siteId: string;
  roads: SurroundRoad[];
  buildings: SurroundBuilding[];
  parks: SurroundPark[];
  waters: SurroundWater[];
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPlainObj(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isPt2D(v: unknown): v is Point2D {
  return Array.isArray(v) && v.length === 2 && isFiniteNum(v[0]) && isFiniteNum(v[1]);
}

function isPolyline(v: unknown, minLen: number): v is Point2D[] {
  return Array.isArray(v) && v.length >= minLen && v.every(isPt2D);
}

function parseRoad(raw: unknown): SurroundRoad | null {
  if (!isPlainObj(raw) || !isPolyline(raw.pts, 2) || !isFiniteNum(raw.w) || raw.w <= 0) return null;
  const road: SurroundRoad = { pts: raw.pts, w: raw.w };
  if (raw.major === true) road.major = true;
  if (raw.oneway === true) road.oneway = true;
  return road;
}

function parseBuilding(raw: unknown): SurroundBuilding | null {
  if (!isPlainObj(raw) || !isPolyline(raw.p, 3) || !isFiniteNum(raw.h) || raw.h <= 0) return null;
  return { p: raw.p, h: raw.h };
}

function parsePark(raw: unknown): SurroundPark | null {
  if (!isPlainObj(raw) || !isPolyline(raw.p, 3)) return null;
  return { p: raw.p };
}

function parseWater(raw: unknown): SurroundWater | null {
  if (!isPlainObj(raw) || !isPolyline(raw.pts, 2) || !isFiniteNum(raw.w) || raw.w <= 0) return null;
  return { pts: raw.pts, closed: raw.closed === true, w: raw.w };
}

/** 외부에서 로드한 주변 환경 JSON이 유효한 Site3DSurroundings인지 검증한다. */
export function validateSite3DSurroundings(raw: unknown): Site3DSurroundings | null {
  if (!isPlainObj(raw) || raw.version !== 1 || typeof raw.siteId !== 'string' || !raw.siteId) {
    return null;
  }
  const roads = Array.isArray(raw.roads)
    ? raw.roads.map(parseRoad).filter((r): r is SurroundRoad => r !== null)
    : [];
  const buildings = Array.isArray(raw.buildings)
    ? raw.buildings.map(parseBuilding).filter((b): b is SurroundBuilding => b !== null)
    : [];
  const parks = Array.isArray(raw.parks)
    ? raw.parks.map(parsePark).filter((p): p is SurroundPark => p !== null)
    : [];
  const waters = Array.isArray(raw.waters)
    ? raw.waters.map(parseWater).filter((w): w is SurroundWater => w !== null)
    : [];
  if (!roads.length && !buildings.length) return null;
  return { version: 1, siteId: raw.siteId, roads, buildings, parks, waters };
}

/** public/site-3d/surroundings/<siteId>.json 정적 주변 데이터가 배포된 11개 현장 ID 목록 */
export const SURROUNDINGS_SITE_IDS: ReadonlySet<string> = new Set([
  '049a3f6b-bdbc-477e-8908-fc58ecaa55cb', // 대구 범어
  '1e228e5d-a69d-43d1-8193-13bcdaca3f09', // 평택역 센트럴시티
  '1e51ea86-5e2b-4c4c-976a-f4f36eae7468', // 평택고덕 A-56BL
  '2e8810f2-1f3e-490f-9812-86e8fa0a9962', // 신반포 22차
  '4c3ae6a5-5d25-4abb-be04-cc7d53863242', // 부산 온천장
  '50e878f3-6ed0-4a2a-9d71-bf084a4933b0', // LG U+파주
  '8b27a12b-baf8-48f8-8663-d8b00339b8b9', // 의왕역 SK
  '90b8a0f8-674e-4b68-9f79-ca06b6fd7bc2', // 아산 탕정 GS
  '95b5a74c-0d18-447f-b4b8-f41791bf0cc1', // 평촌 1공구
  'db20c5cd-9781-4b50-84bb-ef6f3e5154c4', // 노량진 2구역
  'e2b64a54-5b36-4c88-aff8-9f9cae65dcab', // 하남교산 A-2BL
]);

/** 해당 현장에 OSM 주변 정적 JSON이 배포되어 있는지 확인한다. */
export function hasSite3DSurroundings(siteId: string): boolean {
  return Boolean(siteId) && SURROUNDINGS_SITE_IDS.has(siteId);
}

const surroundingsCache = new Map<string, Site3DSurroundings | null>();
const surroundingsInFlight = new Map<string, Promise<Site3DSurroundings | null>>();

/** 메모리에 캐시된 주변 환경 데이터를 조회한다(미등록 null, 미조회 undefined). */
export function getCachedSite3DSurroundings(siteId: string): Site3DSurroundings | null | undefined {
  if (!hasSite3DSurroundings(siteId)) return null;
  return surroundingsCache.has(siteId) ? surroundingsCache.get(siteId) : undefined;
}

/** 현장 주변 환경 JSON을 중복 요청 없이 비동기 로드하고 메모리 캐시에 보관한다. */
export async function loadSite3DSurroundings(siteId: string): Promise<Site3DSurroundings | null> {
  if (!hasSite3DSurroundings(siteId)) return null;
  if (surroundingsCache.has(siteId)) return surroundingsCache.get(siteId) ?? null;
  const pending = surroundingsInFlight.get(siteId);
  if (pending) return pending;

  const task = (async (): Promise<Site3DSurroundings | null> => {
    try {
      const res = await fetch(`/site-3d/surroundings/${encodeURIComponent(siteId)}.json`, { cache: 'no-cache' });
      if (!res.ok) {
        if (res.status === 404) surroundingsCache.set(siteId, null);
        return null;
      }
      const json: unknown = await res.json();
      const parsed = validateSite3DSurroundings(json);
      surroundingsCache.set(siteId, parsed);
      return parsed;
    } catch {
      return null;
    } finally {
      surroundingsInFlight.delete(siteId);
    }
  })();

  surroundingsInFlight.set(siteId, task);
  return task;
}

/** 단위 테스트용으로 주변 환경 메모리 캐시를 초기화한다. */
export function clearSite3DSurroundingsCache(): void {
  surroundingsCache.clear();
  surroundingsInFlight.clear();
}
