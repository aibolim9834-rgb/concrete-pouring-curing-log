import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { shortDate } from './date-only';
import type { ProgressStage } from './pouring-progress';
import {
  buildPngLegendItems,
  compute3DCompassDegrees,
  compute3DFogRange,
  computePortraitCameraScale,
  computeXrayExitPose,
  diffPourDays,
  guardCanvasPointerCapture,
  parseYmdDays,
  PngLabelSeed,
  PngLegendItem,
  Point2D,
  Progress3DMode,
  Progress3DSun,
  Progress3DTheme,
  Resolved3DBuilding,
  Resolved3DScene,
  resolvePngLabelBoxes,
  SimFloorRecord,
} from './progress-3d';

const STD_FLOOR_H = 2.85;
const FIRST_FLOOR_H = 3.75;
const HORIZ_FLOOR_H = 3.4;
const SLAB_BAND_H = 0.24;
const BASEMENT_H = 3.2;

export type CameraPreset = 'hero' | 'se' | 'focus' | 'top';

export interface Progress3DViewState {
  basis: string;
  mode: Progress3DMode;
  theme: Progress3DTheme;
  sun: Progress3DSun;
  xray: boolean;
  showContext: boolean;
  showWire: boolean;
  showLabels: boolean;
  playing?: boolean;
}

export interface Progress3DHoverInfo {
  x: number;
  y: number;
  buildingLabel: string;
  stageName: string;
  poured: boolean;
  date: string;
  plannedDate: string;
  diffDays: number | null;
  simulated: boolean;
  color: string;
}

export interface Progress3DLabelItem {
  id: string;
  text: string;
  sub: string;
  x: number;
  y: number;
  visible: boolean;
  done: boolean;
  context: boolean;
}

export interface Progress3DExportOptions {
  title: string;
  subtitle: string;
  dark: boolean;
  badge?: string;
  badgeIsCad?: boolean;
  usedMonths?: readonly [string, string][];
}

export interface Progress3DController {
  update: (next: Progress3DViewState) => { usedMonths: [string, string][] };
  setCameraPreset: (preset: CameraPreset) => void;
  alignNorth: () => void;
  exportPng: (options: Progress3DExportOptions) => string | null;
  dispose: () => void;
}

interface FloorBatch {
  pouredInst: THREE.InstancedMesh;
  glassInst: THREE.InstancedMesh;
  pouredSlots: (FloorMeshEntry | null)[];
  glassSlots: (FloorMeshEntry | null)[];
  wireLines: THREE.LineSegments;
  wirePosAttr: THREE.BufferAttribute;
  wireTemplate: Float32Array;
  entries: FloorMeshEntry[];
  boundsDirty: boolean;
}

interface FloorMeshEntry {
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
  showGlass: boolean;
  showEdge: boolean;
  initialized: boolean;
  actualRec: SimFloorRecord;
  actualDays: number | null;
  simRec: SimFloorRecord;
  simDays: number | null;
  rec: SimFloorRecord | null;
}

interface SceneDisposables {
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  instancedMeshes: THREE.InstancedMesh[];
}

interface DomPinEntry {
  anchor: BuildingAnchor;
  el: HTMLDivElement;
  subEl: HTMLSpanElement | null;
  lastSub: string;
  lastDone: boolean;
  lastVisible: boolean;
  lastTransform: string;
}

interface DomTooltipController {
  show: (entry: FloorMeshEntry, x: number, y: number, viewW: number, viewH: number) => void;
  hide: () => void;
}

