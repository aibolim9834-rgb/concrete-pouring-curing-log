import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ProgressStage } from './pouring-progress';
import {
  diffPourDays,
  parseYmdDays,
  Point2D,
  Progress3DMode,
  Progress3DSun,
  Progress3DTheme,
  Resolved3DBuilding,
  Resolved3DScene,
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

export interface Progress3DController {
  update: (next: Progress3DViewState) => { usedMonths: [string, string][] };
  setCameraPreset: (preset: CameraPreset) => void;
  exportPng: (title: string, subtitle: string, dark: boolean) => string;
  dispose: () => void;
}

interface FloorMeshEntry {
  item: Resolved3DBuilding;
  stage: ProgressStage;
  mesh: THREE.Mesh;
  slab: THREE.Mesh | null;
  edge: THREE.LineSegments;
  solidMat: THREE.MeshStandardMaterial;
  isBasement: boolean;
  poured: boolean;
  rec: SimFloorRecord | null;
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

function createEnvironment(
  scene: THREE.Scene,
  data: Resolved3DScene,
  disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] },
): {
  boardMat: THREE.MeshStandardMaterial;
  roadMat: THREE.MeshStandardMaterial;
  siteMat: THREE.MeshStandardMaterial;
  parkMat: THREE.MeshStandardMaterial;
  amenityMat: THREE.MeshStandardMaterial;
  basementSlab: THREE.Mesh | null;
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
  for (const r of data.roads) {
    const rm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(r.width, 0.14, r.depth)), roadMat);
    rm.position.set(r.cx, -0.22, r.cz);
    rm.receiveShadow = true;
    group.add(rm);
  }

  const siteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x202736, roughness: 0.88, transparent: true, opacity: 1 }));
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

  let basementSlab: THREE.Mesh | null = null;
  if (data.basementBoundary.length >= 3) {
    const bGeo = trackGeo(new THREE.ExtrudeGeometry(makeShape(data.basementBoundary), { depth: 6.4, bevelEnabled: false }));
    const bMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x94A3B8, roughness: 0.7, transparent: true, opacity: 0.22, side: THREE.DoubleSide }));
    basementSlab = new THREE.Mesh(bGeo, bMat);
    basementSlab.rotation.x = -Math.PI / 2;
    basementSlab.position.y = -6.8;
    basementSlab.visible = false;
    group.add(basementSlab);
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
  for (const am of data.amenities) {
    const h = am.height ?? (am.area > 600 ? 5.6 : 4.0);
    const aGeo = trackGeo(new THREE.ExtrudeGeometry(makeShape(am.polygon), { depth: h, bevelEnabled: false }));
    const aMesh = new THREE.Mesh(aGeo, amenityMat);
    aMesh.rotation.x = -Math.PI / 2;
    aMesh.castShadow = true;
    aMesh.receiveShadow = true;
    group.add(aMesh);
    const edges = new THREE.LineSegments(trackGeo(new THREE.EdgesGeometry(aGeo, 25)), amenityEdgeMat);
    edges.rotation.x = -Math.PI / 2;
    group.add(edges);
  }

  return { boardMat, roadMat, siteMat, parkMat, amenityMat, basementSlab };
}

