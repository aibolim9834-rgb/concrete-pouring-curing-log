// 3D 타설현황 주변 아스팔트 도로 노면표시(황색 중앙선·백색 점선 차선·길가장자리선) 3D 리본 지오메트리 빌더(Three.js 비의존).
import type { Point2D } from './progress-3d-cad';
import type { SurroundRoad } from './progress-3d-surroundings';

export interface RoadMarkingBuffers {
  centerPositions: Float32Array;
  dashPositions: Float32Array;
  edgePositions: Float32Array;
}

interface RoadSegment {
  ri: number;
  si: number;
  a: Point2D;
  b: Point2D;
  ux: number;
  uy: number;
  nx: number;
  ny: number;
  len: number;
  accStart: number;
  w: number;
  major: boolean;
  oneway: boolean;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  dualSide: number;
  dualDist: number;
}

interface LineStripSpec {
  offset: number;
  width: number;
}

interface RoadLineSpecs {
  centerY: number;
  whiteY: number;
  centers: LineStripSpec[];
  dashes: LineStripSpec[];
  edges: LineStripSpec[];
}

interface CornerJoin {
  mx: number;
  my: number;
  scale: number;
}

const GRID_CELL = 40;
const DASH_LEN = 4.5;
const DASH_CYCLE = 11.0;
const MIN_DASH_PIECE = 0.8;
const MIN_SOLID_PIECE = 0.4;

function buildRoadSegments(roads: readonly SurroundRoad[]): RoadSegment[] {
  const segs: RoadSegment[] = [];
  for (let ri = 0; ri < roads.length; ri++) {
    const r = roads[ri];
    let acc = 0;
    let si = 0;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i];
      const b = r.pts[i + 1];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 0.5) continue;
      const ux = dx / len;
      const uy = dy / len;
      segs.push({
        ri,
        si: si++,
        a,
        b,
        ux,
        uy,
        nx: -uy,
        ny: ux,
        len,
        accStart: acc,
        w: r.w,
        major: r.major === true,
        oneway: r.oneway === true,
        minX: Math.min(a[0], b[0]),
        maxX: Math.max(a[0], b[0]),
        minY: Math.min(a[1], b[1]),
        maxY: Math.max(a[1], b[1]),
        dualSide: 0,
        dualDist: 0,
      });
      acc += len;
    }
  }
  return segs;
}

function buildSegmentGrid(segs: readonly RoadSegment[]): Map<string, number[]> {
  const grid = new Map<string, number[]>();
  for (let idx = 0; idx < segs.length; idx++) {
    const s = segs[idx];
    const pad = s.w * 0.5 + 14;
    const x0 = Math.floor((s.minX - pad) / GRID_CELL);
    const x1 = Math.floor((s.maxX + pad) / GRID_CELL);
    const y0 = Math.floor((s.minY - pad) / GRID_CELL);
    const y1 = Math.floor((s.maxY + pad) / GRID_CELL);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const key = `${x},${y}`;
        const bucket = grid.get(key);
        if (bucket) bucket.push(idx);
        else grid.set(key, [idx]);
      }
    }
  }
  return grid;
}

function forEachNearbySegment(
  s: RoadSegment,
  segs: readonly RoadSegment[],
  grid: ReadonlyMap<string, number[]>,
  seen: Int32Array,
  stamp: number,
  visit: (other: RoadSegment) => void,
): void {
  const pad = s.w * 0.5 + 14;
  const x0 = Math.floor((s.minX - pad) / GRID_CELL);
  const x1 = Math.floor((s.maxX + pad) / GRID_CELL);
  const y0 = Math.floor((s.minY - pad) / GRID_CELL);
  const y1 = Math.floor((s.maxY + pad) / GRID_CELL);
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      const bucket = grid.get(`${x},${y}`);
      if (!bucket) continue;
      for (const oi of bucket) {
        if (seen[oi] === stamp) continue;
        seen[oi] = stamp;
        const other = segs[oi];
        if (other.ri !== s.ri) visit(other);
      }
    }
  }
}

function isDualEligible(s: RoadSegment): boolean {
  return s.major || (s.oneway && s.w >= 7.5);
}

