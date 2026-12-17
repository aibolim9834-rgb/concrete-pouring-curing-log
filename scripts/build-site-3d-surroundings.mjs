// 11개 검증 완료 현장의 OpenStreetMap 주변 도로·건물·공원·하천 데이터를 정적 JSON으로 생성한다.
// 실행: node scripts/build-site-3d-surroundings.mjs [siteId...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const cadDir = path.join(root, 'public/site-3d');
const outDir = path.join(cadDir, 'surroundings');

const TARGETS = [
  { id: '95b5a74c-0d18-447f-b4b8-f41791bf0cc1', label: '평촌 1공구',       lat0: 37.402366, lon0: 126.944975, rotDeg: 25.6,  dx: 27.02,  dy: -28.01, radius: 520, dLat: 0.0052, dLon: 0.0066 },
  { id: '2e8810f2-1f3e-490f-9812-86e8fa0a9962', label: '신반포 22차',      lat0: 37.511762, lon0: 127.007123, rotDeg: 68.4,  dx: -17.50, dy: -8.50,  radius: 340, dLat: 0.0036, dLon: 0.0046 },
  { id: '049a3f6b-bdbc-477e-8908-fc58ecaa55cb', label: '대구 범어',        lat0: 35.862080, lon0: 128.628050, rotDeg: 270.0, dx: 5.5,    dy: -14.5,  radius: 280, dLat: 0.0030, dLon: 0.0038 },
  { id: '1e51ea86-5e2b-4c4c-976a-f4f36eae7468', label: '평택고덕 A-56BL',   lat0: 37.038455, lon0: 127.023687, rotDeg: 320.8, dx: -32.0,  dy: 31.5,   radius: 460, dLat: 0.0048, dLon: 0.0062 },
  { id: '1e228e5d-a69d-43d1-8193-13bcdaca3f09', label: '평택역 센트럴시티', lat0: 36.990147, lon0: 127.095661, rotDeg: 0.5,   dx: -4.46,  dy: 12.5,   radius: 540, dLat: 0.0054, dLon: 0.0072 },
  { id: 'db20c5cd-9781-4b50-84bb-ef6f3e5154c4', label: '노량진 2구역',     lat0: 37.507237, lon0: 126.939011, rotDeg: 97.5,  dx: -24.0,  dy: -24.0,  radius: 360, dLat: 0.0038, dLon: 0.0048 },
  { id: '50e878f3-6ed0-4a2a-9d71-bf084a4933b0', label: 'LG U+파주',       lat0: 37.814048, lon0: 126.755934, rotDeg: 38.0,  dx: -7.0,   dy: -36.0,  radius: 520, dLat: 0.0052, dLon: 0.0068 },
  { id: '4c3ae6a5-5d25-4abb-be04-cc7d53863242', label: '부산 온천장',     lat0: 35.221500, lon0: 129.084000, rotDeg: 16.5,  dx: -30.5,  dy: -42.0,  radius: 300, dLat: 0.0032, dLon: 0.0040 },
  { id: '8b27a12b-baf8-48f8-8663-d8b00339b8b9', label: '의왕역 SK',       lat0: 37.322500, lon0: 126.953000, rotDeg: 357.6, dx: -2.5,   dy: 12.5,   radius: 520, dLat: 0.0052, dLon: 0.0066 },
  { id: '90b8a0f8-674e-4b68-9f79-ca06b6fd7bc2', label: '아산 탕정 GS',    lat0: 36.821739, lon0: 127.090571, rotDeg: -2.0,  dx: -4.0,   dy: 0.0,    radius: 620, maxBldRadius: 620, dLat: 0.0068, dLon: 0.0098 },
  { id: 'e2b64a54-5b36-4c88-aff8-9f9cae65dcab', label: '하남교산 A-2BL',  lat0: 37.537000, lon0: 127.218000, rotDeg: 0.0,   dx: -16.0,  dy: -5.5,   radius: 520, maxBldRadius: 520, dLat: 0.0062, dLon: 0.0080 },
];

