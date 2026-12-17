import * as THREE from 'three';
import type { ProgressStage } from './pouring-progress';
import {
  computeSafePenthousePolygons,
  parseYmdDays,
  Point2D,
  Resolved3DBuilding,
  Resolved3DScene,
  SimFloorRecord,
} from './progress-3d';

const STD_FLOOR_H = 2.85;
const FIRST_FLOOR_H = 3.75;
const HORIZ_FLOOR_H = 3.4;
const SLAB_BAND_H = 0.32;
export const BASEMENT_H = 3.2;

export const COLOR_POURED_DARK = new THREE.Color(0xD6D9E0);
export const COLOR_POURED_LIGHT = new THREE.Color(0xEFECE4);
export const COLOR_RECENT = new THREE.Color(0xEA580C);
export const COLOR_BASEMENT_DARK = new THREE.Color(0x5B7A9E);
export const COLOR_BASEMENT_LIGHT = new THREE.Color(0x8BA3BE);
const COLOR_SLAB_DARK = new THREE.Color(0x58677E);
const COLOR_SLAB_LIGHT = new THREE.Color(0xADA79B);
const COLOR_ACTIVE_CAP = new THREE.Color(0xF97316);
const COLOR_HOVER_ACCENT = new THREE.Color(0xFB923C);

const tmpMatrix = new THREE.Matrix4();
const tmpPos = new THREE.Vector3();
const tmpScale = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpColor = new THREE.Color();

export interface FloorBatch {
  pouredInst: THREE.InstancedMesh;
  glassInst: THREE.InstancedMesh;
  pouredSlots: (FloorMeshEntry | null)[];
  glassSlots: (FloorMeshEntry | null)[];
  wireLines: THREE.LineSegments;
  wirePosAttr: THREE.BufferAttribute;
  wireTemplate: Float32Array;
  pouredMinorLines: THREE.LineSegments;
  pouredMinorPosAttr: THREE.BufferAttribute;
  pouredMajorLines: THREE.LineSegments;
  pouredMajorPosAttr: THREE.BufferAttribute;
  pouredBasementLines: THREE.LineSegments | null;
  pouredBasementPosAttr: THREE.BufferAttribute | null;
  perimeterTemplate: Float32Array;
  isPenthouse: boolean;
  entries: FloorMeshEntry[];
  boundsDirty: boolean;
}

export interface FloorMeshEntry {
  item: Resolved3DBuilding;
  stage: ProgressStage;
  batch: FloorBatch;
  y: number;
  bodyH: number;
  slabY: number | null;
  pouredSlot: number;
  baseColor: THREE.Color;
  isBasement: boolean;
  poured: boolean;
  isTopPoured: boolean;
  isActiveCap: boolean;
  showGlass: boolean;
  showEdge: boolean;
  initialized: boolean;
  actualRec: SimFloorRecord;
  actualDays: number | null;
  simRec: SimFloorRecord;
  simDays: number | null;
  rec: SimFloorRecord | null;
}

export interface SceneDisposables {
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  instancedMeshes: THREE.InstancedMesh[];
}

export interface BuildingAnchor {
  id: string;
  text: string;
  sub: string;
  done: boolean;
  context: boolean;
  x: number;
  y: number;
  z: number;
  floors: FloorMeshEntry[];
  batches: FloorBatch[];
}

export interface EnvironmentHandles {
  board: THREE.Mesh;
  grid: THREE.GridHelper;
  boardMat: THREE.MeshStandardMaterial;
  roadMat: THREE.MeshStandardMaterial;
  legacyRoadMesh: THREE.Mesh | null;
  siteMat: THREE.MeshStandardMaterial;
  parkMat: THREE.MeshStandardMaterial;
  amenityMat: THREE.MeshStandardMaterial;
  basementGroup: THREE.Group | null;
  basementMat: THREE.MeshStandardMaterial | null;
  basementEdgeMat: THREE.LineBasicMaterial | null;
}

/** 여러 정적 메쉬 지오메트리의 position·normal을 단일 BufferGeometry로 병합하고 임시 지오메트리를 해제한다. */
export function mergeStaticMeshes(geos: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];
  let totalVerts = 0;
  for (const raw of geos) {
    const g = raw.index ? raw.toNonIndexed() : raw;
    if (g !== raw) raw.dispose();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    totalVerts += g.getAttribute('position').count;
    prepared.push(g);
  }
  const pos = new Float32Array(totalVerts * 3);
  const nrm = new Float32Array(totalVerts * 3);
  let off = 0;
  for (const g of prepared) {
    const pArr = g.getAttribute('position').array as ArrayLike<number>;
    const nArr = g.getAttribute('normal').array as ArrayLike<number>;
    pos.set(pArr, off);
    nrm.set(nArr, off);
    off += pArr.length;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  return merged;
}