function findDualPartner(
  s: RoadSegment,
  segs: readonly RoadSegment[],
  grid: ReadonlyMap<string, number[]>,
  seen: Int32Array,
  stamp: number,
): { side: number; dist: number } {
  let bestDist = Infinity;
  let bestSide = 0;
  let samePosMin = Infinity;
  let sameNegMin = Infinity;
  forEachNearbySegment(s, segs, grid, seen, stamp, o => {
    if (!isDualEligible(o)) return;
    const dot = s.ux * o.ux + s.uy * o.uy;
    if (Math.abs(dot) < 0.92) return;
    const projA = (o.a[0] - s.a[0]) * s.ux + (o.a[1] - s.a[1]) * s.uy;
    const projB = (o.b[0] - s.a[0]) * s.ux + (o.b[1] - s.a[1]) * s.uy;
    const overlap = Math.min(s.len, Math.max(projA, projB)) - Math.max(0, Math.min(projA, projB));
    if (overlap <= Math.min(3, s.len * 0.3)) return;
    const mx = (o.a[0] + o.b[0]) * 0.5 - s.a[0];
    const my = (o.a[1] + o.b[1]) * 0.5 - s.a[1];
    const perp = mx * s.nx + my * s.ny;
    const absPerp = Math.abs(perp);
    if (dot >= 0.92) {
      if (perp > 0 && absPerp < samePosMin) samePosMin = absPerp;
      else if (perp < 0 && absPerp < sameNegMin) sameNegMin = absPerp;
      return;
    }
    if (s.oneway && perp <= 0) return;
    if (Math.abs(s.w - o.w) > Math.max(7.0, Math.min(s.w, o.w) * 0.85)) return;
    const minD = Math.max(3.5, (s.w + o.w) * 0.25);
    const maxD = (s.w + o.w) * 0.5 + 8.0;
    if (absPerp >= minD && absPerp <= maxD && absPerp < bestDist) {
      bestDist = absPerp;
      bestSide = Math.sign(perp);
    }
  });
  if (bestSide > 0 && samePosMin < bestDist - 1.0) return { side: 0, dist: 0 };
  if (bestSide < 0 && sameNegMin < bestDist - 1.0) return { side: 0, dist: 0 };
  return bestSide !== 0 ? { side: bestSide, dist: bestDist } : { side: 0, dist: 0 };
}

function detectDualCarriageways(
  segs: RoadSegment[],
  grid: ReadonlyMap<string, number[]>,
  roadCount: number,
): void {
  const seen = new Int32Array(segs.length);
  let stamp = 0;
  const stats = Array.from({ length: roadCount }, () => ({
    totalLen: 0,
    posLen: 0,
    negLen: 0,
    posDistSum: 0,
    negDistSum: 0,
  }));

  for (const s of segs) {
    if (!isDualEligible(s)) continue;
    stamp++;
    const hit = findDualPartner(s, segs, grid, seen, stamp);
    s.dualSide = hit.side;
    s.dualDist = hit.dist;
    const st = stats[s.ri];
    st.totalLen += s.len;
    if (hit.side > 0) {
      st.posLen += s.len;
      st.posDistSum += hit.dist * s.len;
    } else if (hit.side < 0) {
      st.negLen += s.len;
      st.negDistSum += hit.dist * s.len;
    }
  }

  for (const s of segs) {
    if (!isDualEligible(s)) continue;
    const st = stats[s.ri];
    if (st.totalLen <= 0) continue;
    const posRatio = st.posLen / st.totalLen;
    const negRatio = st.negLen / st.totalLen;
    if (st.posLen > 0 && st.negLen > 0) {
      if (posRatio >= 0.6 && st.posLen >= st.negLen) {
        s.dualSide = 1;
        s.dualDist = st.posDistSum / st.posLen;
      } else if (negRatio >= 0.6 && st.negLen > st.posLen) {
        s.dualSide = -1;
        s.dualDist = st.negDistSum / st.negLen;
      } else {
        s.dualSide = 0;
        s.dualDist = 0;
      }
    } else if (s.dualSide === 0) {
      if (posRatio >= 0.6) {
        s.dualSide = 1;
        s.dualDist = st.posDistSum / st.posLen;
      } else if (negRatio >= 0.6) {
        s.dualSide = -1;
        s.dualDist = st.negDistSum / st.negLen;
      }
    }
  }
}

function subtractIntervals(len: number, clips: [number, number][]): [number, number][] {
  if (clips.length === 0) return [[0, len]];
  clips.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let cursor = 0;
  for (const [c0, c1] of clips) {
    if (c1 <= cursor) continue;
    if (c0 > cursor) out.push([cursor, Math.min(c0, len)]);
    cursor = Math.max(cursor, c1);
    if (cursor >= len) break;
  }
  if (cursor < len) out.push([cursor, len]);
  return out;
}