const ROAD_BASE_WIDTH = {
  motorway: 24,
  trunk: 22,
  primary: 20,
  secondary: 15,
  tertiary: 11,
  residential: 7.5,
  unclassified: 7,
  service: 5,
};
const ONEWAY_BASE_WIDTH = {
  motorway: 12,
  trunk: 11,
  primary: 10.5,
  secondary: 8.6,
  tertiary: 6.5,
  residential: 5,
  unclassified: 5,
  service: 4,
};
const MAJOR_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary']);
const MAX_BUILDING_RADIUS = 420;
const MIN_BUILDING_AREA = 35;
const MIN_CLOSE_LEN_RATIO = 0.35;

function isOnewayRoad(tags) {
  if (tags.oneway === 'no') return false;
  return tags.oneway === 'yes'
    || tags.oneway === '1'
    || tags.oneway === '-1'
    || tags.junction === 'roundabout'
    || tags.highway === 'motorway';
}

function computeRoadWidth(tags, oneway) {
  const wNum = parseFloat(String(tags.width || '').replace(/[^\d.]/g, ''));
  if (Number.isFinite(wNum) && wNum >= 3 && wNum <= 45) return Number(wNum.toFixed(1));
  const lanes = parseFloat(String(tags.lanes || ''));
  if (Number.isFinite(lanes) && lanes >= 1 && lanes <= 12) return Number((lanes * 3.3 + 2.0).toFixed(1));
  return (oneway ? ONEWAY_BASE_WIDTH[tags.highway] : ROAD_BASE_WIDTH[tags.highway]) || (oneway ? 5 : 7);
}

function collectOnewayNeighborDists(rawRoads) {
  const segs = [];
  const totalLens = new Array(rawRoads.length).fill(0);
  for (let ri = 0; ri < rawRoads.length; ri++) {
    const r = rawRoads[ri];
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i];
      const b = r.pts[i + 1];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 0.5) continue;
      totalLens[ri] += len;
      segs.push({ ri, a, b, ux: dx / len, uy: dy / len, nx: -dy / len, ny: dx / len, len });
    }
  }
  const samples = Array.from({ length: rawRoads.length }, () => []);
  for (const s of segs) {
    const r = rawRoads[s.ri];
    if (!r.oneway) continue;
    let bestD = Infinity;
    for (const o of segs) {
      if (o.ri === s.ri || !rawRoads[o.ri].oneway) continue;
      if (Math.abs(s.ux * o.ux + s.uy * o.uy) < 0.92) continue;
      const projA = (o.a[0] - s.a[0]) * s.ux + (o.a[1] - s.a[1]) * s.uy;
      const projB = (o.b[0] - s.a[0]) * s.ux + (o.b[1] - s.a[1]) * s.uy;
      const ov = Math.min(s.len, Math.max(projA, projB)) - Math.max(0, Math.min(projA, projB));
      if (ov <= Math.min(4, s.len * 0.35)) continue;
      const mx = (o.a[0] + o.b[0]) * 0.5 - s.a[0];
      const my = (o.a[1] + o.b[1]) * 0.5 - s.a[1];
      const absPerp = Math.abs(mx * s.nx + my * s.ny);
      if (absPerp >= 2.5 && absPerp < (r.w + rawRoads[o.ri].w) * 0.5 + 2.0 && absPerp < bestD) {
        bestD = absPerp;
      }
    }
    if (bestD < Infinity) samples[s.ri].push({ d: bestD, len: s.len });
  }
  return { samples, totalLens };
}

function clampParallelOnewayWidths(rawRoads) {
  const { samples, totalLens } = collectOnewayNeighborDists(rawRoads);
  for (let ri = 0; ri < rawRoads.length; ri++) {
    const r = rawRoads[ri];
    const arr = samples[ri];
    if (!r.oneway || arr.length === 0 || totalLens[ri] <= 0) continue;
    const closeLen = arr.reduce((sum, x) => sum + x.len, 0);
    if (closeLen / totalLens[ri] < MIN_CLOSE_LEN_RATIO) continue;
    arr.sort((a, b) => a.d - b.d);
    let acc = 0;
    let med = arr[0].d;
    for (const x of arr) {
      acc += x.len;
      if (acc >= closeLen * 0.5) {
        med = x.d;
        break;
      }
    }
    const maxW = Math.max(r.major ? 5.5 : 4.5, Number((med - 0.6).toFixed(1)));
    if (r.w > maxW) r.w = maxW;
  }
}

function pointToSegDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function pointInPoly(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < ((xj - xi) * (pt[1] - yi)) / ((yj - yi) || 1e-9) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

function distToPoly(p, poly) {
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const d = pointToSegDist(p, poly[i], poly[(i + 1) % poly.length]);
    if (d < minD) minD = d;
  }
  return pointInPoly(p, poly) ? -minD : minD;
}

function segDistToPoly(a, b, poly, step = 2) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(2, Math.ceil(len / step));
  let minD = Infinity;
  for (let s = 0; s <= n; s++) {
    const t = s / n;
    const d = distToPoly([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], poly);
    if (d < minD) minD = d;
  }
  return minD;
}

function polyArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
  }
  return Math.abs(a) * 0.5;
}

function splitCleanRoad(pts, sb, roadW) {
  const minClear = roadW * 0.5 - 0.2;
  const chunks = [];
  let cur = [];
  const round1 = v => Number(v.toFixed(1));
  const pushRun = (startPt, endPt) => {
    if (Math.hypot(endPt[0] - startPt[0], endPt[1] - startPt[1]) < 0.5) return;
    if (cur.length === 0) cur.push(startPt);
    else if (cur[cur.length - 1][0] !== startPt[0] || cur[cur.length - 1][1] !== startPt[1]) cur.push(startPt);
    cur.push(endPt);
  };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (segDistToPoly(a, b, sb, 2) >= minClear) {
      if (cur.length === 0) cur.push(a);
      cur.push(b);
      continue;
    }
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const subSteps = Math.max(2, Math.ceil(len / 4));
    let runStart = null;
    for (let s = 0; s < subSteps; s++) {
      const t0 = s / subSteps;
      const t1 = (s + 1) / subSteps;
      const p0 = [round1(a[0] + (b[0] - a[0]) * t0), round1(a[1] + (b[1] - a[1]) * t0)];
      const p1 = [round1(a[0] + (b[0] - a[0]) * t1), round1(a[1] + (b[1] - a[1]) * t1)];
      if (segDistToPoly(p0, p1, sb, 2) >= minClear) {
        if (runStart === null) runStart = p0;
        if (s === subSteps - 1) pushRun(runStart, p1);
      } else {
        if (runStart !== null) {
          pushRun(runStart, p0);
          runStart = null;
        }
        if (cur.length >= 2) chunks.push(cur);
        cur = [];
      }
    }
  }
  if (cur.length >= 2) chunks.push(cur);
  return chunks;
}