interface BuildingAnchor {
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

const COLOR_POURED_DARK = new THREE.Color(0xD6D9E0);
const COLOR_POURED_LIGHT = new THREE.Color(0xEFECE4);
const COLOR_RECENT = new THREE.Color(0xEA580C);
const COLOR_BASEMENT_DARK = new THREE.Color(0x5B7A9E);
const COLOR_BASEMENT_LIGHT = new THREE.Color(0x8BA3BE);
const COLOR_SLAB_DARK = new THREE.Color(0x94A3B8);
const COLOR_SLAB_LIGHT = new THREE.Color(0xD2CEC4);
const COLOR_ACTIVE_CAP = new THREE.Color(0xF97316);
const COLOR_HOVER_ACCENT = new THREE.Color(0xFB923C);

const tmpMatrix = new THREE.Matrix4();
const tmpPos = new THREE.Vector3();
const tmpScale = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpColor = new THREE.Color();
const tmpDollyDir = new THREE.Vector3();
const tmpCamForward = new THREE.Vector3();

const WHEEL_ZOOM_STEP_PER_100PX = 0.175;
const WHEEL_ZOOM_DECAY_RATE = 14;
const WHEEL_ZOOM_EPSILON = 0.0008;
const DEFAULT_MAX_POLAR_ANGLE = Math.PI / 2 - 0.04;
const XRAY_MAX_POLAR_ANGLE = (115 * Math.PI) / 180;
const DEFAULT_MIN_CAM_Y = 4;

/** 커서 NDC 좌표를 향해 카메라와 OrbitControls 타깃을 지수 감쇠 한 스텝만큼 부드럽게 이동시킨다. */
function applySmoothCursorZoom(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  step: number,
  ndcX: number,
  ndcY: number,
  minCamY: number,
): boolean {
  const prevRadius = camera.position.distanceTo(controls.target);
  const nextRadius = Math.max(controls.minDistance, Math.min(controls.maxDistance, prevRadius * Math.exp(step)));
  let radiusDelta = prevRadius - nextRadius;
  if (Math.abs(radiusDelta) < 1e-4) return false;

  tmpDollyDir.set(ndcX, ndcY, 1).unproject(camera).sub(camera.position).normalize();
  if (radiusDelta > 0 && tmpDollyDir.y < -1e-4 && camera.position.y + tmpDollyDir.y * radiusDelta < minCamY) {
    radiusDelta = Math.max(0, (camera.position.y - minCamY) / (-tmpDollyDir.y));
    if (radiusDelta < 1e-4) return false;
  }

  const appliedRadius = Math.max(controls.minDistance, Math.min(controls.maxDistance, prevRadius - radiusDelta));
  camera.position.addScaledVector(tmpDollyDir, radiusDelta);
  camera.updateMatrixWorld();
  tmpCamForward.set(0, 0, -1).transformDirection(camera.matrix).multiplyScalar(appliedRadius);
  controls.target.copy(camera.position).add(tmpCamForward);
  return true;
}

/** 여러 정적 메쉬 지오메트리의 position·normal을 단일 BufferGeometry로 병합하고 임시 지오메트리를 해제한다. */
function mergeStaticMeshes(geos: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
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
function mergeLineGeometries(geos: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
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

function ceramicTint(hex: string, dark: boolean): THREE.Color {
  const c = new THREE.Color(hex || '#C8D6DE');
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, Math.min(hsl.s * 0.62, 0.55), dark ? Math.min(hsl.l * 0.72, 0.58) : Math.max(hsl.l, 0.68));
  return c;
}

/** 월별 타설 색상을 캐시해 타임라인 재생·갱신 중 Color 객체 반복 생성을 막는다. */
function createMonthColorCache(): (hex: string, dark: boolean) => THREE.Color {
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

/** 동별 단위 높이 지오메트리를 공유하는 InstancedMesh(타설/미타설 유리)와 병합 와이어프레임을 생성한다. */
function createFloorBatch(
  shape: THREE.Shape,
  floorCapacity: number,
  shared: {
    pouredMat: THREE.MeshStandardMaterial;
    glassMat: THREE.MeshStandardMaterial;
    wireEdgeMat: THREE.LineBasicMaterial;
  },
  parent: THREE.Group,
  disposables: SceneDisposables,
): FloorBatch {
  const cap = Math.max(1, floorCapacity);
  const unitGeo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, steps: 1, curveSegments: 1 });
  unitGeo.rotateX(-Math.PI / 2);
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
  pouredInst.userData = { slotEntries: pouredSlots };
  glassInst.userData = { slotEntries: glassSlots };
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

  const batch: FloorBatch = {
    pouredInst,
    glassInst,
    pouredSlots,
    glassSlots,
    wireLines,
    wirePosAttr,
    wireTemplate,
    entries: [],
    boundsDirty: true,
  };
  pouredInst.userData = { slotEntries: pouredSlots, batch };
  glassInst.userData = { slotEntries: glassSlots, batch };
  parent.add(pouredInst, glassInst, wireLines);
  return batch;
}

/** 배치 내 모든 층의 표시 상태·색상·슬래브·와이어프레임을 GPU 인스턴스 버퍼에 일괄 패킹한다. */
function syncFloorBatch(
  batch: FloorBatch,
  dark: boolean,
  hoveredEntry: FloorMeshEntry | null,
): void {
  const slabColor = dark ? COLOR_SLAB_DARK : COLOR_SLAB_LIGHT;
  let pouredCount = 0;
  let glassCount = 0;
  let wireOffset = 0;
  const tpl = batch.wireTemplate;
  const wireArr = batch.wirePosAttr.array as Float32Array;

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
        batch.pouredInst.setColorAt(sSlot, entry.isTopPoured ? COLOR_ACTIVE_CAP : slabColor);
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
}

/** 3D 동 라벨 핀 DOM 노드를 한 번만 생성해 프레임마다 React 리렌더 없이 위치만 갱신한다. */
function createDomPins(container: HTMLElement, anchors: readonly BuildingAnchor[]): DomPinEntry[] {
  container.replaceChildren();
  const frag = document.createDocumentFragment();
  const pins: DomPinEntry[] = [];
  for (const anchor of anchors) {
    const el = document.createElement('div');
    el.className = `p3d-pin${anchor.context ? ' is-context' : ''}`;
    el.style.left = '0px';
    el.style.top = '0px';
    el.style.display = 'none';
    const b = document.createElement('b');
    b.textContent = anchor.text;
    el.appendChild(b);
    let subEl: HTMLSpanElement | null = null;
    if (!anchor.context) {
      subEl = document.createElement('span');
      subEl.textContent = anchor.sub;
      el.appendChild(subEl);
    }
    frag.appendChild(el);
    pins.push({
      anchor,
      el,
      subEl,
      lastSub: anchor.sub,
      lastDone: anchor.done,
      lastVisible: false,
      lastTransform: '',
    });
  }
  container.appendChild(frag);
  return pins;
}

/** 3D 호버 툴팁 DOM을 한 번만 구성해 마우스 이동 시 React 리렌더 없이 내용과 transform만 갱신한다. */
function createDomTooltip(el: HTMLElement): DomTooltipController {
  const makeRow = (label: string): { row: HTMLDivElement; val: HTMLElement } => {
    const row = document.createElement('div');
    row.className = 'p3d-tt-row';
    const key = document.createElement('span');
    key.textContent = label;
    const val = document.createElement('strong');
    row.append(key, val);
    return { row, val };
  };
  const head = document.createElement('div');
  head.className = 'p3d-tt-head';
  const dot = document.createElement('i');
  dot.className = 'p3d-tt-dot';
  const title = document.createElement('span');
  head.append(dot, title);
  const status = makeRow('상태');
  const dateRow = makeRow('타설일');
  const planned = makeRow('예정일');
  const diff = makeRow('예정 대비');
  el.replaceChildren(head, status.row, dateRow.row, planned.row, diff.row);
  el.hidden = true;

  let lastKey = '';
  let lastTransform = '';
  return {
    show(entry, x, y, viewW, viewH) {
      const rec = entry.rec;
      const dateStr = rec?.date || '';
      const plannedStr = rec?.plannedDate || '';
      const color = rec?.color || '#EA580C';
      const simulated = Boolean(rec?.simulated);
      const key = `${entry.item.building.id}:${entry.stage.id}:${entry.poured ? 1 : 0}:${dateStr}:${plannedStr}:${color}:${simulated ? 1 : 0}`;
      if (key !== lastKey) {
        lastKey = key;
        dot.style.background = entry.poured ? color : 'transparent';
        title.textContent = `${entry.item.label} ${entry.stage.name}`;
        status.val.textContent = entry.poured ? (simulated ? '완공 시뮬레이션' : '타설 완료') : '미타설';
        dateRow.val.textContent = entry.poured ? shortDate(dateStr, '.') : '-';
        planned.row.hidden = !plannedStr;
        if (plannedStr) planned.val.textContent = shortDate(plannedStr, '.');
        const diffDays = entry.poured && plannedStr ? diffPourDays(dateStr, plannedStr) : null;
        diff.row.hidden = diffDays === null;
        if (diffDays !== null) {
          diff.val.textContent = diffDays === 0 ? '일치' : diffDays < 0 ? `${Math.abs(diffDays)}일 빠름` : `${diffDays}일 늦음`;
          diff.val.className = diffDays <= 0 ? 'is-fast' : 'is-late';
        }
      }
      const left = Math.round(Math.min(viewW - 205, Math.max(12, x + 14)));
      const top = Math.round(Math.min(viewH - 135, Math.max(12, y - 12)));
      const tf = `translate3d(${left}px,${top}px,0)`;
      if (tf !== lastTransform) {
        el.style.transform = tf;
        lastTransform = tf;
      }
      if (el.hidden) el.hidden = false;
    },
    hide() {
      if (!el.hidden) el.hidden = true;
    },
  };
}

function createEnvironment(
  scene: THREE.Scene,
  data: Resolved3DScene,
  maxBasementDepth: number,
  disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] },
): {
  board: THREE.Mesh;
  grid: THREE.GridHelper;
  boardMat: THREE.MeshStandardMaterial;
  roadMat: THREE.MeshStandardMaterial;
  siteMat: THREE.MeshStandardMaterial;
  parkMat: THREE.MeshStandardMaterial;
  amenityMat: THREE.MeshStandardMaterial;
  basementGroup: THREE.Group | null;
  basementMat: THREE.MeshStandardMaterial | null;
  basementEdgeMat: THREE.LineBasicMaterial | null;
} {
  const group = new THREE.Group();
  scene.add(group);
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { disposables.geometries.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { disposables.materials.push(m); return m; };

  const boardSize = Math.max(1200, data.span * 6);
  const boardMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x161B26, roughness: 0.94 }));
  const board = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(boardSize, boardSize)), boardMat);
  board.rotation.x = -Math.PI / 2;
  board.position.set(data.centerX, -0.36, data.centerZ);
  board.receiveShadow = true;
  group.add(board);

  const grid = new THREE.GridHelper(Math.round(data.span * 2.4), 32, 0x30394D, 0x202736);
  grid.position.set(data.centerX, -0.28, data.centerZ);
  group.add(grid);

  const roadMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1F2636, roughness: 0.92 }));
  if (data.roads.length > 0) {
    const roadGeos = data.roads.map(r => {
      const rg = new THREE.BoxGeometry(r.width, 0.14, r.depth);
      rg.translate(r.cx, -0.22, r.cz);
      return rg;
    });
    const roadMesh = new THREE.Mesh(trackGeo(mergeStaticMeshes(roadGeos)), roadMat);
    roadMesh.receiveShadow = true;
    group.add(roadMesh);
  }

  const siteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x202736, roughness: 0.88 }));
  const siteGeo = trackGeo(new THREE.ExtrudeGeometry(makeShape(data.siteBoundary), { depth: 0.36, bevelEnabled: false }));
  const siteMesh = new THREE.Mesh(siteGeo, siteMat);
  siteMesh.rotation.x = -Math.PI / 2;
  siteMesh.position.y = -0.36;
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

  return { board, grid, boardMat, roadMat, siteMat, parkMat, amenityMat, basementGroup, basementMat, basementEdgeMat };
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