/** 여러 EdgesGeometry 선분 지오메트리를 단일 BufferGeometry로 병합하고 임시 지오메트리를 해제한다. */
export function mergeLineGeometries(geos: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalFloats = 0;
  for (const g of geos) totalFloats += g.getAttribute('position').array.length;
  const pos = new Float32Array(totalFloats);
  let off = 0;
  for (const g of geos) {
    const arr = g.getAttribute('position').array as ArrayLike<number>;
    pos.set(arr, off);
    off += arr.length;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return merged;
}

function makeShape(pts: readonly Point2D[], scale = 1, center?: Point2D): THREE.Shape {
  const shape = new THREE.Shape();
  const cx = center ? center[0] : 0;
  const cy = center ? center[1] : 0;
  pts.forEach((pt, idx) => {
    const px = cx + (pt[0] - cx) * scale;
    const py = cy + (pt[1] - cy) * scale;
    if (idx === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  });
  shape.closePath();
  return shape;
}

/** 2D 외곽 폴리곤에서 타설 완료 층 수평 경계선용 3D 둘레 템플릿([x0,0,-y0, x1,0,-y1, ...])을 생성한다. */
function buildPerimeterTemplate(pts: readonly Point2D[], scale = 1, center?: Point2D): Float32Array {
  const n = pts.length;
  if (n < 2) return new Float32Array(0);
  const cx = center ? center[0] : 0;
  const cy = center ? center[1] : 0;
  const out = new Float32Array(n * 6);
  let off = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const ax = cx + (a[0] - cx) * scale;
    const ay = cy + (a[1] - cy) * scale;
    const bx = cx + (b[0] - cx) * scale;
    const by = cy + (b[1] - cy) * scale;
    out[off++] = ax;
    out[off++] = 0;
    out[off++] = -ay;
    out[off++] = bx;
    out[off++] = 0;
    out[off++] = -by;
  }
  return out;
}

function ceramicTint(hex: string, dark: boolean): THREE.Color {
  const c = new THREE.Color(hex || '#C8D6DE');
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, Math.min(hsl.s * 0.62, 0.55), dark ? Math.min(hsl.l * 0.72, 0.58) : Math.max(hsl.l, 0.68));
  return c;
}