async function fetchOsmWithRetry(bbox, label) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(`https://api.openstreetmap.org/api/0.6/map?bbox=${bbox}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'concrete-pouring-curing-log-build/1.0' },
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt === 2) throw new Error(`${label} OSM 조회 실패: ${err instanceof Error ? err.message : String(err)}`);
      await new Promise(rs => setTimeout(rs, 1200));
    }
  }
}

async function buildSiteSurroundings(cfg) {
  const site = JSON.parse(fs.readFileSync(path.join(cadDir, `${cfg.id}.json`), 'utf8'));
  const bbox = [cfg.lon0 - cfg.dLon, cfg.lat0 - cfg.dLat, cfg.lon0 + cfg.dLon, cfg.lat0 + cfg.dLat]
    .map(v => v.toFixed(5))
    .join(',');
  const raw = await fetchOsmWithRetry(bbox, cfg.label);

  const nodes = new Map();
  for (const e of raw.elements) {
    if (e.type === 'node') nodes.set(e.id, [e.lat, e.lon]);
  }

  const rad = (cfg.rotDeg * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  const cosLat = Math.cos((cfg.lat0 * Math.PI) / 180);
  const toXY = ([lat, lon]) => {
    const e = (lon - cfg.lon0) * 111320 * cosLat;
    const n = (lat - cfg.lat0) * 110540;
    return [
      Number((e * cosR - n * sinR + cfg.dx).toFixed(1)),
      Number((e * sinR + n * cosR + cfg.dy).toFixed(1)),
    ];
  };

  const sb = site.siteBoundary || [];
  const expandedSite = sb.map(([x, y]) => {
    const len = Math.hypot(x, y) || 1;
    return [x + (x / len) * 2.5, y + (y / len) * 2.5];
  });
  const bldgRadius = cfg.maxBldRadius ?? Math.min(cfg.radius, MAX_BUILDING_RADIUS);

  const rawRoads = [];
  const roads = [];
  const buildings = [];
  const parks = [];
  const waters = [];

  for (const el of raw.elements) {
    if (el.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 2) continue;
    const pts = el.nodes.map(id => nodes.get(id)).filter(Boolean).map(toXY);
    if (pts.length < 2) continue;
    const tags = el.tags || {};

    if (tags.building && pts.length >= 4) {
      const poly = pts.slice(0, -1);
      const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
      const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
      if (Math.hypot(cx, cy) > bldgRadius) continue;
      if (pointInPoly([cx, cy], expandedSite) || poly.some(p => pointInPoly(p, expandedSite))) continue;
      const area = polyArea(poly);
      if (area < MIN_BUILDING_AREA) continue;
      const levels = Number(tags['building:levels']) || (tags.building === 'apartments' ? 15 : (area > 450 ? 5 : 3));
      buildings.push({ p: poly, h: Number((levels * 3.1).toFixed(1)) });
    } else if (tags.highway && ROAD_BASE_WIDTH[tags.highway]) {
      const near = pts.some(p => Math.hypot(p[0], p[1]) <= cfg.radius + 90);
      if (!near) continue;
      const oneway = isOnewayRoad(tags);
      const directedPts = tags.oneway === '-1' ? pts.slice().reverse() : pts;
      const w = computeRoadWidth(tags, oneway);
      const major = MAJOR_ROADS.has(tags.highway);
      rawRoads.push({ pts: directedPts, w, major, oneway });
    } else if (
      (tags.leisure === 'park' || tags.landuse === 'grass' || tags.landuse === 'forest' || tags.natural === 'wood')
      && pts.length >= 4 && el.nodes[0] === el.nodes[el.nodes.length - 1]
    ) {
      const poly = pts.slice(0, -1);
      const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
      const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
      if (Math.hypot(cx, cy) > cfg.radius + 110) continue;
      if (pointInPoly([cx, cy], expandedSite)) continue;
      if (polyArea(poly) < 120) continue;
      parks.push({ p: poly });
    } else if (tags.natural === 'water' || tags.waterway === 'river' || tags.waterway === 'stream') {
      const near = pts.some(p => Math.hypot(p[0], p[1]) <= cfg.radius + 120);
      if (!near) continue;
      const closed = pts.length >= 4 && el.nodes[0] === el.nodes[el.nodes.length - 1];
      waters.push({ pts: closed ? pts.slice(0, -1) : pts, closed, w: tags.waterway === 'river' ? 18 : 8 });
    }
  }

  clampParallelOnewayWidths(rawRoads);
  for (const r of rawRoads) {
    for (const chunk of splitCleanRoad(r.pts, sb, r.w)) {
      const item = { pts: chunk, w: r.w };
      if (r.major) item.major = true;
      if (r.oneway) item.oneway = true;
      roads.push(item);
    }
  }

  // 침범 0건 자동 검증
  let roadEnc = 0;
  let bldgIn = 0;
  for (const r of roads) {
    const half = r.w * 0.5 + 1.2;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i];
      const b = r.pts[i + 1];
      const d = segDistToPoly(a, b, sb, 2);
      if (half - d > 1.5) roadEnc++;
    }
  }
  for (const bl of buildings) {
    if (bl.p.some(p => distToPoly(p, sb) < 0)) bldgIn++;
  }
  if (roadEnc > 0 || bldgIn > 0) {
    throw new Error(`${cfg.label} 침범 감지: 도로=${roadEnc}건, 건물=${bldgIn}동`);
  }

  const payload = { version: 1, siteId: cfg.id, roads, buildings, parks, waters };
  const outPath = path.join(outDir, `${cfg.id}.json`);
  const text = JSON.stringify(payload);
  fs.writeFileSync(outPath, text, 'utf8');
  console.log(`OK ${cfg.label}: ${(Buffer.byteLength(text, 'utf8') / 1024).toFixed(1)}KB (도로 ${roads.length}, 건물 ${buildings.length}, 침범 0건)`);
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const filterIds = new Set(process.argv.slice(2).filter(Boolean));
  const selected = filterIds.size > 0 ? TARGETS.filter(t => filterIds.has(t.id)) : TARGETS;
  for (const cfg of selected) {
    await buildSiteSurroundings(cfg);
  }
  console.log(`DONE: ${selected.length}개 현장 주변 데이터 생성 완료`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