function computeVisibleRanges(
  s: RoadSegment,
  segs: readonly RoadSegment[],
  grid: ReadonlyMap<string, number[]>,
  seen: Int32Array,
  stamp: number,
): [number, number][] {
  const clips: [number, number][] = [];
  forEachNearbySegment(s, segs, grid, seen, stamp, o => {
    const canClip = s.major ? (o.major || o.w >= 10) : (o.major || o.w >= 7.5);
    if (!canClip) return;
    if (Math.abs(s.ux * o.ux + s.uy * o.uy) >= 0.88) return;
    const det = s.ux * o.uy - s.uy * o.ux;
    const absDet = Math.abs(det);
    if (absDet <= 0.2) return;
    const rx = o.a[0] - s.a[0];
    const ry = o.a[1] - s.a[1];
    const t = (rx * o.uy - ry * o.ux) / det;
    const u = (rx * s.uy - ry * s.ux) / det;
    const sMargin = o.w * 0.5 + 2.0;
    const oMargin = s.w * 0.5 + 2.0;
    if (t < -sMargin || t > s.len + sMargin || u < -oMargin || u > o.len + oMargin) return;
    const clear = Math.min((o.w * 0.5) / absDet + 1.2, o.w * 0.9 + 1.5);
    const c0 = Math.max(0, t - clear);
    const c1 = Math.min(s.len, t + clear);
    if (c1 > c0) clips.push([c0, c1]);
  });
  return subtractIntervals(s.len, clips);
}

function computeRoadLineSpecs(s: RoadSegment): RoadLineSpecs | null {
  const centerY = s.major ? -0.110 : -0.155;
  const whiteY = s.major ? -0.115 : -0.160;
  const hw = s.w * 0.5;

  if (s.dualSide !== 0) {
    const innerOff = Math.min(hw - 0.50, Math.max(0.28, s.dualDist * 0.5 - 0.28));
    const outerOff = hw - 0.45;
    const usableW = innerOff + outerOff;
    const lanes = Math.max(1, Math.min(5, Math.round(usableW / 3.4)));
    const dashes: LineStripSpec[] = [];
    for (let k = 1; k < lanes; k++) {
      dashes.push({ offset: s.dualSide * (-outerOff + (usableW * k) / lanes), width: 0.24 });
    }
    return {
      centerY,
      whiteY,
      centers: [{ offset: s.dualSide * innerOff, width: 0.24 }],
      dashes,
      edges: [{ offset: -s.dualSide * outerOff, width: 0.20 }],
    };
  }

  if (s.oneway) {
    if (!s.major && s.w < 6.0) return null;
    const edgeOff = hw - 0.45;
    const usableW = Math.max(0, edgeOff * 2);
    const lanes = Math.max(1, Math.min(5, Math.round(usableW / 3.4)));
    const dashes: LineStripSpec[] = [];
    for (let k = 1; k < lanes; k++) {
      dashes.push({ offset: -edgeOff + (usableW * k) / lanes, width: 0.24 });
    }
    const edgeW = s.major ? 0.20 : 0.18;
    const edges = edgeOff >= 1.5
      ? [{ offset: -edgeOff, width: edgeW }, { offset: edgeOff, width: edgeW }]
      : [];
    return { centerY, whiteY, centers: [], dashes, edges };
  }

  if (s.w >= 14.0) {
    const edgeOff = hw - 0.45;
    const halfW = edgeOff - 0.40;
    const lanesPerSide = Math.max(1, Math.min(4, Math.round(halfW / 3.3)));
    const dashes: LineStripSpec[] = [];
    for (let k = 1; k < lanesPerSide; k++) {
      const d = 0.40 + (halfW * k) / lanesPerSide;
      dashes.push({ offset: d, width: 0.24 }, { offset: -d, width: 0.24 });
    }
    return {
      centerY,
      whiteY,
      centers: [{ offset: -0.28, width: 0.24 }, { offset: 0.28, width: 0.24 }],
      dashes,
      edges: [{ offset: -edgeOff, width: 0.20 }, { offset: edgeOff, width: 0.20 }],
    };
  }

  if (s.w >= 8.0) {
    const edgeOff = hw - 0.42;
    return {
      centerY,
      whiteY,
      centers: [{ offset: 0, width: s.major ? 0.30 : 0.26 }],
      dashes: [],
      edges: [
        { offset: -edgeOff, width: s.major ? 0.20 : 0.18 },
        { offset: edgeOff, width: s.major ? 0.20 : 0.18 },
      ],
    };
  }

  if (s.major) {
    return { centerY, whiteY, centers: [{ offset: 0, width: 0.26 }], dashes: [], edges: [] };
  }
  return null;
}