function createBuildingMeshes(
  scene: THREE.Scene,
  data: Resolved3DScene,
  shared: {
    pouredMat: THREE.MeshStandardMaterial;
    glassMat: THREE.MeshStandardMaterial;
    wireEdgeMat: THREE.LineBasicMaterial;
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

    const mainShape = makeShape(item.polygon);
    const mainBatch = createFloorBatch(mainShape, mainCount, shared, activeGroup, disposables);
    const batches: FloorBatch[] = [mainBatch];
    interactMeshes.push(mainBatch.pouredInst, mainBatch.glassInst);

    let phBatch: FloorBatch | null = null;
    if (phStages.length > 0) {
      const phShape = item.penthousePolygon
        ? makeShape(item.penthousePolygon)
        : makeShape(item.polygon, 0.56, [item.cx, item.cy]);
      phBatch = createFloorBatch(phShape, phStages.length, shared, activeGroup, disposables);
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

/** 컨테이너에 Three.js 건축 모형 씬을 마운트하고 제어 인터페이스를 반환한다. */
export function mountProgress3DScene(
  container: HTMLElement,
  data: Resolved3DScene,
  callbacks: {
    onHover?: (info: Progress3DHoverInfo | null) => void;
    onLabels?: (labels: Progress3DLabelItem[]) => void;
    onManualCamera?: () => void;
    onContextLost?: () => void;
    onContextRestored?: () => void;
    labelsContainer?: HTMLElement | null;
    tooltipElement?: HTMLElement | null;
    compassElement?: HTMLElement | null;
  },
): Progress3DController {
  const isCompact = container.clientWidth <= 760;
  // exportPng가 캡처 직전 같은 틱에서 renderer.render를 호출하므로 preserveDrawingBuffer 복사를 끈다.
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isCompact ? 1.5 : 2));
  renderer.setSize(Math.max(1, container.clientWidth), Math.max(1, container.clientHeight));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // 태양·건물 상태가 바뀔 때(update)만 그림자 맵을 갱신해 카메라 회전 중 중복 그림자 패스를 제거한다.
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x11151D);
  const sceneFog = new THREE.Fog(0x11151D, 400, 1200);
  scene.fog = sceneFog;

  const camera = new THREE.PerspectiveCamera(36, Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight), 1, 2400);
  // 비활성 포인터 ID로 OrbitControls.onPointerDown이 NotFoundError를 던지지 않도록 방어한다.
  const restorePointerCapture = guardCanvasPointerCapture(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.1;
  controls.zoomToCursor = true;
  controls.maxPolarAngle = DEFAULT_MAX_POLAR_ANGLE;
  controls.minDistance = 42;
  controls.maxDistance = Math.max(520, data.span * 2.8);

  const hemiLight = new THREE.HemisphereLight(0xFFFDF8, 0x334155, 0.72);
  const sunLight = new THREE.DirectionalLight(0xFFF9EE, 1.0);
  sunLight.target.position.set(data.centerX, 0, data.centerZ);
  sunLight.castShadow = true;
  const shadowRes = isCompact ? 1024 : 2048;
  sunLight.shadow.mapSize.set(shadowRes, shadowRes);
  const sBounds = Math.max(160, data.span * 0.85);
  sunLight.shadow.camera.near = 20;
  sunLight.shadow.camera.far = Math.max(700, data.span * 3);
  sunLight.shadow.camera.left = -sBounds;
  sunLight.shadow.camera.right = sBounds;
  sunLight.shadow.camera.top = sBounds;
  sunLight.shadow.camera.bottom = -sBounds;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.04;
  const rimLight = new THREE.DirectionalLight(0x93C5FD, 0.34);
  rimLight.position.set(-180, 110, -140);
  scene.add(hemiLight, sunLight, sunLight.target, rimLight);

  const disposables: SceneDisposables = { geometries: [], materials: [], instancedMeshes: [] };
  const getMonthColor = createMonthColorCache();
  // InstancedMesh의 per-instance 색상과 곱해지므로 기본 색상을 흰색(0xFFFFFF)으로 둔다.
  const pouredMat = new THREE.MeshStandardMaterial({ color: 0xFFFFFF, roughness: 0.78, metalness: 0.04 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xCBD5E1, roughness: 0.32, metalness: 0.05, transparent: true, opacity: 0.13, depthWrite: false });
  const wireEdgeMat = new THREE.LineBasicMaterial({ color: 0x64748B, transparent: true, opacity: 0.34 });
  const contextMat = new THREE.MeshStandardMaterial({ color: 0x2B3447, roughness: 0.85, transparent: true, opacity: 0.56 });
  const contextEdgeMat = new THREE.LineBasicMaterial({ color: 0x64748B, transparent: true, opacity: 0.45 });
  disposables.materials.push(pouredMat, glassMat, wireEdgeMat, contextMat, contextEdgeMat);

  const maxBelowCount = data.buildings.reduce(
    (max, item) => Math.max(max, item.building.stages.filter(s => s.order < 0).length),
    0,
  );
  const maxBasementDepth = Math.max(6.4, maxBelowCount * BASEMENT_H + 0.6);
  const env = createEnvironment(scene, data, maxBasementDepth, disposables);
  const built = createBuildingMeshes(scene, data, { pouredMat, glassMat, wireEdgeMat, contextMat, contextEdgeMat }, disposables);
  const domPins = callbacks.labelsContainer ? createDomPins(callbacks.labelsContainer, built.anchors) : null;
  const domTooltip = callbacks.tooltipElement ? createDomTooltip(callbacks.tooltipElement) : null;

  let viewW = Math.max(1, container.clientWidth);
  let viewH = Math.max(1, container.clientHeight);
  let rectLeft = 0;
  let rectTop = 0;
  let rectW = viewW;
  let rectH = viewH;
  const syncViewportMetrics = (): void => {
    viewW = Math.max(1, container.clientWidth);
    viewH = Math.max(1, container.clientHeight);
    const rect = renderer.domElement.getBoundingClientRect();
    rectLeft = rect.left;
    rectTop = rect.top;
    rectW = rect.width || viewW;
    rectH = rect.height || viewH;
  };
  syncViewportMetrics();

  // 45층급 초고층·좁은 대지·세로(모바일 390px) 뷰포트에서도 상단 2줄 툴바와 핀이 겹치지 않도록 거리·타깃 높이를 산출한다.
  const sBoundsFinal = Math.max(160, data.span * 0.85, built.maxHeight * 1.35);
  sunLight.shadow.camera.far = Math.max(700, data.span * 3, built.maxHeight * 5);
  sunLight.shadow.camera.left = -sBoundsFinal;
  sunLight.shadow.camera.right = sBoundsFinal;
  sunLight.shadow.camera.top = sBoundsFinal;
  sunLight.shadow.camera.bottom = -sBoundsFinal;
  sunLight.shadow.camera.updateProjectionMatrix();
  const baseMaxDistance = Math.max(520, data.span * 2.8, built.maxHeight * 6.0);
  controls.maxDistance = baseMaxDistance * computePortraitCameraScale(container.clientWidth, container.clientHeight);

  const focusX = data.buildings.length
    ? data.buildings.reduce((s, b) => s + b.cx, 0) / data.buildings.length
    : data.centerX;
  const focusZ = data.buildings.length
    ? data.buildings.reduce((s, b) => s - b.cy, 0) / data.buildings.length
    : data.centerZ;
  const midY = Math.max(14, built.maxHeight * 0.52);
  const getPresetPose = (preset: CameraPreset): { pos: [number, number, number]; target: [number, number, number] } => {
    const portraitScale = computePortraitCameraScale(container.clientWidth, container.clientHeight);
    const dist = Math.max(155, data.span * 1.15, built.maxHeight * 3.05) * portraitScale;
    const cx = data.centerX;
    const cz = data.centerZ;
    const map: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
      hero: { pos: [focusX - dist * 0.65, Math.max(95, midY + dist * 0.48), focusZ + dist * 0.68], target: [(focusX + cx) / 2, midY, (focusZ + cz) / 2] },
      se: { pos: [cx + dist * 0.72, Math.max(105, midY + dist * 0.52), cz + dist * 0.72], target: [cx, midY, cz] },
      focus: { pos: [focusX - dist * 0.48, Math.max(64, midY + dist * 0.24), focusZ + dist * 0.36], target: [focusX, midY * 0.85, focusZ] },
      top: { pos: [cx, Math.max(240, built.maxHeight + dist * 1.32), cz + 35], target: [cx, 0, cz] },
    };
    return map[preset];
  };

  const initialPose = getPresetPose('hero');
  camera.far = Math.max(2400, Math.hypot(...initialPose.pos) * 5);
  camera.updateProjectionMatrix();
  camera.position.set(...initialPose.pos);
  controls.target.set(...initialPose.target);
  controls.update();

  let currentView: Progress3DViewState = {
    basis: '2026-12-14', mode: 'actual', theme: 'dark', sun: 'noon',
    xray: false, showContext: true, showWire: true, showLabels: true,
  };
  let hoveredEntry: FloorMeshEntry | null = null;
  let camAnim: { t0: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; t0v: THREE.Vector3; t1v: THREE.Vector3 } | null = null;
  let pointerDown = false;
  let wheelZoomRemaining = 0;
  let wheelZoomNdcX = 0;
  let wheelZoomNdcY = 0;
  let lastFrameAt = 0;
  let rafId = 0;
  let rendering = false;
  let needsRender = false;
  let contextLost = false;
  let disposed = false;

  const projVec = new THREE.Vector3();
  const prevCamPos = new THREE.Vector3();
  const prevTarget = new THREE.Vector3();
  let lastCompassDeg = Number.NaN;
  let lastFogNear = -1;
  let lastFogFar = -1;

  /** 카메라 거리·단지 폭·테마에 맞춰 선형 안개 거리를 동기화해 원거리(세로 모바일)에서도 건물 색을 선명하게 유지한다. */
  const syncFog = (dark = currentView.theme === 'dark'): void => {
    const camDist = camera.position.distanceTo(controls.target);
    const { near, far } = compute3DFogRange(camDist, data.span, dark);
    if (Math.abs(near - lastFogNear) >= 4 || Math.abs(far - lastFogFar) >= 8) {
      lastFogNear = near;
      lastFogFar = far;
      sceneFog.near = near;
      sceneFog.far = far;
      if (camera.far < far * 1.35) {
        camera.far = Math.ceil(far * 1.45);
        camera.updateProjectionMatrix();
      }
    }
  };
  syncFog(true);

  const syncCompass = (): void => {
    const el = callbacks.compassElement;
    if (!el) return;
    const deg = compute3DCompassDegrees(
      camera.position.x - controls.target.x,
      camera.position.z - controls.target.z,
    );
    if (deg !== lastCompassDeg) {
      lastCompassDeg = deg;
      el.style.transform = `rotate(${deg}deg)`;
    }
  };

  const syncLabels = (): void => {
    const w = viewW;
    const h = viewH;
    if (domPins) {
      for (const pin of domPins) {
        const a = pin.anchor;
        if (!currentView.showLabels || (a.context && !currentView.showContext)) {
          if (pin.lastVisible) {
            pin.el.style.display = 'none';
            pin.lastVisible = false;
          }
          continue;
        }
        projVec.set(a.x, a.y, a.z).project(camera);
        const visible = projVec.z <= 1;
        if (!visible) {
          if (pin.lastVisible) {
            pin.el.style.display = 'none';
            pin.lastVisible = false;
          }
          continue;
        }
        if (!pin.lastVisible) {
          pin.el.style.display = '';
          pin.lastVisible = true;
        }
        if (pin.subEl && pin.lastSub !== a.sub) {
          pin.subEl.textContent = a.sub;
          pin.lastSub = a.sub;
        }
        if (pin.lastDone !== a.done) {
          pin.el.classList.toggle('is-done', a.done);
          pin.lastDone = a.done;
        }
        const x = Math.round((projVec.x * 0.5 + 0.5) * w);
        const y = Math.round((-projVec.y * 0.5 + 0.5) * h);
        const tf = `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`;
        if (pin.lastTransform !== tf) {
          pin.el.style.transform = tf;
          pin.lastTransform = tf;
        }
      }
      return;
    }
    if (!callbacks.onLabels) return;
    const list: Progress3DLabelItem[] = built.anchors.map(a => {
      if (!currentView.showLabels || (a.context && !currentView.showContext)) {
        return { id: a.id, text: a.text, sub: a.sub, x: 0, y: 0, visible: false, done: a.done, context: a.context };
      }
      projVec.set(a.x, a.y, a.z).project(camera);
      return {
        id: a.id,
        text: a.text,
        sub: a.sub,
        x: (projVec.x * 0.5 + 0.5) * w,
        y: (-projVec.y * 0.5 + 0.5) * h,
        visible: projVec.z <= 1,
        done: a.done,
        context: a.context,
      };
    });
    callbacks.onLabels(list);
  };

  // 필요한 프레임(회전·애니메이션·상태 변경)에만 WebGL을 렌더하고 정지 상태에서는 루프를 멈춘다.
  const renderFrame = (now: number): void => {
    rafId = 0;
    if (disposed || contextLost) return;
    // 프레임 실행 중 controls.update()의 change 이벤트가 rAF를 중복 예약하지 않도록 차단한다.
    rendering = true;
    needsRender = false;
    const dt = lastFrameAt > 0 ? Math.min(0.05, Math.max(0.001, (now - lastFrameAt) / 1000)) : 1 / 60;
    lastFrameAt = now;
    let moved = false;
    try {
      prevCamPos.copy(camera.position);
      prevTarget.copy(controls.target);
      if (camAnim) {
        const t = Math.min(1, (now - camAnim.t0) / camAnim.dur);
        const ease = 1 - Math.pow(1 - t, 3);
        camera.position.lerpVectors(camAnim.p0, camAnim.p1, ease);
        controls.target.lerpVectors(camAnim.t0v, camAnim.t1v, ease);
        if (t >= 1) {
          camAnim = null;
          controls.maxPolarAngle = currentView.xray ? XRAY_MAX_POLAR_ANGLE : DEFAULT_MAX_POLAR_ANGLE;
        }
      } else if (wheelZoomRemaining !== 0) {
        const factor = 1 - Math.exp(-WHEEL_ZOOM_DECAY_RATE * dt);
        let step = wheelZoomRemaining * factor;
        wheelZoomRemaining -= step;
        if (Math.abs(wheelZoomRemaining) < WHEEL_ZOOM_EPSILON) {
          step += wheelZoomRemaining;
          wheelZoomRemaining = 0;
        }
        const minCamY = currentView.xray ? -maxBasementDepth : DEFAULT_MIN_CAM_Y;
        if (!applySmoothCursorZoom(camera, controls, step, wheelZoomNdcX, wheelZoomNdcY, minCamY)) {
          wheelZoomRemaining = 0;
        }
      }
      controls.update();
      syncFog();
      renderer.render(scene, camera);
      syncLabels();
      syncCompass();
      moved = camera.position.distanceToSquared(prevCamPos) > 1e-6
        || controls.target.distanceToSquared(prevTarget) > 1e-6;
    } finally {
      rendering = false;
    }
    if (!disposed && !contextLost && rafId === 0 && (camAnim !== null || wheelZoomRemaining !== 0 || moved || pointerDown || needsRender)) {
      rafId = requestAnimationFrame(renderFrame);
    } else if (rafId === 0) {
      lastFrameAt = 0;
    }
  };

  const scheduleRender = (): void => {
    if (disposed || contextLost) return;
    needsRender = true;
    if (!rendering && rafId === 0) {
      rafId = requestAnimationFrame(renderFrame);
    }
  };

  const setCameraPreset = (preset: CameraPreset): void => {
    wheelZoomRemaining = 0;
    const next = getPresetPose(preset);
    camAnim = {
      t0: performance.now(),
      dur: 620,
      p0: camera.position.clone(),
      p1: new THREE.Vector3(...next.pos),
      t0v: controls.target.clone(),
      t1v: new THREE.Vector3(...next.target),
    };
    scheduleRender();
  };

  const alignNorth = (): void => {
    wheelZoomRemaining = 0;
    const dx = camera.position.x - controls.target.x;
    const dy = camera.position.y - controls.target.y;
    const dz = camera.position.z - controls.target.z;
    const horiz = Math.max(40, Math.hypot(dx, dz));
    camAnim = {
      t0: performance.now(),
      dur: 480,
      p0: camera.position.clone(),
      p1: new THREE.Vector3(controls.target.x, controls.target.y + dy, controls.target.z + horiz),
      t0v: controls.target.clone(),
      t1v: controls.target.clone(),
    };
    scheduleRender();
  };

  const setOpaqueXray = (mat: THREE.MeshStandardMaterial, xray: boolean, xrayOpacity: number): void => {
    if (mat.transparent !== xray) {
      mat.transparent = xray;
      mat.needsUpdate = true;
    }
    mat.opacity = xray ? xrayOpacity : 1;
    mat.depthWrite = !xray;
  };

  const applyThemeAndSun = (view: Progress3DViewState): void => {
    const dark = view.theme === 'dark';
    const bg = dark ? 0x11151D : 0xF0EEE7;
    (scene.background as THREE.Color).setHex(bg);
    sceneFog.color.setHex(bg);
    syncFog(dark);
    env.boardMat.color.setHex(dark ? 0x161B26 : 0xE7E4DC);
    env.roadMat.color.setHex(dark ? 0x1F2636 : 0xD6D3CA);
    env.siteMat.color.setHex(dark ? 0x202736 : 0xF5F3EC);
    env.parkMat.color.setHex(dark ? 0x1E352B : 0xDCE5D5);
    env.amenityMat.color.setHex(dark ? 0x2C3547 : 0xEAE7DF);
    contextMat.color.setHex(dark ? 0x2B3447 : 0xECEAE4);
    wireEdgeMat.color.setHex(dark ? 0x64748B : 0x94A3B8);
    hemiLight.groundColor.setHex(dark ? 0x334155 : 0xD9D4C7);

    if (view.sun === 'morning') {
      sunLight.position.set(data.centerX + 220, 175, data.centerZ - 130);
      sunLight.color.setHex(0xFFF6E5);
      sunLight.intensity = dark ? 1.05 : 1.15;
    } else if (view.sun === 'golden') {
      sunLight.position.set(data.centerX - 230, 105, data.centerZ + 160);
      sunLight.color.setHex(0xFFD7A8);
      sunLight.intensity = dark ? 1.2 : 1.3;
    } else {
      sunLight.position.set(data.centerX + 170, 250, data.centerZ + 150);
      sunLight.color.setHex(0xFFF9EE);
      sunLight.intensity = dark ? 0.98 : 1.15;
    }

    env.board.visible = !view.xray;
    env.grid.visible = !view.xray;
    setOpaqueXray(env.roadMat, view.xray, 0.16);
    setOpaqueXray(env.siteMat, view.xray, 0.14);
    env.parkMat.opacity = view.xray ? 0.12 : 0.85;
    env.parkMat.depthWrite = !view.xray;
    setOpaqueXray(env.amenityMat, view.xray, 0.22);
    if (env.basementGroup) env.basementGroup.visible = view.xray;
    if (env.basementMat) env.basementMat.color.setHex(dark ? 0x38BDF8 : 0x475569);
    if (env.basementEdgeMat) env.basementEdgeMat.color.setHex(dark ? 0x7DD3FC : 0x334155);
    built.contextGroup.visible = view.showContext;

    if (view.xray) {
      controls.maxPolarAngle = XRAY_MAX_POLAR_ANGLE;
    } else {
      const exitPose = computeXrayExitPose(
        [camera.position.x, camera.position.y, camera.position.z],
        [controls.target.x, controls.target.y, controls.target.z],
        DEFAULT_MAX_POLAR_ANGLE,
        DEFAULT_MIN_CAM_Y,
      );
      if (exitPose) {
        // 지상 복귀 애니메이션 중 첫 프레임 스냅을 막기 위해 완료 시점까지 현재 상한을 유지한다.
        wheelZoomRemaining = 0;
        camAnim = {
          t0: performance.now(),
          dur: 320,
          p0: camera.position.clone(),
          p1: new THREE.Vector3(...exitPose.pos),
          t0v: controls.target.clone(),
          t1v: new THREE.Vector3(...exitPose.target),
        };
      } else {
        controls.maxPolarAngle = DEFAULT_MAX_POLAR_ANGLE;
      }
    }
  };

  let prevView: Progress3DViewState | null = null;
  let lastShadowUpdateAt = 0;
  let pendingShadowUpdate = false;

  const update = (next: Progress3DViewState): { usedMonths: [string, string][] } => {
    const prev = prevView;
    currentView = next;
    const dark = next.theme === 'dark';
    const envChanged = !prev
      || prev.theme !== next.theme
      || prev.sun !== next.sun
      || prev.xray !== next.xray
      || prev.showContext !== next.showContext;
    const darkChanged = !prev || (prev.theme === 'dark') !== dark;
    if (envChanged) applyThemeAndSun(next);

    const basisDays = parseYmdDays(next.basis) ?? 0;
    const usedMonths = new Map<string, string>();
    const dirtyBatches = new Set<FloorBatch>();
    let shadowGeometryChanged = false;
    let labelChanged = !prev || prev.showLabels !== next.showLabels;

    for (const anchor of built.anchors) {
      if (anchor.context) continue;
      let bDone = 0;
      let bTop: ProgressStage | null = null;
      for (const entry of anchor.floors) {
        const recDays = next.mode === 'sim' ? entry.simDays : entry.actualDays;
        if (recDays !== null && recDays <= basisDays) {
          bDone++;
          if (!bTop || entry.stage.order > bTop.order) bTop = entry.stage;
        }
      }
      if (darkChanged) {
        for (const batch of anchor.batches) dirtyBatches.add(batch);
      }
      for (const entry of anchor.floors) {
        const rec = next.mode === 'sim' ? entry.simRec : entry.actualRec;
        const recDays = next.mode === 'sim' ? entry.simDays : entry.actualDays;
        const poured = recDays !== null && recDays <= basisDays;
        const showBasement = entry.isBasement ? next.xray : true;
        const nextPoured = poured && showBasement;
        const nextTopPoured = nextPoured && Boolean(bTop && entry.stage.id === bTop.id);
        const isRecent = poured && recDays !== null && basisDays - recDays >= 0 && basisDays - recDays <= 21;

        let nextColor = entry.baseColor;
        let nextShowGlass = false;
        let nextShowEdge = false;
        if (nextPoured) {
          if (next.theme === 'month') {
            const hex = rec.color || '#B6E6FF';
            nextColor = getMonthColor(hex, dark);
            const ym = rec.date.slice(0, 7);
            if (!usedMonths.has(ym)) usedMonths.set(ym, hex);
          } else if (isRecent) {
            nextColor = COLOR_RECENT;
          } else if (dark) {
            nextColor = entry.isBasement ? COLOR_BASEMENT_DARK : COLOR_POURED_DARK;
          } else {
            nextColor = entry.isBasement ? COLOR_BASEMENT_LIGHT : COLOR_POURED_LIGHT;
          }
          nextShowEdge = entry.isBasement && next.xray;
        } else if (!poured && showBasement && next.showWire) {
          nextShowGlass = true;
          nextShowEdge = true;
        }

        const colorChanged = !entry.initialized || !entry.baseColor.equals(nextColor);
        const stateChanged = !entry.initialized
          || entry.poured !== nextPoured
          || entry.isTopPoured !== nextTopPoured
          || entry.showGlass !== nextShowGlass
          || entry.showEdge !== nextShowEdge
          || colorChanged;

        if (entry.poured !== nextPoured) shadowGeometryChanged = true;
        entry.poured = nextPoured;
        entry.isTopPoured = nextTopPoured;
        entry.showGlass = nextShowGlass;
        entry.showEdge = nextShowEdge;
        entry.rec = rec;
        entry.initialized = true;
        if (colorChanged) entry.baseColor.copy(nextColor);
        if (stateChanged) dirtyBatches.add(entry.batch);
      }

      const pct = anchor.floors.length ? Math.round((bDone / anchor.floors.length) * 100) : 0;
      const nextDone = pct >= 100;
      const nextSub = bTop ? `${bTop.name} · ${pct}%` : '미착수';
      if (anchor.done !== nextDone || anchor.sub !== nextSub) {
        anchor.done = nextDone;
        anchor.sub = nextSub;
        labelChanged = true;
      }
    }

    if (hoveredEntry) {
      if (next.playing || (!hoveredEntry.poured && !hoveredEntry.showGlass)) {
        dirtyBatches.add(hoveredEntry.batch);
        hoveredEntry = null;
        renderer.domElement.style.cursor = 'grab';
        clearHoverUi();
      } else if (domTooltip && callbacks.tooltipElement && !callbacks.tooltipElement.hidden) {
        domTooltip.show(hoveredEntry, pendingClientX, pendingClientY, viewW, viewH);
      }
    }

    dirtyBatches.forEach(batch => {
      syncFloorBatch(batch, dark, hoveredEntry);
    });

    const envShadowChanged = !prev
      || prev.sun !== next.sun
      || prev.xray !== next.xray
      || prev.showContext !== next.showContext;
    const stoppedPlaying = Boolean(prev?.playing) && !next.playing;
    if (envShadowChanged || shadowGeometryChanged) pendingShadowUpdate = true;

    const now = performance.now();
    if (pendingShadowUpdate && (!next.playing || envShadowChanged || stoppedPlaying || now - lastShadowUpdateAt >= 140)) {
      renderer.shadowMap.needsUpdate = true;
      lastShadowUpdateAt = now;
      pendingShadowUpdate = false;
    }
    prevView = next;

    if (!prev || envChanged || dirtyBatches.size > 0 || labelChanged || stoppedPlaying) {
      scheduleRender();
    }
    return { usedMonths: Array.from(usedMonths.entries()).sort((a, b) => a[0].localeCompare(b[0])).slice(-6) };
  };

  const setEntryHover = (entry: FloorMeshEntry | null, active: boolean): void => {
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
  };

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(-9, -9);
  let hoverRafId = 0;
  let hasPendingHover = false;
  let pendingClientX = 0;
  let pendingClientY = 0;

  const clearHoverUi = (): void => {
    hasPendingHover = false;
    if (hoverRafId !== 0) {
      cancelAnimationFrame(hoverRafId);
      hoverRafId = 0;
    }
    domTooltip?.hide();
    callbacks.onHover?.(null);
  };

  const flushHover = (): void => {
    hoverRafId = 0;
    if (disposed || contextLost || pointerDown || !hasPendingHover) return;
    hasPendingHover = false;
    if (!rectW || !rectH) return;
    pointer.x = ((pendingClientX - rectLeft) / rectW) * 2 - 1;
    pointer.y = -((pendingClientY - rectTop) / rectH) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const activeTargets = built.interactMeshes.filter(m => {
      if (!m.visible || m.count <= 0) return false;
      const batch = (m.userData as { batch?: FloorBatch }).batch;
      if (batch?.boundsDirty) {
        if (batch.pouredInst.count > 0) {
          batch.pouredInst.computeBoundingSphere();
          batch.pouredInst.computeBoundingBox();
        }
        if (batch.glassInst.count > 0) {
          batch.glassInst.computeBoundingSphere();
          batch.glassInst.computeBoundingBox();
        }
        batch.boundsDirty = false;
      }
      return !m.boundingBox || raycaster.ray.intersectsBox(m.boundingBox);
    });
    const hits = activeTargets.length ? raycaster.intersectObjects(activeTargets, false) : [];
    const hit = hits[0];
    const slotEntries = hit ? (hit.object.userData as { slotEntries?: (FloorMeshEntry | null)[] }).slotEntries : undefined;
    const nextEntry = hit && hit.instanceId !== undefined && slotEntries ? (slotEntries[hit.instanceId] ?? null) : null;

    if (nextEntry !== hoveredEntry) {
      setEntryHover(hoveredEntry, false);
      hoveredEntry = nextEntry;
      setEntryHover(hoveredEntry, true);
      scheduleRender();
    }
    if (nextEntry) {
      renderer.domElement.style.cursor = 'pointer';
      if (domTooltip) {
        domTooltip.show(nextEntry, pendingClientX, pendingClientY, viewW, viewH);
      } else if (callbacks.onHover) {
        const rec = nextEntry.rec;
        callbacks.onHover({
          x: pendingClientX,
          y: pendingClientY,
          buildingLabel: nextEntry.item.label,
          stageName: nextEntry.stage.name,
          poured: nextEntry.poured,
          date: rec?.date || '',
          plannedDate: rec?.plannedDate || '',
          diffDays: nextEntry.poured && rec?.plannedDate ? diffPourDays(rec.date, rec.plannedDate) : null,
          simulated: Boolean(rec?.simulated),
          color: rec?.color || '#EA580C',
        });
      }
    } else {
      renderer.domElement.style.cursor = 'grab';
      domTooltip?.hide();
      callbacks.onHover?.(null);
    }
  };

  const onPointerDown = (): void => {
    pointerDown = true;
    wheelZoomRemaining = 0;
    camAnim = null;
    controls.maxPolarAngle = currentView.xray ? XRAY_MAX_POLAR_ANGLE : DEFAULT_MAX_POLAR_ANGLE;
    callbacks.onManualCamera?.();
    clearHoverUi();
    scheduleRender();
  };
  const onPointerUp = (): void => {
    if (!pointerDown) return;
    pointerDown = false;
    scheduleRender();
  };
  const onWheel = (e: WheelEvent): void => {
    if (disposed || !controls.enabled || !controls.enableZoom) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const rawDelta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 120 : e.deltaY;
    const clamped = Math.max(-260, Math.min(260, rawDelta));
    if (clamped === 0) return;
    if (rectW > 0 && rectH > 0) {
      wheelZoomNdcX = ((e.clientX - rectLeft) / rectW) * 2 - 1;
      wheelZoomNdcY = -((e.clientY - rectTop) / rectH) * 2 + 1;
    }
    camAnim = null;
    controls.maxPolarAngle = currentView.xray ? XRAY_MAX_POLAR_ANGLE : DEFAULT_MAX_POLAR_ANGLE;
    callbacks.onManualCamera?.();
    wheelZoomRemaining = Math.max(-1.4, Math.min(1.4, wheelZoomRemaining + (clamped / 100) * WHEEL_ZOOM_STEP_PER_100PX));
    scheduleRender();
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (pointerDown || e.pointerType === 'touch') return;
    pendingClientX = e.clientX;
    pendingClientY = e.clientY;
    hasPendingHover = true;
    if (hoverRafId === 0) {
      hoverRafId = requestAnimationFrame(flushHover);
    }
  };
  const onPointerLeave = (): void => {
    if (hoveredEntry?.poured) {
      setEntryHover(hoveredEntry, false);
      scheduleRender();
    }
    hoveredEntry = null;
    clearHoverUi();
  };

  const onWebGLContextLost = (e: Event): void => {
    e.preventDefault();
    if (disposed || contextLost) return;
    contextLost = true;
    pointerDown = false;
    camAnim = null;
    wheelZoomRemaining = 0;
    controls.enabled = false;
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    clearHoverUi();
    callbacks.onContextLost?.();
  };
  const onWebGLContextRestored = (): void => {
    if (disposed) return;
    contextLost = false;
    controls.enabled = true;
    renderer.shadowMap.needsUpdate = true;
    prevView = null;
    update(currentView);
    callbacks.onContextRestored?.();
  };

  controls.addEventListener('change', scheduleRender);
  controls.addEventListener('start', scheduleRender);
  renderer.domElement.addEventListener('webglcontextlost', onWebGLContextLost);
  renderer.domElement.addEventListener('webglcontextrestored', onWebGLContextRestored);
  renderer.domElement.addEventListener('wheel', onWheel, { passive: false, capture: true });
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  window.addEventListener('blur', onPointerUp);
  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);

  const resizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      controls.maxDistance = baseMaxDistance * computePortraitCameraScale(w, h);
      renderer.setSize(w, h);
      syncViewportMetrics();
      scheduleRender();
    })
    : null;
  resizeObserver?.observe(container);
  scheduleRender();

  const collectPngLabelSeeds = (
    octx: CanvasRenderingContext2D,
    outW: number,
    outH: number,
    s: number,
  ): PngLabelSeed[] => {
    const titlePx = Math.round(13 * s);
    const subPx = Math.round(11.5 * s);
    const ctxPx = Math.round(11 * s);
    const seeds: PngLabelSeed[] = [];
    for (const a of built.anchors) {
      if (a.context && !currentView.showContext) continue;
      projVec.set(a.x, a.y, a.z).project(camera);
      if (projVec.z > 1) continue;
      const ax = (projVec.x * 0.5 + 0.5) * outW;
      const ay = (-projVec.y * 0.5 + 0.5) * outH;
      if (ax < -40 * s || ax > outW + 40 * s || ay < -40 * s || ay > outH + 40 * s) continue;
      if (a.context) {
        octx.font = `700 ${ctxPx}px Pretendard, sans-serif`;
        const w = Math.max(54 * s, octx.measureText(a.text).width + 14 * s);
        seeds.push({ text: a.text, sub: '', done: false, context: true, ax, ay, z: projVec.z, bw: w, bh: 22 * s });
      } else {
        octx.font = `800 ${titlePx}px Pretendard, sans-serif`;
        const tw = octx.measureText(a.text).width;
        octx.font = `700 ${subPx}px Pretendard, sans-serif`;
        const sw = octx.measureText(a.sub).width;
        const w = Math.max(80 * s, Math.max(tw, sw) + 18 * s);
        seeds.push({ text: a.text, sub: a.sub, done: a.done, context: false, ax, ay, z: projVec.z, bw: w, bh: 38 * s });
      }
    }
    return seeds;
  };

  const drawPngDongLabels = (
    octx: CanvasRenderingContext2D,
    outW: number,
    outH: number,
    s: number,
    dark: boolean,
  ): void => {
    if (!currentView.showLabels) return;
    const titlePx = Math.round(13 * s);
    const subPx = Math.round(11.5 * s);
    const ctxPx = Math.round(11 * s);
    const boxes = resolvePngLabelBoxes(collectPngLabelSeeds(octx, outW, outH, s), outW, outH, s, 16 * s);

    octx.save();
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    for (const p of boxes) {
      const x = p.bx - p.bw * 0.5;
      const y = p.by - p.bh;
      octx.strokeStyle = p.context
        ? (dark ? 'rgba(148,163,184,0.35)' : 'rgba(100,116,139,0.35)')
        : (dark ? 'rgba(234,88,12,0.72)' : 'rgba(24,24,27,0.45)');
      octx.lineWidth = 1.4 * s;
      octx.beginPath();
      octx.moveTo(p.ax, p.ay);
      octx.lineTo(p.bx, p.by);
      octx.stroke();

      if (!p.context) {
        octx.fillStyle = p.done ? '#22C55E' : '#EA580C';
        octx.beginPath();
        octx.arc(p.ax, p.ay, 3 * s, 0, Math.PI * 2);
        octx.fill();
      }
      octx.fillStyle = p.context
        ? (dark ? 'rgba(20,25,34,0.78)' : 'rgba(255,255,255,0.82)')
        : (dark ? 'rgba(18,23,32,0.92)' : 'rgba(255,255,255,0.95)');
      octx.strokeStyle = p.context
        ? (dark ? '#334155' : '#D4D1C7')
        : (p.done ? '#22C55E' : (dark ? '#EA580C' : '#18181B'));
      octx.lineWidth = (p.context ? 1.1 : 1.6) * s;
      octx.beginPath();
      octx.roundRect(x, y, p.bw, p.bh, (p.context ? 5 : 7) * s);
      octx.fill();
      octx.stroke();

      if (p.context) {
        octx.fillStyle = dark ? '#94A3B8' : '#71717A';
        octx.font = `700 ${ctxPx}px Pretendard, sans-serif`;
        octx.fillText(p.text, p.bx, y + p.bh * 0.5 + 0.5 * s);
      } else {
        octx.fillStyle = dark ? '#F4F4F5' : '#18181B';
        octx.font = `800 ${titlePx}px Pretendard, sans-serif`;
        octx.fillText(p.text, p.bx, y + 13 * s);
        octx.fillStyle = p.done ? (dark ? '#4ADE80' : '#15803D') : '#EA580C';
        octx.font = `700 ${subPx}px Pretendard, sans-serif`;
        octx.fillText(p.sub, p.bx, y + 27.5 * s);
      }
    }
    octx.restore();
  };

  const drawPngTitleCard = (
    octx: CanvasRenderingContext2D,
    options: Progress3DExportOptions,
    outW: number,
    s: number,
  ): void => {
    const dark = options.dark;
    const padX = 16 * s;
    const titlePx = Math.round(18 * s);
    const subPx = Math.round(13 * s);
    const badgePx = Math.round(11 * s);
    const badgeText = options.badge || '';

    octx.save();
    let badgeW = 0;
    if (badgeText) {
      octx.font = `700 ${badgePx}px Pretendard, sans-serif`;
      badgeW = Math.ceil(octx.measureText(badgeText).width + 14 * s);
    }
    octx.font = `800 ${titlePx}px Pretendard, sans-serif`;
    const titleW = octx.measureText(options.title).width;
    octx.font = `600 ${subPx}px Pretendard, sans-serif`;
    const subW = octx.measureText(options.subtitle).width;

    const maxBoxW = Math.max(240 * s, outW - 48 * s);
    const neededW = Math.max(titleW + (badgeW ? badgeW + 9 * s : 0), subW) + padX * 2;
    const boxW = Math.min(maxBoxW, Math.max(280 * s, neededW));
    const boxH = 66 * s;
    const bx = 24 * s;
    const by = 22 * s;

    octx.fillStyle = dark ? 'rgba(18,23,32,0.93)' : 'rgba(255,255,255,0.94)';
    octx.strokeStyle = dark ? '#334155' : '#DEDBD2';
    octx.lineWidth = 1.6 * s;
    octx.beginPath();
    octx.roundRect(bx, by, boxW, boxH, 10 * s);
    octx.fill();
    octx.stroke();

    let titleX = bx + padX;
    if (badgeText && badgeW > 0) {
      const badgeH = 20 * s;
      const badgeY = by + 13 * s;
      octx.fillStyle = options.badgeIsCad ? '#EA580C' : (dark ? '#2B3445' : '#E7E5DF');
      octx.beginPath();
      octx.roundRect(titleX, badgeY, badgeW, badgeH, 4 * s);
      octx.fill();
      octx.fillStyle = options.badgeIsCad ? '#FFFFFF' : (dark ? '#D4D4D8' : '#3F3F46');
      octx.font = `700 ${badgePx}px Pretendard, sans-serif`;
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';
      octx.fillText(badgeText, titleX + badgeW * 0.5, badgeY + badgeH * 0.5 + 0.5 * s);
      titleX += badgeW + 9 * s;
    }

    octx.textAlign = 'left';
    octx.textBaseline = 'alphabetic';
    octx.fillStyle = dark ? '#F4F4F5' : '#18181B';
    octx.font = `800 ${titlePx}px Pretendard, sans-serif`;
    const maxTitleW = Math.max(80 * s, bx + boxW - padX - titleX);
    octx.fillText(options.title, titleX, by + 29 * s, maxTitleW);

    octx.fillStyle = dark ? '#A1A1AA' : '#52525B';
    octx.font = `600 ${subPx}px Pretendard, sans-serif`;
    octx.fillText(options.subtitle, bx + padX, by + 51 * s, boxW - padX * 2);
    octx.restore();
  };

  const packPngLegendRows = (
    octx: CanvasRenderingContext2D,
    items: readonly PngLegendItem[],
    sw: number,
    itemGap: number,
    maxInnerW: number,
    s: number,
  ): { item: PngLegendItem; w: number }[][] => {
    const rows: { item: PngLegendItem; w: number }[][] = [[]];
    let curW = 0;
    for (const item of items) {
      const w = sw + 6 * s + octx.measureText(item.label).width;
      const row = rows[rows.length - 1];
      if (row.length > 0 && curW + itemGap + w > maxInnerW) {
        rows.push([{ item, w }]);
        curW = w;
      } else {
        curW += (row.length > 0 ? itemGap : 0) + w;
        row.push({ item, w });
      }
    }
    return rows;
  };

  const drawPngLegendBar = (
    octx: CanvasRenderingContext2D,
    items: readonly PngLegendItem[],
    dark: boolean,
    outW: number,
    outH: number,
    s: number,
  ): void => {
    if (!items.length) return;
    const fontPx = Math.round(12.5 * s);
    const sw = 12 * s;
    const itemGap = 15 * s;
    const padX = 15 * s;
    const rowH = 26 * s;

    octx.save();
    octx.font = `700 ${fontPx}px Pretendard, sans-serif`;
    const rows = packPngLegendRows(octx, items, sw, itemGap, Math.max(180 * s, outW - 48 * s - padX * 2), s);
    const maxRowW = Math.max(...rows.map(r => r.reduce((acc, it, idx) => acc + it.w + (idx > 0 ? itemGap : 0), 0)));
    const boxW = Math.min(outW - 48 * s, maxRowW + padX * 2);
    const boxH = rows.length * rowH + 10 * s;
    const bx = 24 * s;
    const by = outH - boxH - 22 * s;

    octx.fillStyle = dark ? 'rgba(18,23,32,0.92)' : 'rgba(255,255,255,0.94)';
    octx.strokeStyle = dark ? '#334155' : '#DEDBD2';
    octx.lineWidth = 1.5 * s;
    octx.beginPath();
    octx.roundRect(bx, by, boxW, boxH, 8 * s);
    octx.fill();
    octx.stroke();

    octx.textAlign = 'left';
    octx.textBaseline = 'middle';
    rows.forEach((row, rIdx) => {
      let cx = bx + padX;
      const cy = by + 5 * s + rowH * (rIdx + 0.5);
      for (const entry of row) {
        octx.fillStyle = entry.item.glass ? (dark ? 'rgba(148,163,184,0.22)' : 'rgba(100,116,139,0.16)') : entry.item.color;
        octx.strokeStyle = entry.item.glass ? (dark ? '#94A3B8' : '#71717A') : (dark ? 'rgba(255,255,255,0.24)' : 'rgba(24,24,27,0.2)');
        octx.lineWidth = 1.2 * s;
        octx.beginPath();
        octx.roundRect(cx, cy - sw * 0.5, sw, sw, 2.5 * s);
        octx.fill();
        octx.stroke();
        octx.fillStyle = dark ? '#E4E4E7' : '#27272A';
        octx.fillText(entry.item.label, cx + sw + 6 * s, cy + 0.5 * s);
        cx += entry.w + itemGap;
      }
    });
    octx.restore();
  };

  const exportPng = (options: Progress3DExportOptions): string | null => {
    if (disposed || contextLost) return null;
    if (pendingShadowUpdate) {
      renderer.shadowMap.needsUpdate = true;
      lastShadowUpdateAt = performance.now();
      pendingShadowUpdate = false;
    }
    renderer.render(scene, camera);
    const src = renderer.domElement;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const octx = out.getContext('2d');
    if (!octx) return src.toDataURL('image/png');
    octx.drawImage(src, 0, 0);
    const s = Math.max(0.75, out.width / 1400);
    drawPngDongLabels(octx, out.width, out.height, s, options.dark);
    drawPngTitleCard(octx, options, out.width, s);
    const legendItems = buildPngLegendItems(currentView.theme, options.usedMonths ?? []);
    drawPngLegendBar(octx, legendItems, options.dark, out.width, out.height, s);
    return out.toDataURL('image/png');
  };

  const dispose = (): void => {
    disposed = true;
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (hoverRafId !== 0) {
      cancelAnimationFrame(hoverRafId);
      hoverRafId = 0;
    }
    domTooltip?.hide();
    callbacks.tooltipElement?.replaceChildren();
    resizeObserver?.disconnect();
    controls.removeEventListener('change', scheduleRender);
    controls.removeEventListener('start', scheduleRender);
    renderer.domElement.removeEventListener('webglcontextlost', onWebGLContextLost);
    renderer.domElement.removeEventListener('webglcontextrestored', onWebGLContextRestored);
    renderer.domElement.removeEventListener('wheel', onWheel, { capture: true });
    renderer.domElement.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    window.removeEventListener('blur', onPointerUp);
    renderer.domElement.removeEventListener('pointermove', onPointerMove);
    renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
    controls.dispose();
    restorePointerCapture();
    callbacks.labelsContainer?.replaceChildren();
    for (const inst of disposables.instancedMeshes) inst.dispose();
    for (const g of disposables.geometries) g.dispose();
    for (const m of disposables.materials) m.dispose();
    env.grid.dispose();
    sunLight.dispose();
    hemiLight.dispose();
    rimLight.dispose();
    renderer.dispose();
    if (renderer.domElement.parentElement === container) {
      container.removeChild(renderer.domElement);
    }
  };

  return { update, setCameraPreset, alignNorth, exportPng, dispose };
}