function createBuildingMeshes(
  scene: THREE.Scene,
  data: Resolved3DScene,
  shared: {
    glassMat: THREE.MeshPhysicalMaterial;
    wireEdgeMat: THREE.LineBasicMaterial;
    slabBandMat: THREE.MeshStandardMaterial;
    contextMat: THREE.MeshStandardMaterial;
    contextEdgeMat: THREE.LineBasicMaterial;
  },
  disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] },
): {
  contextGroup: THREE.Group;
  interactMeshes: THREE.Mesh[];
  anchors: BuildingAnchor[];
  maxHeight: number;
} {
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => { disposables.geometries.push(g); return g; };
  const trackMat = <T extends THREE.Material>(m: T): T => { disposables.materials.push(m); return m; };

  const contextGroup = new THREE.Group();
  const activeGroup = new THREE.Group();
  scene.add(contextGroup, activeGroup);

  const anchors: BuildingAnchor[] = [];
  const interactMeshes: THREE.Mesh[] = [];
  let maxHeight = 24;

  for (const cb of data.contextBuildings) {
    const totalH = FIRST_FLOOR_H + ((cb.contextFloors ?? 25) - 1) * STD_FLOOR_H;
    const geo = trackGeo(new THREE.ExtrudeGeometry(makeShape(cb.polygon), { depth: totalH, bevelEnabled: false }));
    const mesh = new THREE.Mesh(geo, shared.contextMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    contextGroup.add(mesh);
    const edge = new THREE.LineSegments(trackGeo(new THREE.EdgesGeometry(geo, 22)), shared.contextEdgeMat);
    edge.rotation.x = -Math.PI / 2;
    contextGroup.add(edge);
    anchors.push({ id: `ctx-${cb.dong}`, text: cb.dong, sub: '', done: false, context: true, x: cb.cx, y: totalH + 3.5, z: -cb.cy, floors: [] });
  }

  for (const item of data.buildings) {
    const sorted = [...item.building.stages].sort((a, c) => a.order - c.order);
    const below = sorted.filter(s => s.order < 0);
    const above = sorted.filter(s => s.order >= 0);

    const mainShape = makeShape(item.polygon);
    const phShape = item.penthousePolygon
      ? makeShape(item.penthousePolygon)
      : makeShape(item.polygon, 0.56, [item.cx, item.cy]);

    const floorH = item.isHorizontalZone ? HORIZ_FLOOR_H : STD_FLOOR_H;
    const firstH = item.isHorizontalZone ? HORIZ_FLOOR_H : FIRST_FLOOR_H;
    const geoStd = trackGeo(new THREE.ExtrudeGeometry(mainShape, { depth: floorH - SLAB_BAND_H, bevelEnabled: false }));
    const geoFirst = trackGeo(new THREE.ExtrudeGeometry(mainShape, { depth: firstH - SLAB_BAND_H, bevelEnabled: false }));
    const geoBase = trackGeo(new THREE.ExtrudeGeometry(mainShape, { depth: BASEMENT_H - 0.16, bevelEnabled: false }));
    const geoSlab = trackGeo(new THREE.ExtrudeGeometry(mainShape, { depth: SLAB_BAND_H, bevelEnabled: false }));
    const geoPh = trackGeo(new THREE.ExtrudeGeometry(phShape, { depth: floorH - SLAB_BAND_H, bevelEnabled: false }));
    const geoPhSlab = trackGeo(new THREE.ExtrudeGeometry(phShape, { depth: SLAB_BAND_H, bevelEnabled: false }));

    const edgeStd = trackGeo(new THREE.EdgesGeometry(geoStd, 24));
    const edgeFirst = trackGeo(new THREE.EdgesGeometry(geoFirst, 24));
    const edgeBase = trackGeo(new THREE.EdgesGeometry(geoBase, 24));
    const edgePh = trackGeo(new THREE.EdgesGeometry(geoPh, 24));

    const bFloors: FloorMeshEntry[] = [];
    let yBelow = 0;
    for (let i = below.length - 1; i >= 0; i--) {
      const stage = below[i];
      yBelow -= BASEMENT_H;
      const solidMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.82, metalness: 0.03 }));
      const mesh = new THREE.Mesh(geoBase, solidMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = yBelow;
      mesh.receiveShadow = true;
      const edge = new THREE.LineSegments(edgeBase, shared.wireEdgeMat);
      edge.rotation.x = -Math.PI / 2;
      edge.position.y = yBelow;
      activeGroup.add(mesh, edge);
      const entry: FloorMeshEntry = { item, stage, mesh, slab: null, edge, solidMat, isBasement: true, poured: false, rec: null };
      mesh.userData = { entry };
      interactMeshes.push(mesh);
      bFloors.push(entry);
    }

    let yCur = 0;
    for (let i = 0; i < above.length; i++) {
      const stage = above[i];
      const isPh = stage.order >= 1000 || /^PH|옥탑/i.test(stage.name);
      const isFirst = i === 0 && !isPh;
      const h = isFirst ? firstH : floorH;
      const solidMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xD6D9E0, roughness: 0.78, metalness: 0.04 }));
      const mesh = new THREE.Mesh(isPh ? geoPh : isFirst ? geoFirst : geoStd, solidMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = yCur;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const slab = new THREE.Mesh(isPh ? geoPhSlab : geoSlab, shared.slabBandMat);
      slab.rotation.x = -Math.PI / 2;
      slab.position.y = yCur + h - SLAB_BAND_H;
      slab.castShadow = true;
      slab.receiveShadow = true;
      const edge = new THREE.LineSegments(isPh ? edgePh : isFirst ? edgeFirst : edgeStd, shared.wireEdgeMat);
      edge.rotation.x = -Math.PI / 2;
      edge.position.y = yCur;
      activeGroup.add(mesh, slab, edge);
      const entry: FloorMeshEntry = { item, stage, mesh, slab, edge, solidMat, isBasement: false, poured: false, rec: null };
      mesh.userData = { entry };
      interactMeshes.push(mesh);
      bFloors.push(entry);
      yCur += h;
    }

    if (yCur > maxHeight) maxHeight = yCur;
    anchors.push({
      id: item.building.id,
      text: item.label,
      sub: '미착수',
      done: false,
      context: false,
      x: item.cx,
      y: Math.max(8, yCur) + 4,
      z: -item.cy,
      floors: bFloors,
    });
  }

  return { contextGroup, interactMeshes, anchors, maxHeight };
}