function computeCornerJoin(
  prev: RoadSegment | undefined,
  next: RoadSegment | undefined,
  offset: number,
  prevUnclipped: boolean,
  nextUnclipped: boolean,
): CornerJoin | null {
  if (!prev || !next || !prevUnclipped || !nextUnclipped) return null;
  if (prev.ri !== next.ri || prev.major !== next.major) return null;
  const dot = prev.nx * next.nx + prev.ny * next.ny;
  if (dot <= 0.7) return null;
  const bx = prev.nx + next.nx;
  const by = prev.ny + next.ny;
  const blen = Math.hypot(bx, by);
  if (blen < 1e-6) return null;
  const mx = bx / blen;
  const my = by / blen;
  const cosHalf = mx * prev.nx + my * prev.ny;
  if (cosHalf < 0.625) return null;
  const scale = 1 / cosHalf;
  const tanHalf = Math.sqrt(Math.max(0, 1 - cosHalf * cosHalf)) / cosHalf;
  if (Math.abs(offset) * tanHalf >= Math.min(prev.len, next.len) * 0.35) return null;
  return { mx, my, scale };
}

function appendQuadPoints(
  out: number[],
  alx: number,
  aly: number,
  arx: number,
  ary: number,
  brx: number,
  bry: number,
  blx: number,
  bly: number,
  y3d: number,
): void {
  // +Y 방향에서 보았을 때 반시계 방향(AL, AR, BR), (AL, BR, BL)으로 삼각형 2개를 기록한다.
  out.push(
    alx, y3d, -aly,
    arx, y3d, -ary,
    brx, y3d, -bry,
    alx, y3d, -aly,
    brx, y3d, -bry,
    blx, y3d, -bly,
  );
}

function emitSolidStrip(
  out: number[],
  s: RoadSegment,
  spec: LineStripSpec,
  y3d: number,
  v0: number,
  v1: number,
  startJoin: CornerJoin | null,
  endJoin: CornerJoin | null,
): void {
  if (v1 - v0 < MIN_SOLID_PIECE) return;
  const rhw = spec.width * 0.5;
  const p0x = s.a[0] + s.ux * v0;
  const p0y = s.a[1] + s.uy * v0;
  const p1x = s.a[0] + s.ux * v1;
  const p1y = s.a[1] + s.uy * v1;

  const sL = spec.offset + rhw;
  const sR = spec.offset - rhw;
  const alx = startJoin ? p0x + startJoin.mx * (sL * startJoin.scale) : p0x + s.nx * sL;
  const aly = startJoin ? p0y + startJoin.my * (sL * startJoin.scale) : p0y + s.ny * sL;
  const arx = startJoin ? p0x + startJoin.mx * (sR * startJoin.scale) : p0x + s.nx * sR;
  const ary = startJoin ? p0y + startJoin.my * (sR * startJoin.scale) : p0y + s.ny * sR;
  const blx = endJoin ? p1x + endJoin.mx * (sL * endJoin.scale) : p1x + s.nx * sL;
  const bly = endJoin ? p1y + endJoin.my * (sL * endJoin.scale) : p1y + s.ny * sL;
  const brx = endJoin ? p1x + endJoin.mx * (sR * endJoin.scale) : p1x + s.nx * sR;
  const bry = endJoin ? p1y + endJoin.my * (sR * endJoin.scale) : p1y + s.ny * sR;

  appendQuadPoints(out, alx, aly, arx, ary, brx, bry, blx, bly, y3d);
}

function emitDashedStrip(
  out: number[],
  s: RoadSegment,
  spec: LineStripSpec,
  y3d: number,
  v0: number,
  v1: number,
): void {
  const g0 = s.accStart + v0;
  const g1 = s.accStart + v1;
  const firstIdx = Math.floor(g0 / DASH_CYCLE);
  const lastIdx = Math.floor(g1 / DASH_CYCLE);
  const rhw = spec.width * 0.5;
  const sL = spec.offset + rhw;
  const sR = spec.offset - rhw;

  for (let k = firstIdx; k <= lastIdx; k++) {
    const d0 = Math.max(g0, k * DASH_CYCLE) - s.accStart;
    const d1 = Math.min(g1, k * DASH_CYCLE + DASH_LEN) - s.accStart;
    if (d1 - d0 < MIN_DASH_PIECE) continue;
    const p0x = s.a[0] + s.ux * d0;
    const p0y = s.a[1] + s.uy * d0;
    const p1x = s.a[0] + s.ux * d1;
    const p1y = s.a[1] + s.uy * d1;
    appendQuadPoints(
      out,
      p0x + s.nx * sL, p0y + s.ny * sL,
      p0x + s.nx * sR, p0y + s.ny * sR,
      p1x + s.nx * sR, p1y + s.ny * sR,
      p1x + s.nx * sL, p1y + s.ny * sL,
      y3d,
    );
  }
}