/** 월별 타설 색상을 캐시해 타임라인 재생·갱신 중 Color 객체 반복 생성을 막는다. */
export function createMonthColorCache(): (hex: string, dark: boolean) => THREE.Color {
  const cache = new Map<string, THREE.Color>();
  return (hex: string, dark: boolean): THREE.Color => {
    const norm = hex || '#B6E6FF';
    const key = `${dark ? 'd' : 'l'}:${norm}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const next = ceramicTint(norm, dark);
    cache.set(key, next);
    return next;
  };
}

/** 여러 2D 외곽 폴리곤의 수평 경계선 템플릿을 단일 Float32Array로 병합한다. */
function buildMultiPerimeterTemplate(polygons: readonly (readonly Point2D[])[]): Float32Array {
  if (polygons.length === 1) return buildPerimeterTemplate(polygons[0]);
  const parts = polygons.map(pts => buildPerimeterTemplate(pts));
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Float32Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** 1개 이상의 2D 폴리곤을 단위 높이(1m) 돌출 BufferGeometry로 생성·병합한다. */
function buildUnitExtrudeGeometry(polygons: readonly (readonly Point2D[])[]): THREE.BufferGeometry {
  if (polygons.length === 1) {
    const geo = new THREE.ExtrudeGeometry(makeShape(polygons[0]), { depth: 1, bevelEnabled: false, steps: 1, curveSegments: 1 });
    geo.rotateX(-Math.PI / 2);
    return geo;
  }
  const geos = polygons.map(pts => {
    const geo = new THREE.ExtrudeGeometry(makeShape(pts), { depth: 1, bevelEnabled: false, steps: 1, curveSegments: 1 });
    geo.rotateX(-Math.PI / 2);
    return geo;
  });
  return mergeStaticMeshes(geos);
}

/** 동별 단위 높이 지오메트리를 공유하는 InstancedMesh(타설/미타설 유리)와 병합 와이어프레임·수평 층선을 생성한다. */
function createFloorBatch(
  polygons: readonly (readonly Point2D[])[],
  perimeterTemplate: Float32Array,
  floorCapacity: number,
  basementCapacity: number,
  shared: {
    pouredMat: THREE.MeshStandardMaterial;
    glassMat: THREE.MeshStandardMaterial;
    wireEdgeMat: THREE.LineBasicMaterial;
    pouredLineMat: THREE.LineBasicMaterial;
    pouredMajorLineMat: THREE.LineBasicMaterial;
    basementLineMat: THREE.LineBasicMaterial;
  },
  parent: THREE.Group,
  disposables: SceneDisposables,
  isPenthouse = false,
): FloorBatch {
  const cap = Math.max(1, floorCapacity);
  const unitGeo = buildUnitExtrudeGeometry(polygons);
  disposables.geometries.push(unitGeo);

  // 각 층 본체 + 슬래브 띠를 한 InstancedMesh에 담아 동당 1 드로우콜로 합친다.
  const pouredInst = new THREE.InstancedMesh(unitGeo, shared.pouredMat, cap * 2);
  pouredInst.castShadow = true;
  pouredInst.receiveShadow = true;
  pouredInst.frustumCulled = false;
  pouredInst.setColorAt(0, COLOR_POURED_DARK);
  pouredInst.count = 0;

  const glassInst = new THREE.InstancedMesh(unitGeo, shared.glassMat, cap);
  glassInst.castShadow = false;
  glassInst.receiveShadow = false;
  glassInst.frustumCulled = false;
  glassInst.count = 0;

  const pouredSlots: (FloorMeshEntry | null)[] = new Array<FloorMeshEntry | null>(cap * 2).fill(null);
  const glassSlots: (FloorMeshEntry | null)[] = new Array<FloorMeshEntry | null>(cap).fill(null);
  disposables.instancedMeshes.push(pouredInst, glassInst);

  const tplEdgeGeo = new THREE.EdgesGeometry(unitGeo, 24);
  const tplAttr = tplEdgeGeo.getAttribute('position');
  const wireTemplate = new Float32Array(tplAttr.array.length);
  wireTemplate.set(tplAttr.array as ArrayLike<number>);
  tplEdgeGeo.dispose();

  const wireBuffer = new Float32Array(cap * wireTemplate.length);
  const wirePosAttr = new THREE.BufferAttribute(wireBuffer, 3);
  wirePosAttr.setUsage(THREE.DynamicDrawUsage);
  const wireGeo = new THREE.BufferGeometry();
  wireGeo.setAttribute('position', wirePosAttr);
  wireGeo.setDrawRange(0, 0);
  disposables.geometries.push(wireGeo);

  const wireLines = new THREE.LineSegments(wireGeo, shared.wireEdgeMat);
  wireLines.frustumCulled = false;
  wireLines.visible = false;

  const makeDynamicPerimeterLines = (
    mat: THREE.LineBasicMaterial,
    lineCap: number,
  ): { lines: THREE.LineSegments; attr: THREE.BufferAttribute } => {
    const attr = new THREE.BufferAttribute(new Float32Array(Math.max(1, lineCap) * perimeterTemplate.length), 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', attr);
    geo.setDrawRange(0, 0);
    disposables.geometries.push(geo);
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    lines.visible = false;
    return { lines, attr };
  };
  const minor = makeDynamicPerimeterLines(shared.pouredLineMat, cap);
  const major = makeDynamicPerimeterLines(shared.pouredMajorLineMat, cap);
  const basement = basementCapacity > 0
    ? makeDynamicPerimeterLines(shared.basementLineMat, basementCapacity)
    : null;

  const batch: FloorBatch = {
    pouredInst,
    glassInst,
    pouredSlots,
    glassSlots,
    wireLines,
    wirePosAttr,
    wireTemplate,
    pouredMinorLines: minor.lines,
    pouredMinorPosAttr: minor.attr,
    pouredMajorLines: major.lines,
    pouredMajorPosAttr: major.attr,
    pouredBasementLines: basement?.lines ?? null,
    pouredBasementPosAttr: basement?.attr ?? null,
    perimeterTemplate,
    isPenthouse,
    entries: [],
    boundsDirty: true,
  };
  pouredInst.userData = { slotEntries: pouredSlots, batch };
  glassInst.userData = { slotEntries: glassSlots, batch };
  parent.add(pouredInst, glassInst, wireLines, minor.lines, major.lines);
  if (basement) parent.add(basement.lines);
  return batch;
}

function appendPerimeterAtY(dest: Float32Array, offset: number, perim: Float32Array, y: number): number {
  let out = offset;
  for (let k = 0; k < perim.length; k += 3) {
    dest[out++] = perim[k];
    dest[out++] = y;
    dest[out++] = perim[k + 2];
  }
  return out;
}

/** 배치 내 모든 층의 표시 상태·색상·슬래브·와이어프레임·수평 층선을 GPU 버퍼에 일괄 패킹한다. */
export function syncFloorBatch(
  batch: FloorBatch,
  dark: boolean,
  hoveredEntry: FloorMeshEntry | null,
  planMode = false,
): void {
  const slabColor = dark ? COLOR_SLAB_DARK : COLOR_SLAB_LIGHT;
  let pouredCount = 0;
  let glassCount = 0;
  let wireOffset = 0;
  let minorOffset = 0;
  let majorOffset = 0;
  let basementOffset = 0;
  const tpl = batch.wireTemplate;
  const wireArr = batch.wirePosAttr.array as Float32Array;
  const perim = batch.perimeterTemplate;
  const minorArr = batch.pouredMinorPosAttr.array as Float32Array;
  const majorArr = batch.pouredMajorPosAttr.array as Float32Array;
  const basementArr = batch.pouredBasementPosAttr
    ? (batch.pouredBasementPosAttr.array as Float32Array)
    : null;

  if (planMode) {
    let topPoured: FloorMeshEntry | null = null;
    let firstGlass: FloorMeshEntry | null = null;
    for (const entry of batch.entries) {
      entry.pouredSlot = -1;
      if (entry.poured) {
        if (!topPoured || (!entry.isBasement && topPoured.isBasement) || (entry.isBasement === topPoured.isBasement && entry.stage.order > topPoured.stage.order)) {
          topPoured = entry;
        }
      } else if (entry.showGlass && !firstGlass) {
        firstGlass = entry;
      }
    }
    if (topPoured) {
      const slot = pouredCount++;
      topPoured.pouredSlot = slot;
      batch.pouredSlots[slot] = topPoured;
      tmpPos.set(0, topPoured.y, 0);
      tmpScale.set(1, topPoured.bodyH, 1);
      tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
      batch.pouredInst.setMatrixAt(slot, tmpMatrix);
      if (hoveredEntry === topPoured) {
        tmpColor.copy(topPoured.baseColor).lerp(COLOR_HOVER_ACCENT, 0.55);
        batch.pouredInst.setColorAt(slot, tmpColor);
      } else {
        batch.pouredInst.setColorAt(slot, topPoured.baseColor);
      }
      if (perim.length > 0) {
        majorOffset = appendPerimeterAtY(majorArr, majorOffset, perim, topPoured.y + topPoured.bodyH + 0.06);
      }
    } else if (firstGlass && !batch.isPenthouse) {
      const gSlot = glassCount++;
      batch.glassSlots[gSlot] = firstGlass;
      tmpPos.set(0, firstGlass.y, 0);
      tmpScale.set(1, firstGlass.bodyH, 1);
      tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
      batch.glassInst.setMatrixAt(gSlot, tmpMatrix);
      if (perim.length > 0) {
        minorOffset = appendPerimeterAtY(minorArr, minorOffset, perim, firstGlass.y + firstGlass.bodyH + 0.06);
      }
    }
  } else {
    for (const entry of batch.entries) {
      entry.pouredSlot = -1;
      if (entry.poured) {
        const slot = pouredCount++;
        entry.pouredSlot = slot;
        batch.pouredSlots[slot] = entry;
        tmpPos.set(0, entry.y, 0);
        tmpScale.set(1, entry.bodyH, 1);
        tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
        batch.pouredInst.setMatrixAt(slot, tmpMatrix);
        if (hoveredEntry === entry) {
          tmpColor.copy(entry.baseColor).lerp(COLOR_HOVER_ACCENT, 0.55);
          batch.pouredInst.setColorAt(slot, tmpColor);
        } else {
          batch.pouredInst.setColorAt(slot, entry.baseColor);
        }
        if (entry.slabY !== null) {
          const sSlot = pouredCount++;
          batch.pouredSlots[sSlot] = entry;
          tmpPos.set(0, entry.slabY, 0);
          tmpScale.set(1, SLAB_BAND_H, 1);
          tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
          batch.pouredInst.setMatrixAt(sSlot, tmpMatrix);
          batch.pouredInst.setColorAt(sSlot, entry.isActiveCap ? COLOR_ACTIVE_CAP : slabColor);

          if (!entry.isBasement && !entry.isTopPoured && perim.length > 0) {
            const lineY = entry.slabY + SLAB_BAND_H;
            const isMajorFloor = entry.stage.order > 0 && entry.stage.order < 1000 && entry.stage.order % 5 === 0;
            if (isMajorFloor) {
              majorOffset = appendPerimeterAtY(majorArr, majorOffset, perim, lineY);
            } else {
              minorOffset = appendPerimeterAtY(minorArr, minorOffset, perim, lineY);
            }
          }
        } else if (entry.isBasement && !entry.isTopPoured && perim.length > 0 && basementArr) {
          basementOffset = appendPerimeterAtY(basementArr, basementOffset, perim, entry.y + entry.bodyH);
        }
      } else if (entry.showGlass) {
        const gSlot = glassCount++;
        batch.glassSlots[gSlot] = entry;
        tmpPos.set(0, entry.y, 0);
        tmpScale.set(1, entry.bodyH, 1);
        tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
        batch.glassInst.setMatrixAt(gSlot, tmpMatrix);
      }

      if (entry.showEdge && tpl.length > 0) {
        for (let k = 0; k < tpl.length; k += 3) {
          wireArr[wireOffset++] = tpl[k];
          wireArr[wireOffset++] = entry.y + tpl[k + 1] * entry.bodyH;
          wireArr[wireOffset++] = tpl[k + 2];
        }
      }
    }
  }

  batch.pouredInst.count = pouredCount;
  batch.pouredInst.visible = pouredCount > 0;
  batch.pouredInst.instanceMatrix.needsUpdate = true;
  if (batch.pouredInst.instanceColor) batch.pouredInst.instanceColor.needsUpdate = true;

  batch.glassInst.count = glassCount;
  batch.glassInst.visible = glassCount > 0;
  batch.glassInst.instanceMatrix.needsUpdate = true;
  batch.boundsDirty = true;

  batch.wireLines.geometry.setDrawRange(0, wireOffset / 3);
  batch.wirePosAttr.needsUpdate = true;
  batch.wireLines.visible = wireOffset > 0;

  batch.pouredMinorLines.geometry.setDrawRange(0, minorOffset / 3);
  batch.pouredMinorPosAttr.needsUpdate = true;
  batch.pouredMinorLines.visible = minorOffset > 0;

  batch.pouredMajorLines.geometry.setDrawRange(0, majorOffset / 3);
  batch.pouredMajorPosAttr.needsUpdate = true;
  batch.pouredMajorLines.visible = majorOffset > 0;

  if (batch.pouredBasementLines && batch.pouredBasementPosAttr) {
    batch.pouredBasementLines.geometry.setDrawRange(0, basementOffset / 3);
    batch.pouredBasementPosAttr.needsUpdate = true;
    batch.pouredBasementLines.visible = basementOffset > 0;
  }
}

/** 호버된 단일 타설 층의 인스턴스 색상만 갱신한다. */
export function setFloorEntryHover(entry: FloorMeshEntry | null, active: boolean): void {
  if (!entry || !entry.poured || entry.pouredSlot < 0) return;
  if (active) {
    tmpColor.copy(entry.baseColor).lerp(COLOR_HOVER_ACCENT, 0.55);
    entry.batch.pouredInst.setColorAt(entry.pouredSlot, tmpColor);
  } else {
    entry.batch.pouredInst.setColorAt(entry.pouredSlot, entry.baseColor);
  }
  if (entry.batch.pouredInst.instanceColor) {
    entry.batch.pouredInst.instanceColor.needsUpdate = true;
  }
}

const COLOR_GRID_DARK_CENTER = new THREE.Color(0x30394D);
const COLOR_GRID_DARK_SUB = new THREE.Color(0x202736);
const COLOR_GRID_LIGHT_CENTER = new THREE.Color(0xD2CEC5);
const COLOR_GRID_LIGHT_SUB = new THREE.Color(0xDCD8D0);

/** 테마(다크/라이트)에 맞춰 바닥 GridHelper 정점 색상을 갱신한다. */
export function updateGridTheme(grid: THREE.GridHelper, dark: boolean): void {
  const colorAttr = grid.geometry.getAttribute('color');
  if (!colorAttr) return;
  const center = dark ? COLOR_GRID_DARK_CENTER : COLOR_GRID_LIGHT_CENTER;
  const sub = dark ? COLOR_GRID_DARK_SUB : COLOR_GRID_LIGHT_SUB;
  const lineCount = Math.floor(colorAttr.count / 4);
  const centerIdx = Math.floor(lineCount / 2);
  for (let i = 0; i < lineCount; i++) {
    const col = i === centerIdx ? center : sub;
    const base = i * 4;
    for (let k = 0; k < 4; k++) {
      colorAttr.setXYZ(base + k, col.r, col.g, col.b);
    }
  }
  colorAttr.needsUpdate = true;
}

/** 대지·도로·공원·지하주차장 외곽·부대시설 환경 메쉬를 생성한다. */
export function createEnvironment(
  scene: THREE.Scene,
  data: Resolved3DScene,
  maxBasementDepth: number,
  disposables: Pick<SceneDisposables, 'geometries' | 'materials'>,
): EnvironmentHandles {
  const group = new THREE.Group();
  scene.add(group);
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { disposables.geometries.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { disposables.materials.push(m); return m; };

  const boardSize = Math.max(1200, data.span * 6);
  const boardMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x161B26, roughness: 0.94 }));
  const board = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(boardSize, boardSize)), boardMat);
  board.rotation.x = -Math.PI / 2;
  board.position.set(data.centerX, -0.42, data.centerZ);
  board.receiveShadow = true;
  group.add(board);

  const grid = new THREE.GridHelper(Math.round(data.span * 2.4), 32, 0x30394D, 0x202736);
  grid.position.set(data.centerX, -0.38, data.centerZ);
  updateGridTheme(grid, false);
  group.add(grid);

  const roadMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1F2636, roughness: 0.92 }));
  let legacyRoadMesh: THREE.Mesh | null = null;
  if (data.roads.length > 0) {
    const roadGeos = data.roads.map(r => {
      const rg = new THREE.BoxGeometry(r.width, 0.14, r.depth);
      rg.translate(r.cx, -0.22, r.cz);
      return rg;
    });
    legacyRoadMesh = new THREE.Mesh(trackGeo(mergeStaticMeshes(roadGeos)), roadMat);
    legacyRoadMesh.receiveShadow = true;
    group.add(legacyRoadMesh);
  }

  const siteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x202736, roughness: 0.88 }));
  const siteGeo = trackGeo(new THREE.ExtrudeGeometry(makeShape(data.siteBoundary), { depth: 0.42, bevelEnabled: false }));
  const siteMesh = new THREE.Mesh(siteGeo, siteMat);
  siteMesh.rotation.x = -Math.PI / 2;
  siteMesh.position.y = -0.42;
  siteMesh.receiveShadow = true;
  group.add(siteMesh);

  const borderPts = data.siteBoundary.map(p => new THREE.Vector3(p[0], 0.08, -p[1]));
  borderPts.push(borderPts[0].clone());
  group.add(new THREE.Line(
    trackGeo(new THREE.BufferGeometry().setFromPoints(borderPts)),
    trackMat(new THREE.LineBasicMaterial({ color: 0x71717A })),
  ));

  const parkMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1E352B, roughness: 0.95, transparent: true, opacity: 0.85 }));
  if (data.park) {
    const pGeo = trackGeo(new THREE.CylinderGeometry(1, 1.04, 0.12, 32));
    pGeo.scale(data.park.rx, 1, data.park.rz);
    const pMesh = new THREE.Mesh(pGeo, parkMat);
    pMesh.position.set(data.park.cx, 0.02, data.park.cz);
    pMesh.receiveShadow = true;
    group.add(pMesh);
  }

  let basementGroup: THREE.Group | null = null;
  let basementMat: THREE.MeshStandardMaterial | null = null;
  let basementEdgeMat: THREE.LineBasicMaterial | null = null;
  if (data.basementBoundary.length >= 3) {
    basementGroup = new THREE.Group();
    const bDepth = Math.max(6.4, maxBasementDepth);
    const bGeo = trackGeo(new THREE.ExtrudeGeometry(makeShape(data.basementBoundary), { depth: bDepth, bevelEnabled: false }));
    basementMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x38BDF8, roughness: 0.65, transparent: true, opacity: 0.24, depthWrite: false, side: THREE.DoubleSide }));
    const basementSlab = new THREE.Mesh(bGeo, basementMat);
    basementSlab.rotation.x = -Math.PI / 2;
    basementSlab.position.y = -(bDepth + 0.2);
    basementEdgeMat = trackMat(new THREE.LineBasicMaterial({ color: 0x7DD3FC, transparent: true, opacity: 0.72 }));
    const basementEdges = new THREE.LineSegments(trackGeo(new THREE.EdgesGeometry(bGeo, 25)), basementEdgeMat);
    basementEdges.rotation.x = -Math.PI / 2;
    basementEdges.position.y = -(bDepth + 0.2);
    basementGroup.add(basementSlab, basementEdges);
    basementGroup.visible = false;
    group.add(basementGroup);
  }

  if (data.zoneDivider) {
    const [a, b] = data.zoneDivider;
    const dGeo = trackGeo(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(a[0], 0.14, a[1]),
      new THREE.Vector3(b[0], 0.14, b[1]),
    ]));
    const dLine = new THREE.Line(dGeo, trackMat(new THREE.LineDashedMaterial({ color: 0xEA580C, dashSize: 4, gapSize: 3, transparent: true, opacity: 0.55 })));
    dLine.computeLineDistances();
    group.add(dLine);
  }

  const amenityMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x2C3547, roughness: 0.84 }));
  const amenityEdgeMat = trackMat(new THREE.LineBasicMaterial({ color: 0x64748B, transparent: true, opacity: 0.45 }));
  if (data.amenities.length > 0) {
    const solidGeos: THREE.BufferGeometry[] = [];
    const edgeGeos: THREE.BufferGeometry[] = [];
    for (const am of data.amenities) {
      const h = am.height ?? (am.area > 600 ? 5.6 : 4.0);
      const aGeo = new THREE.ExtrudeGeometry(makeShape(am.polygon), { depth: h, bevelEnabled: false });
      aGeo.rotateX(-Math.PI / 2);
      solidGeos.push(aGeo);
      edgeGeos.push(new THREE.EdgesGeometry(aGeo, 25));
    }
    const mergedMesh = new THREE.Mesh(trackGeo(mergeStaticMeshes(solidGeos)), amenityMat);
    mergedMesh.castShadow = true;
    mergedMesh.receiveShadow = true;
    group.add(mergedMesh);
    group.add(new THREE.LineSegments(trackGeo(mergeLineGeometries(edgeGeos)), amenityEdgeMat));
  }

  return { board, grid, boardMat, roadMat, legacyRoadMesh, siteMat, parkMat, amenityMat, basementGroup, basementMat, basementEdgeMat };
}

/** 마운트 시 층별 실제·시뮬레이션 타설 기록과 날짜 일수를 1회 사전 정규화해 타임라인 갱신 중 Date.parse 반복을 막는다. */
function buildFloorEntry(
  item: Resolved3DBuilding,
  stage: ProgressStage,
  batch: FloorBatch,
  y: number,
  bodyH: number,
  slabY: number | null,
  isBasement: boolean,
): FloorMeshEntry {
  const rawActual = item.building.records[stage.id];
  const actualRec: SimFloorRecord = rawActual
    ? {
      date: rawActual.date || '',
      plannedDate: rawActual.plannedDate || '',
      color: rawActual.colorCleared ? '' : (rawActual.color || ''),
      simulated: false,
    }
    : { date: '', plannedDate: '', color: '', simulated: false };
  const rawSim = item.simRecords[stage.id];
  const simRec: SimFloorRecord = rawSim
    ? {
      date: rawSim.date || '',
      plannedDate: rawSim.plannedDate || '',
      color: rawSim.color || '',
      simulated: Boolean(rawSim.simulated),
    }
    : { date: '', plannedDate: '', color: '', simulated: false };
  return {
    item,
    stage,
    batch,
    y,
    bodyH,
    slabY,
    pouredSlot: -1,
    baseColor: (isBasement ? COLOR_BASEMENT_DARK : COLOR_POURED_DARK).clone(),
    isBasement,
    poured: false,
    isTopPoured: false,
    isActiveCap: false,
    showGlass: false,
    showEdge: false,
    initialized: false,
    actualRec,
    actualDays: actualRec.date ? parseYmdDays(actualRec.date) : null,
    simRec,
    simDays: simRec.date ? parseYmdDays(simRec.date) : null,
    rec: null,
  };
}

/** 인접 동 정적 매스와 대상 동별 층 배치(InstancedMesh)·앵커를 생성한다. */
export function createBuildingMeshes(
  scene: THREE.Scene,
  data: Resolved3DScene,
  shared: {
    pouredMat: THREE.MeshStandardMaterial;
    glassMat: THREE.MeshStandardMaterial;
    wireEdgeMat: THREE.LineBasicMaterial;
    pouredLineMat: THREE.LineBasicMaterial;
    pouredMajorLineMat: THREE.LineBasicMaterial;
    basementLineMat: THREE.LineBasicMaterial;
    contextMat: THREE.MeshStandardMaterial;
    contextEdgeMat: THREE.LineBasicMaterial;
  },
  disposables: SceneDisposables,
): {
  contextGroup: THREE.Group;
  interactMeshes: THREE.InstancedMesh[];
  anchors: BuildingAnchor[];
  maxHeight: number;
} {
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { disposables.geometries.push(g); return g; };

  const contextGroup = new THREE.Group();
  const activeGroup = new THREE.Group();
  scene.add(contextGroup, activeGroup);

  const anchors: BuildingAnchor[] = [];
  const interactMeshes: THREE.InstancedMesh[] = [];
  let maxHeight = 24;

  if (data.contextBuildings.length > 0) {
    const ctxSolidGeos: THREE.BufferGeometry[] = [];
    const ctxEdgeGeos: THREE.BufferGeometry[] = [];
    for (const cb of data.contextBuildings) {
      const totalH = FIRST_FLOOR_H + ((cb.contextFloors ?? 25) - 1) * STD_FLOOR_H;
      const geo = new THREE.ExtrudeGeometry(makeShape(cb.polygon), { depth: totalH, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      ctxSolidGeos.push(geo);
      ctxEdgeGeos.push(new THREE.EdgesGeometry(geo, 22));
      anchors.push({ id: `ctx-${cb.dong}`, text: cb.dong, sub: '', done: false, context: true, x: cb.cx, y: totalH + 3.5, z: -cb.cy, floors: [], batches: [] });
    }
    const ctxMesh = new THREE.Mesh(trackGeo(mergeStaticMeshes(ctxSolidGeos)), shared.contextMat);
    ctxMesh.castShadow = true;
    ctxMesh.receiveShadow = true;
    contextGroup.add(ctxMesh);
    contextGroup.add(new THREE.LineSegments(trackGeo(mergeLineGeometries(ctxEdgeGeos)), shared.contextEdgeMat));
  }

  for (const item of data.buildings) {
    const sorted = [...item.building.stages].sort((a, c) => a.order - c.order);
    const below = sorted.filter(s => s.order < 0);
    const above = sorted.filter(s => s.order >= 0);
    const phStages = above.filter(s => s.order >= 1000 || /^PH|옥탑/i.test(s.name));
    const mainCount = below.length + (above.length - phStages.length);

    const mainPerim = buildPerimeterTemplate(item.polygon);
    const mainBatch = createFloorBatch([item.polygon], mainPerim, mainCount, below.length, shared, activeGroup, disposables);
    const batches: FloorBatch[] = [mainBatch];
    interactMeshes.push(mainBatch.pouredInst, mainBatch.glassInst);

    let phBatch: FloorBatch | null = null;
    if (phStages.length > 0) {
      const phPolygons = computeSafePenthousePolygons(item.polygon, item.penthousePolygons, item.penthousePolygon);
      const phPerim = buildMultiPerimeterTemplate(phPolygons);
      phBatch = createFloorBatch(phPolygons, phPerim, phStages.length, 0, shared, activeGroup, disposables, true);
      batches.push(phBatch);
      interactMeshes.push(phBatch.pouredInst, phBatch.glassInst);
    }

    const floorH = item.isHorizontalZone ? HORIZ_FLOOR_H : STD_FLOOR_H;
    const firstH = item.isHorizontalZone ? HORIZ_FLOOR_H : FIRST_FLOOR_H;
    const bFloors: FloorMeshEntry[] = [];

    let yBelow = 0;
    for (let i = below.length - 1; i >= 0; i--) {
      const stage = below[i];
      yBelow -= BASEMENT_H;
      const entry = buildFloorEntry(item, stage, mainBatch, yBelow, BASEMENT_H - 0.16, null, true);
      mainBatch.entries.push(entry);
      bFloors.push(entry);
    }

    let yCur = 0;
    for (let i = 0; i < above.length; i++) {
      const stage = above[i];
      const isPh = stage.order >= 1000 || /^PH|옥탑/i.test(stage.name);
      const isFirst = i === 0 && !isPh;
      const h = isFirst ? firstH : floorH;
      const batch = isPh && phBatch ? phBatch : mainBatch;
      const entry = buildFloorEntry(item, stage, batch, yCur, h - SLAB_BAND_H, yCur + h - SLAB_BAND_H, false);
      batch.entries.push(entry);
      bFloors.push(entry);
      yCur += h;
    }

    if (yCur > maxHeight) maxHeight = yCur;
    anchors.push({
      id: item.building.id,
      text: item.pinLabel,
      sub: '미착수',
      done: false,
      context: false,
      x: item.cx,
      y: Math.max(8, yCur) + 4,
      z: -item.cy,
      floors: bFloors,
      batches,
    });
  }

  return { contextGroup, interactMeshes, anchors, maxHeight };
}