/** 컨테이너에 Three.js 건축 모형 씬을 마운트하고 제어 인터페이스를 반환한다. */
export function mountProgress3DScene(
  container: HTMLElement,
  data: Resolved3DScene,
  callbacks: {
    onHover: (info: Progress3DHoverInfo | null) => void;
    onLabels: (labels: Progress3DLabelItem[]) => void;
  },
): Progress3DController {
  const isCompact = container.clientWidth <= 760;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isCompact ? 1.5 : 2));
  renderer.setSize(Math.max(1, container.clientWidth), Math.max(1, container.clientHeight));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x11151D);
  scene.fog = new THREE.FogExp2(0x11151D, 0.00115);

  const camera = new THREE.PerspectiveCamera(36, Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight), 1, 2400);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.maxPolarAngle = Math.PI / 2 - 0.04;
  controls.minDistance = 42;
  controls.maxDistance = Math.max(520, data.span * 2.8);

  const hemiLight = new THREE.HemisphereLight(0xFFFDF8, 0x334155, 0.72);
  const sunLight = new THREE.DirectionalLight(0xFFF9EE, 1.0);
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
  scene.add(hemiLight, sunLight, rimLight);

  const disposables: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] } = { geometries: [], materials: [] };
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xCBD5E1, roughness: 0.25, metalness: 0.05, transparent: true, opacity: 0.13, depthWrite: false });
  const wireEdgeMat = new THREE.LineBasicMaterial({ color: 0x64748B, transparent: true, opacity: 0.34 });
  const slabBandMat = new THREE.MeshStandardMaterial({ color: 0x94A3B8, roughness: 0.72, metalness: 0.05 });
  const activeCapMat = new THREE.MeshStandardMaterial({ color: 0xEA580C, roughness: 0.45, metalness: 0.08, emissive: 0xEA580C, emissiveIntensity: 0.18 });
  const contextMat = new THREE.MeshStandardMaterial({ color: 0x2B3447, roughness: 0.85, transparent: true, opacity: 0.56 });
  const contextEdgeMat = new THREE.LineBasicMaterial({ color: 0x64748B, transparent: true, opacity: 0.45 });
  disposables.materials.push(glassMat, wireEdgeMat, slabBandMat, activeCapMat, contextMat, contextEdgeMat);

  const env = createEnvironment(scene, data, disposables);
  const built = createBuildingMeshes(scene, data, { glassMat, wireEdgeMat, slabBandMat, contextMat, contextEdgeMat }, disposables);

  // Focus center of active buildings (so 1공구 sits naturally in view)
  const focusX = data.buildings.length
    ? data.buildings.reduce((s, b) => s + b.cx, 0) / data.buildings.length
    : data.centerX;
  const focusZ = data.buildings.length
    ? data.buildings.reduce((s, b) => s - b.cy, 0) / data.buildings.length
    : data.centerZ;
  const midY = Math.min(34, Math.max(14, built.maxHeight * 0.32));
  const dist = Math.max(155, data.span * 1.12);

  camera.position.set(focusX - dist * 0.65, Math.max(95, dist * 0.54), focusZ + dist * 0.68);
  controls.target.set((focusX + data.centerX) / 2, midY, (focusZ + data.centerZ) / 2);
  controls.update();

  let currentView: Progress3DViewState = {
    basis: '2026-12-14', mode: 'actual', theme: 'dark', sun: 'noon',
    xray: false, showContext: true, showWire: true, showLabels: true,
  };
  let hoveredEntry: FloorMeshEntry | null = null;
  let camAnim: { t0: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; t0v: THREE.Vector3; t1v: THREE.Vector3 } | null = null;
  let pointerDown = false;
  let rafId = 0;

  const setCameraPreset = (preset: CameraPreset): void => {
    const cx = data.centerX;
    const cz = data.centerZ;
    const targetMap: Record<CameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
      hero: { pos: [focusX - dist * 0.65, Math.max(95, dist * 0.54), focusZ + dist * 0.68], target: [(focusX + cx) / 2, midY, (focusZ + cz) / 2] },
      se: { pos: [cx + dist * 0.72, Math.max(105, dist * 0.58), cz + dist * 0.72], target: [cx, midY, cz] },
      focus: { pos: [focusX - dist * 0.48, Math.max(64, dist * 0.28), focusZ + dist * 0.36], target: [focusX, midY * 0.85, focusZ] },
      top: { pos: [cx, Math.max(240, dist * 1.38), cz + 35], target: [cx, 0, cz] },
    };
    const next = targetMap[preset];
    camAnim = {
      t0: performance.now(),
      dur: 620,
      p0: camera.position.clone(),
      p1: new THREE.Vector3(...next.pos),
      t0v: controls.target.clone(),
      t1v: new THREE.Vector3(...next.target),
    };
  };

  const applyThemeAndSun = (view: Progress3DViewState): void => {
    const dark = view.theme === 'dark';
    const bg = dark ? 0x11151D : 0xF0EEE7;
    (scene.background as THREE.Color).setHex(bg);
    (scene.fog as THREE.FogExp2).color.setHex(bg);
    env.boardMat.color.setHex(dark ? 0x161B26 : 0xE7E4DC);
    env.roadMat.color.setHex(dark ? 0x1F2636 : 0xD6D3CA);
    env.siteMat.color.setHex(dark ? 0x202736 : 0xF5F3EC);
    env.parkMat.color.setHex(dark ? 0x1E352B : 0xDCE5D5);
    env.amenityMat.color.setHex(dark ? 0x2C3547 : 0xEAE7DF);
    contextMat.color.setHex(dark ? 0x2B3447 : 0xECEAE4);
    slabBandMat.color.setHex(dark ? 0x94A3B8 : 0xD2CEC4);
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

    env.siteMat.opacity = view.xray ? 0.28 : 1;
    env.siteMat.depthWrite = !view.xray;
    env.parkMat.opacity = view.xray ? 0.2 : 0.85;
    if (env.basementSlab) env.basementSlab.visible = view.xray;
    built.contextGroup.visible = view.showContext;
  };

  const update = (next: Progress3DViewState): { usedMonths: [string, string][] } => {
    currentView = next;
    applyThemeAndSun(next);
    const basisDays = parseYmdDays(next.basis) ?? 0;
    const dark = next.theme === 'dark';
    const usedMonths = new Map<string, string>();

    for (const anchor of built.anchors) {
      if (anchor.context) continue;
      let bDone = 0;
      let bTop: ProgressStage | null = null;
      for (const entry of anchor.floors) {
        const map = next.mode === 'sim' ? entry.item.simRecords : entry.item.building.records;
        const raw = map[entry.stage.id];
        const poured = Boolean(raw?.date && raw.date <= next.basis);
        if (poured) {
          bDone++;
          if (!bTop || entry.stage.order > bTop.order) bTop = entry.stage;
        }
      }
      for (const entry of anchor.floors) {
        const map = next.mode === 'sim' ? entry.item.simRecords : entry.item.building.records;
        const raw = map[entry.stage.id];
        const rec: SimFloorRecord = raw
          ? {
            date: raw.date || '',
            plannedDate: raw.plannedDate || '',
            color: 'colorCleared' in raw && raw.colorCleared ? '' : (raw.color || ''),
            simulated: 'simulated' in raw ? Boolean(raw.simulated) : false,
          }
          : { date: '', plannedDate: '', color: '', simulated: false };
        const poured = Boolean(rec.date && rec.date <= next.basis);
        const isTopPoured = poured && Boolean(bTop && entry.stage.id === bTop.id);
        const pouredDays = poured ? parseYmdDays(rec.date) : null;
        const isRecent = poured && pouredDays !== null && basisDays - pouredDays >= 0 && basisDays - pouredDays <= 21;
        entry.poured = poured;
        entry.rec = rec;

        const showBasement = entry.isBasement ? next.xray : true;
        if (poured && showBasement) {
          entry.mesh.visible = true;
          entry.mesh.material = entry.solidMat;
          entry.mesh.castShadow = !entry.isBasement;
          entry.edge.visible = false;
          if (next.theme === 'month') {
            const hex = rec.color || '#B6E6FF';
            entry.solidMat.color.copy(ceramicTint(hex, dark));
            const ym = rec.date.slice(0, 7);
            if (!usedMonths.has(ym)) usedMonths.set(ym, hex);
          } else if (dark) {
            entry.solidMat.color.setHex(isRecent ? 0xEA580C : entry.isBasement ? 0x475569 : 0xD6D9E0);
          } else {
            entry.solidMat.color.setHex(isRecent ? 0xEA580C : entry.isBasement ? 0xCBD5E1 : 0xEFECE4);
          }
          const isHov = hoveredEntry === entry;
          entry.solidMat.emissive.setHex(isHov ? 0xEA580C : 0x000000);
          entry.solidMat.emissiveIntensity = isHov ? 0.35 : 0;
          if (entry.slab) {
            entry.slab.visible = true;
            entry.slab.material = isTopPoured ? activeCapMat : slabBandMat;
          }
        } else if (!poured && showBasement && next.showWire) {
          entry.mesh.visible = true;
          entry.mesh.material = glassMat;
          entry.mesh.castShadow = false;
          entry.edge.visible = true;
          if (entry.slab) entry.slab.visible = false;
        } else {
          entry.mesh.visible = false;
          entry.edge.visible = false;
          if (entry.slab) entry.slab.visible = false;
        }
      }
      const pct = anchor.floors.length ? Math.round((bDone / anchor.floors.length) * 100) : 0;
      anchor.done = pct >= 100;
      anchor.sub = bTop ? `${bTop.name} · ${pct}%` : '미착수';
    }

    return { usedMonths: Array.from(usedMonths.entries()).sort((a, b) => a[0].localeCompare(b[0])).slice(-6) };
  };

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(-9, -9);

  const onPointerDown = (): void => { pointerDown = true; callbacks.onHover(null); };
  const onPointerUp = (): void => { pointerDown = false; };
  const onPointerMove = (e: PointerEvent): void => {
    if (pointerDown || e.pointerType === 'touch') return;
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(built.interactMeshes, false).filter(h => h.object.visible);
    const nextEntry = hits.length ? ((hits[0].object.userData as { entry?: FloorMeshEntry }).entry ?? null) : null;

    if (nextEntry !== hoveredEntry) {
      if (hoveredEntry?.poured) {
        hoveredEntry.solidMat.emissive.setHex(0x000000);
        hoveredEntry.solidMat.emissiveIntensity = 0;
      }
      hoveredEntry = nextEntry;
      if (hoveredEntry?.poured) {
        hoveredEntry.solidMat.emissive.setHex(0xEA580C);
        hoveredEntry.solidMat.emissiveIntensity = 0.35;
      }
    }
    if (nextEntry) {
      const rec = nextEntry.rec;
      renderer.domElement.style.cursor = 'pointer';
      callbacks.onHover({
        x: e.clientX,
        y: e.clientY,
        buildingLabel: nextEntry.item.label,
        stageName: nextEntry.stage.name,
        poured: nextEntry.poured,
        date: rec?.date || '',
        plannedDate: rec?.plannedDate || '',
        diffDays: nextEntry.poured && rec?.plannedDate ? diffPourDays(rec.date, rec.plannedDate) : null,
        simulated: Boolean(rec?.simulated),
        color: rec?.color || '#EA580C',
      });
    } else {
      renderer.domElement.style.cursor = 'grab';
      callbacks.onHover(null);
    }
  };
  const onPointerLeave = (): void => {
    if (hoveredEntry?.poured) {
      hoveredEntry.solidMat.emissive.setHex(0x000000);
      hoveredEntry.solidMat.emissiveIntensity = 0;
    }
    hoveredEntry = null;
    callbacks.onHover(null);
  };

  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);

  const resizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    })
    : null;
  resizeObserver?.observe(container);

  const projVec = new THREE.Vector3();
  let lastLabelFrame = 0;
  const animate = (now: number): void => {
    rafId = requestAnimationFrame(animate);
    if (camAnim) {
      const t = Math.min(1, (now - camAnim.t0) / camAnim.dur);
      const ease = 1 - Math.pow(1 - t, 3);
      camera.position.lerpVectors(camAnim.p0, camAnim.p1, ease);
      controls.target.lerpVectors(camAnim.t0v, camAnim.t1v, ease);
      if (t >= 1) camAnim = null;
    }
    controls.update();
    renderer.render(scene, camera);
    if (now - lastLabelFrame >= 32) {
      lastLabelFrame = now;
      const w = container.clientWidth;
      const h = container.clientHeight;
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
    }
  };
  rafId = requestAnimationFrame(animate);

  const exportPng = (title: string, subtitle: string, dark: boolean): string => {
    renderer.render(scene, camera);
    const src = renderer.domElement;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const octx = out.getContext('2d');
    if (!octx) return src.toDataURL('image/png');
    octx.drawImage(src, 0, 0);
    const s = Math.max(1, out.width / 1400);
    octx.fillStyle = dark ? 'rgba(20,25,34,0.92)' : 'rgba(255,255,255,0.92)';
    octx.strokeStyle = dark ? '#3B465C' : '#E6E4DD';
    octx.lineWidth = 2 * s;
    octx.beginPath();
    octx.roundRect(24 * s, 22 * s, 480 * s, 64 * s, 10 * s);
    octx.fill();
    octx.stroke();
    octx.fillStyle = dark ? '#F4F4F5' : '#18181B';
    octx.font = `800 ${Math.round(18 * s)}px Pretendard, sans-serif`;
    octx.fillText(title, 40 * s, 48 * s);
    octx.fillStyle = dark ? '#A1A1AA' : '#6B6E75';
    octx.font = `600 ${Math.round(13 * s)}px Pretendard, sans-serif`;
    octx.fillText(subtitle, 40 * s, 70 * s);
    return out.toDataURL('image/png');
  };

  const dispose = (): void => {
    cancelAnimationFrame(rafId);
    resizeObserver?.disconnect();
    renderer.domElement.removeEventListener('pointerdown', onPointerDown);
    renderer.domElement.removeEventListener('pointerup', onPointerUp);
    renderer.domElement.removeEventListener('pointermove', onPointerMove);
    renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
    controls.dispose();
    for (const g of disposables.geometries) g.dispose();
    for (const m of disposables.materials) m.dispose();
    renderer.dispose();
    if (renderer.domElement.parentElement === container) {
      container.removeChild(renderer.domElement);
    }
  };

  return { update, setCameraPreset, exportPng, dispose };
}