function findMatchingOffset(specs: readonly LineStripSpec[] | undefined, offset: number): boolean {
  if (!specs) return false;
  return specs.some(sp => Math.abs(sp.offset - offset) < 0.2);
}

/** 주변 OSM 도로 목록으로부터 중앙선·점선 차선·가장자리선 3D 리본 정점 버퍼를 생성한다. */
export function buildRoadMarkingBuffers(roads: readonly SurroundRoad[]): RoadMarkingBuffers {
  const segs = buildRoadSegments(roads);
  if (segs.length === 0) {
    return {
      centerPositions: new Float32Array(0),
      dashPositions: new Float32Array(0),
      edgePositions: new Float32Array(0),
    };
  }

  const grid = buildSegmentGrid(segs);
  detectDualCarriageways(segs, grid, roads.length);

  const seen = new Int32Array(segs.length);
  let stamp = 0;
  const rangesList: [number, number][][] = new Array(segs.length);
  const specsList: (RoadLineSpecs | null)[] = new Array(segs.length);

  for (let i = 0; i < segs.length; i++) {
    const spec = computeRoadLineSpecs(segs[i]);
    specsList[i] = spec;
    if (!spec) {
      rangesList[i] = [];
      continue;
    }
    stamp++;
    rangesList[i] = computeVisibleRanges(segs[i], segs, grid, seen, stamp);
  }

  const centerOut: number[] = [];
  const dashOut: number[] = [];
  const edgeOut: number[] = [];

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const spec = specsList[i];
    const ranges = rangesList[i];
    if (!spec || ranges.length === 0) continue;

    const prevSeg = i > 0 ? segs[i - 1] : undefined;
    const nextSeg = i + 1 < segs.length ? segs[i + 1] : undefined;
    const prevRanges = i > 0 ? rangesList[i - 1] : [];
    const nextRanges = i + 1 < segs.length ? rangesList[i + 1] : [];
    const prevEndUnclipped = Boolean(
      prevSeg && prevRanges.length > 0 && prevRanges[prevRanges.length - 1][1] >= prevSeg.len - 1e-4,
    );
    const nextStartUnclipped = Boolean(nextSeg && nextRanges.length > 0 && nextRanges[0][0] <= 1e-4);

    for (let rIdx = 0; rIdx < ranges.length; rIdx++) {
      const [v0, v1] = ranges[rIdx];
      const atStart = rIdx === 0 && v0 <= 1e-4;
      const atEnd = rIdx === ranges.length - 1 && v1 >= s.len - 1e-4;

      for (const cs of spec.centers) {
        const sj = atStart && findMatchingOffset(specsList[i - 1]?.centers, cs.offset)
          ? computeCornerJoin(prevSeg, s, cs.offset, prevEndUnclipped, true)
          : null;
        const ej = atEnd && findMatchingOffset(specsList[i + 1]?.centers, cs.offset)
          ? computeCornerJoin(s, nextSeg, cs.offset, true, nextStartUnclipped)
          : null;
        emitSolidStrip(centerOut, s, cs, spec.centerY, v0, v1, sj, ej);
      }

      for (const es of spec.edges) {
        const sj = atStart && findMatchingOffset(specsList[i - 1]?.edges, es.offset)
          ? computeCornerJoin(prevSeg, s, es.offset, prevEndUnclipped, true)
          : null;
        const ej = atEnd && findMatchingOffset(specsList[i + 1]?.edges, es.offset)
          ? computeCornerJoin(s, nextSeg, es.offset, true, nextStartUnclipped)
          : null;
        emitSolidStrip(edgeOut, s, es, spec.whiteY, v0, v1, sj, ej);
      }

      for (const ds of spec.dashes) {
        emitDashedStrip(dashOut, s, ds, spec.whiteY, v0, v1);
      }
    }
  }

  return {
    centerPositions: new Float32Array(centerOut),
    dashPositions: new Float32Array(dashOut),
    edgePositions: new Float32Array(edgeOut),
  };
}
