import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ProgressStage } from './pouring-progress';
import {
  accumulateWheelZoomRemaining,
  CameraPose3D,
  clampOrbitTarget,
  compute3DCompassDegrees,
  compute3DExportPixelRatio,
  compute3DFogRange,
  computeOptimalFrontCameraPose,
  computeOrbitDampingFactor,
  computePlanOrthoFrustum,
  computePortraitCameraScale,
  computeWheelZoomStep,
  computeXrayExitPose,
  guardCanvasPointerCapture,
  interpolateOrbitArc,
  parseYmdDays,
  Progress3DMode,
  Progress3DSun,
  Progress3DTheme,
  resolve3DFloorHighlight,
  Resolved3DScene,
  todayYmd,
} from './progress-3d';
import {
  export3DCanvasPng,
  Progress3DExportOptions,
} from './progress-3d-export';
import {
  BASEMENT_H,
  COLOR_BASEMENT_DARK,
  COLOR_BASEMENT_LIGHT,
  COLOR_POURED_DARK,
  COLOR_POURED_LIGHT,
  COLOR_RECENT,
  createBuildingMeshes,
  createEnvironment,
  createMonthColorCache,
  FloorBatch,
  FloorMeshEntry,
  SceneDisposables,
  setFloorEntryHover,
  syncFloorBatch,
} from './progress-3d-mesh';
import {
  createDomPins,
  createDomTooltip,
  syncCompassDial,
  syncDomPins,
} from './progress-3d-overlay';

export type { Progress3DExportOptions } from './progress-3d-export';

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

export interface Progress3DController {
  update: (next: Progress3DViewState) => { usedMonths: [string, string][] };
  setCameraPreset: (preset: CameraPreset) => void;
  alignNorth: () => void;
  getCameraPose: () => CameraPose3D;
  exportPng: (options: Progress3DExportOptions) => string | null;
  dispose: () => void;
}

export interface Progress3DSceneCallbacks {
  initialCameraPose?: CameraPose3D | null;
  onManualCamera?: () => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  labelsContainer?: HTMLElement | null;
  tooltipElement?: HTMLElement | null;
  compassElement?: HTMLElement | null;
}

function isValidCameraPose(pose: CameraPose3D | null | undefined): pose is CameraPose3D {
  if (!pose) return false;
  return pose.pos.length === 3
    && pose.target.length === 3
    && pose.pos.every(Number.isFinite)
    && pose.target.every(Number.isFinite);
}

const tmpDollyDir = new THREE.Vector3();
const tmpCamForward = new THREE.Vector3();

const WHEEL_ZOOM_STEP_PER_100PX = 0.175;
const WHEEL_ZOOM_DECAY_RATE = 9.5;
const WHEEL_ZOOM_EPSILON = 0.0003;
const WHEEL_ZOOM_MAX_REMAINING = 1.4;
const ORBIT_DAMPING_RATE = 2.7;
const ORBIT_ROTATE_SPEED = 1.1;
const DEFAULT_MAX_POLAR_ANGLE = Math.PI / 2 - 0.04;
const XRAY_MAX_POLAR_ANGLE = (115 * Math.PI) / 180;
const DEFAULT_MIN_CAM_Y = 4;

function computeTargetPixelRatio(width: number): number {
  return Math.min(window.devicePixelRatio || 1, width <= 760 ? 1.5 : 2);
}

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

/** 컨테이너에 Three.js 건축 모형 씬을 마운트하고 제어 인터페이스를 반환한다. */
export function mountProgress3DScene(
  container: HTMLElement,
  data: Resolved3DScene,
  callbacks: Progress3DSceneCallbacks,
): Progress3DController {
  const isCompact = container.clientWidth <= 760;
  // exportPng가 캡처 직전 같은 틱에서 renderer.render를 호출하므로 preserveDrawingBuffer 복사를 끈다.
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(computeTargetPixelRatio(container.clientWidth));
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
  const orthoCamera = new THREE.OrthographicCamera(-100, 100, 100, -100, 1, 4000);
  orthoCamera.up.set(0, 0, -1);
  // 비활성 포인터 ID로 OrbitControls.onPointerDown이 NotFoundError를 던지지 않도록 방어한다.
  const restorePointerCapture = guardCanvasPointerCapture(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.cursorStyle = 'grab';
  controls.enableDamping = true;
  controls.dampingFactor = computeOrbitDampingFactor(1 / 60, ORBIT_DAMPING_RATE);
  controls.rotateSpeed = ORBIT_ROTATE_SPEED;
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
  // InstancedMesh의 per-instance 색상과 곱해지므로 기본 색상을 흰색(0xFFFFFF)으로 두고, 수평 층선 z-fighting을 막기 위해 polygonOffset을 켠다.
  const pouredMat = new THREE.MeshStandardMaterial({
    color: 0xFFFFFF,
    roughness: 0.78,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0xCBD5E1, roughness: 0.32, metalness: 0.05, transparent: true, opacity: 0.13, depthWrite: false });
  const wireEdgeMat = new THREE.LineBasicMaterial({ color: 0x64748B, transparent: true, opacity: 0.34 });
  const pouredLineMat = new THREE.LineBasicMaterial({ color: 0x0F172A, transparent: true, opacity: 0.26 });
  const pouredMajorLineMat = new THREE.LineBasicMaterial({ color: 0x090D16, transparent: true, opacity: 0.68 });
  const basementLineMat = new THREE.LineBasicMaterial({ color: 0xCBD5E1, transparent: true, opacity: 0.42 });
  const contextMat = new THREE.MeshStandardMaterial({ color: 0x2B3447, roughness: 0.85, transparent: true, opacity: 0.56 });
  const contextEdgeMat = new THREE.LineBasicMaterial({ color: 0x64748B, transparent: true, opacity: 0.45 });
  disposables.materials.push(pouredMat, glassMat, wireEdgeMat, pouredLineMat, pouredMajorLineMat, basementLineMat, contextMat, contextEdgeMat);

  const maxBelowCount = data.buildings.reduce(
    (max, item) => Math.max(max, item.building.stages.filter(s => s.order < 0).length),
    0,
  );
  const maxBasementDepth = Math.max(6.4, maxBelowCount * BASEMENT_H + 0.6);
  const env = createEnvironment(scene, data, maxBasementDepth, disposables);
  const built = createBuildingMeshes(scene, data, { pouredMat, glassMat, wireEdgeMat, pouredLineMat, pouredMajorLineMat, basementLineMat, contextMat, contextEdgeMat }, disposables);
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
  const maxPanRadius = Math.max(120, data.span * 0.9);
  const maxTargetY = Math.max(24, built.maxHeight + 12);
  controls.maxDistance = baseMaxDistance * computePortraitCameraScale(container.clientWidth, container.clientHeight);

  const frontBuildingInputs = data.buildings.map(item => {
    const anchor = built.anchors.find(a => !a.context && a.id === item.building.id);
    const height = anchor
      ? anchor.floors.reduce((m, f) => Math.max(m, f.isBasement ? 0 : f.y + f.bodyH), 0)
      : built.maxHeight;
    return { cx: item.cx, cy: item.cy, polygon: item.polygon, height: Math.max(8, height) };
  });
  const focusX = data.buildings.length
    ? data.buildings.reduce((s, b) => s + b.cx, 0) / data.buildings.length
    : data.centerX;
  const focusZ = data.buildings.length
    ? data.buildings.reduce((s, b) => s - b.cy, 0) / data.buildings.length
    : data.centerZ;
  const midY = Math.max(14, built.maxHeight * 0.52);
  const getPresetPose = (preset: CameraPreset): { pos: [number, number, number]; target: [number, number, number] } => {
    if (preset === 'hero') {
      return computeOptimalFrontCameraPose(
        frontBuildingInputs,
        data.contextBuildings,
        data.centerX,
        data.centerZ,
        data.span,
        built.maxHeight,
        container.clientWidth,
        container.clientHeight,
        camera.fov,
      );
    }
    const portraitScale = computePortraitCameraScale(container.clientWidth, container.clientHeight);
    const dist = Math.max(155, data.span * 1.15, built.maxHeight * 3.05) * portraitScale;
    const cx = data.centerX;
    const cz = data.centerZ;
    const map: Record<Exclude<CameraPreset, 'hero'>, { pos: [number, number, number]; target: [number, number, number] }> = {
      se: { pos: [cx + dist * 0.72, Math.max(105, midY + dist * 0.52), cz + dist * 0.72], target: [cx, midY, cz] },
      focus: { pos: [focusX - dist * 0.48, Math.max(64, midY + dist * 0.24), focusZ + dist * 0.36], target: [focusX, midY * 0.85, focusZ] },
      top: { pos: [cx, Math.max(240, built.maxHeight + dist * 1.32), cz + 35], target: [cx, 0, cz] },
    };
    return map[preset];
  };

  const heroPose = getPresetPose('hero');
  const heroDist = Math.hypot(
    heroPose.pos[0] - heroPose.target[0],
    heroPose.pos[1] - heroPose.target[1],
    heroPose.pos[2] - heroPose.target[2],
  );
  controls.maxDistance = Math.max(controls.maxDistance, heroDist * 1.5);
  const restoredPose = isValidCameraPose(callbacks.initialCameraPose) ? callbacks.initialCameraPose : null;
  const initialPose = restoredPose ?? heroPose;
  if (restoredPose && restoredPose.pos[1] < restoredPose.target[1]) {
    // 지하 투시 중 재마운트될 때 초기 controls.update()가 지상으로 스냅하지 않도록 상한을 먼저 열어 둔다.
    controls.maxPolarAngle = XRAY_MAX_POLAR_ANGLE;
  }
  camera.far = Math.max(2400, Math.hypot(...heroPose.pos) * 5, Math.hypot(...initialPose.pos) * 5);
  camera.updateProjectionMatrix();
  camera.position.set(...initialPose.pos);
  controls.target.set(...initialPose.target);
  controls.update();

  let currentView: Progress3DViewState = {
    basis: todayYmd(), mode: 'actual', theme: 'dark', sun: 'golden',
    xray: false, showContext: true, showWire: true, showLabels: true,
  };
  let planMode = false;
  let planHalfW = 100;
  let planHalfH = 100;
  let planCenterX = data.centerX;
  let planCenterZ = data.centerZ;
  let planDragKind: 'none' | 'pan' | 'exit' = 'none';
  let planDragPointerId = -1;
  let planDragLastX = 0;
  let planDragLastY = 0;
  let planDragStartX = 0;
  let planDragStartY = 0;
  const getActiveCamera = (): THREE.Camera => (planMode ? orthoCamera : camera);

  let hoveredEntry: FloorMeshEntry | null = null;
  let camAnim: { t0: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; t0v: THREE.Vector3; t1v: THREE.Vector3 } | null = null;
  const activePointers = new Set<number>();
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
  };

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

  const syncAllBatches = (): void => {
    const dark = currentView.theme === 'dark';
    for (const anchor of built.anchors) {
      if (anchor.context) continue;
      for (const batch of anchor.batches) {
        syncFloorBatch(batch, dark, hoveredEntry, planMode);
      }
    }
  };

  const syncPlanVisualStyle = (dark: boolean): void => {
    if (planMode) {
      glassMat.opacity = dark ? 0.34 : 0.30;
      pouredLineMat.color.setHex(dark ? 0x94A3B8 : 0x64748B);
      pouredLineMat.opacity = dark ? 0.78 : 0.68;
      pouredMajorLineMat.color.setHex(dark ? 0x090D16 : 0x18181B);
      pouredMajorLineMat.opacity = dark ? 0.72 : 0.58;
    } else {
      glassMat.opacity = 0.13;
      pouredLineMat.color.setHex(dark ? 0x0F172A : 0x3F3F46);
      pouredLineMat.opacity = dark ? 0.26 : 0.22;
      pouredMajorLineMat.color.setHex(dark ? 0x090D16 : 0x18181B);
      pouredMajorLineMat.opacity = dark ? 0.68 : 0.60;
    }
  };

  const configurePlanCamera = (resetView: boolean): void => {
    const frustum = computePlanOrthoFrustum(
      data.siteBoundary,
      data.buildings,
      data.contextBuildings,
      currentView.showContext,
      viewW,
      viewH,
    );
    planHalfW = frustum.halfW;
    planHalfH = frustum.halfH;
    if (resetView) {
      planCenterX = frustum.cx;
      planCenterZ = frustum.cz;
      orthoCamera.zoom = 1;
    }
    const orthoY = Math.max(400, built.maxHeight + 250);
    orthoCamera.left = -planHalfW;
    orthoCamera.right = planHalfW;
    orthoCamera.top = planHalfH;
    orthoCamera.bottom = -planHalfH;
    orthoCamera.position.set(planCenterX, orthoY, planCenterZ);
    orthoCamera.lookAt(planCenterX, 0, planCenterZ);
    orthoCamera.updateProjectionMatrix();
  };

  const enterPlanMode = (): void => {
    const wasPlan = planMode;
    planMode = true;
    planDragKind = 'none';
    planDragPointerId = -1;
    wheelZoomRemaining = 0;
    camAnim = null;
    controls.enabled = false;
    scene.fog = null;
    sunLight.castShadow = false;
    configurePlanCamera(true);
    syncPlanVisualStyle(currentView.theme === 'dark');
    if (!wasPlan) {
      syncAllBatches();
    }
    scheduleRender();
  };

  const exitPlanMode = (syncPerspFromPlan: boolean): void => {
    if (!planMode) return;
    planMode = false;
    planDragKind = 'none';
    planDragPointerId = -1;
    wheelZoomRemaining = 0;
    controls.enabled = true;
    scene.fog = sceneFog;
    sunLight.castShadow = true;
    renderer.shadowMap.needsUpdate = true;
    syncPlanVisualStyle(currentView.theme === 'dark');
    if (syncPerspFromPlan) {
      const visibleH = (planHalfH * 2) / Math.max(0.25, orthoCamera.zoom);
      const dist = Math.max(controls.minDistance + 10, Math.min(controls.maxDistance, (visibleH * 0.5) / Math.tan((camera.fov * Math.PI) / 360)));
      camera.position.set(planCenterX, Math.max(60, dist * 0.94), planCenterZ + dist * 0.34);
      controls.target.set(planCenterX, 0, planCenterZ);
      controls.update();
    }
    syncAllBatches();
    scheduleRender();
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
      if (planMode) {
        if (wheelZoomRemaining !== 0) {
          const { step, nextRemaining } = computeWheelZoomStep(
            wheelZoomRemaining,
            dt,
            WHEEL_ZOOM_DECAY_RATE,
            WHEEL_ZOOM_EPSILON,
          );
          wheelZoomRemaining = nextRemaining;
          const prevZoom = orthoCamera.zoom;
          const nextZoom = Math.max(0.45, Math.min(6, prevZoom * Math.exp(-step)));
          if (Math.abs(nextZoom - prevZoom) > 1e-4) {
            const worldXBefore = planCenterX + (wheelZoomNdcX * planHalfW) / prevZoom;
            const worldZBefore = planCenterZ - (wheelZoomNdcY * planHalfH) / prevZoom;
            orthoCamera.zoom = nextZoom;
            const nextCx = worldXBefore - (wheelZoomNdcX * planHalfW) / nextZoom;
            const nextCz = worldZBefore + (wheelZoomNdcY * planHalfH) / nextZoom;
            const [clampedX, , clampedZ] = clampOrbitTarget([nextCx, 0, nextCz], data.centerX, data.centerZ, maxPanRadius, 0, 0);
            planCenterX = clampedX;
            planCenterZ = clampedZ;
            const orthoY = Math.max(400, built.maxHeight + 250);
            orthoCamera.position.set(planCenterX, orthoY, planCenterZ);
            orthoCamera.lookAt(planCenterX, 0, planCenterZ);
            orthoCamera.updateProjectionMatrix();
            moved = true;
          } else {
            wheelZoomRemaining = 0;
          }
        }
        renderer.render(scene, orthoCamera);
        if (domPins) {
          syncDomPins(domPins, orthoCamera, projVec, viewW, viewH, currentView.showLabels, currentView.showContext);
        }
        if (callbacks.compassElement && lastCompassDeg !== 0) {
          callbacks.compassElement.style.transform = 'rotate(0deg)';
          lastCompassDeg = 0;
        }
      } else {
        prevCamPos.copy(camera.position);
        prevTarget.copy(controls.target);
        if (camAnim) {
          const t = Math.min(1, (now - camAnim.t0) / camAnim.dur);
          const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
          const arc = interpolateOrbitArc(
            [camAnim.p0.x, camAnim.p0.y, camAnim.p0.z],
            [camAnim.t0v.x, camAnim.t0v.y, camAnim.t0v.z],
            [camAnim.p1.x, camAnim.p1.y, camAnim.p1.z],
            [camAnim.t1v.x, camAnim.t1v.y, camAnim.t1v.z],
            ease,
          );
          camera.position.set(...arc.pos);
          controls.target.set(...arc.target);
          if (t >= 1) {
            camAnim = null;
            controls.maxPolarAngle = currentView.xray ? XRAY_MAX_POLAR_ANGLE : DEFAULT_MAX_POLAR_ANGLE;
          }
        } else if (wheelZoomRemaining !== 0) {
          const { step, nextRemaining } = computeWheelZoomStep(
            wheelZoomRemaining,
            dt,
            WHEEL_ZOOM_DECAY_RATE,
            WHEEL_ZOOM_EPSILON,
          );
          wheelZoomRemaining = nextRemaining;
          const minCamY = currentView.xray ? -maxBasementDepth : DEFAULT_MIN_CAM_Y;
          if (!applySmoothCursorZoom(camera, controls, step, wheelZoomNdcX, wheelZoomNdcY, minCamY)) {
            wheelZoomRemaining = 0;
          }
        }
        controls.dampingFactor = computeOrbitDampingFactor(dt, ORBIT_DAMPING_RATE);
        controls.update();
        if (!camAnim) {
          const minTargetY = currentView.xray ? -maxBasementDepth : 0;
          const [cx, cy, cz] = clampOrbitTarget(
            [controls.target.x, controls.target.y, controls.target.z],
            data.centerX,
            data.centerZ,
            maxPanRadius,
            minTargetY,
            maxTargetY,
          );
          const clampDx = cx - controls.target.x;
          const clampDy = cy - controls.target.y;
          const clampDz = cz - controls.target.z;
          if (clampDx !== 0 || clampDy !== 0 || clampDz !== 0) {
            controls.target.set(cx, cy, cz);
            camera.position.x += clampDx;
            camera.position.y += clampDy;
            camera.position.z += clampDz;
          }
          const minCamY = currentView.xray ? -maxBasementDepth : DEFAULT_MIN_CAM_Y;
          if (camera.position.y < minCamY) {
            camera.position.y = minCamY;
            camera.lookAt(controls.target);
          }
        }
        syncFog();
        renderer.render(scene, camera);
        if (domPins) {
          syncDomPins(domPins, camera, projVec, viewW, viewH, currentView.showLabels, currentView.showContext);
        }
        lastCompassDeg = syncCompassDial(callbacks.compassElement, camera.position, controls.target, lastCompassDeg);
        moved = camera.position.distanceToSquared(prevCamPos) > 1e-7
          || controls.target.distanceToSquared(prevTarget) > 1e-7;
      }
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
    if (preset === 'top') {
      enterPlanMode();
      return;
    }
    if (planMode) {
      exitPlanMode(true);
    }
    wheelZoomRemaining = 0;
    const next = getPresetPose(preset);
    camAnim = {
      t0: performance.now(),
      dur: 680,
      p0: camera.position.clone(),
      p1: new THREE.Vector3(...next.pos),
      t0v: controls.target.clone(),
      t1v: new THREE.Vector3(...next.target),
    };
    scheduleRender();
  };

  const alignNorth = (): void => {
    if (planMode) {
      wheelZoomRemaining = 0;
      configurePlanCamera(true);
      scheduleRender();
      return;
    }
    wheelZoomRemaining = 0;
    const dx = camera.position.x - controls.target.x;
    const dy = camera.position.y - controls.target.y;
    const dz = camera.position.z - controls.target.z;
    const horiz = Math.max(40, Math.hypot(dx, dz));
    camAnim = {
      t0: performance.now(),
      dur: 560,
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
    syncPlanVisualStyle(dark);
    basementLineMat.color.setHex(dark ? 0xCBD5E1 : 0x334155);
    basementLineMat.opacity = dark ? 0.42 : 0.36;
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
    if (planMode && prev && prev.showContext !== next.showContext) {
      configurePlanCamera(Math.abs(orthoCamera.zoom - 1) < 0.02);
    }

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
      const isBuildingComplete = anchor.floors.length > 0 && bDone >= anchor.floors.length;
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
        const { isRecent, isActiveCap: nextActiveCap } = resolve3DFloorHighlight(
          poured,
          recDays,
          basisDays,
          nextTopPoured,
          isBuildingComplete,
        );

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
          || entry.isActiveCap !== nextActiveCap
          || entry.showGlass !== nextShowGlass
          || entry.showEdge !== nextShowEdge
          || colorChanged;

        if (entry.poured !== nextPoured) shadowGeometryChanged = true;
        entry.poured = nextPoured;
        entry.isTopPoured = nextTopPoured;
        entry.isActiveCap = nextActiveCap;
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
      syncFloorBatch(batch, dark, hoveredEntry, planMode);
    });

    const envShadowChanged = !prev
      || prev.sun !== next.sun
      || prev.xray !== next.xray
      || prev.showContext !== next.showContext;
    const stoppedPlaying = Boolean(prev?.playing) && !next.playing;
    if (envShadowChanged || shadowGeometryChanged) pendingShadowUpdate = true;

    const now = performance.now();
    if (pendingShadowUpdate && !planMode && (!next.playing || envShadowChanged || stoppedPlaying || now - lastShadowUpdateAt >= 140)) {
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

  const flushHover = (): void => {
    hoverRafId = 0;
    if (disposed || contextLost || pointerDown || !hasPendingHover) return;
    hasPendingHover = false;
    if (!rectW || !rectH) return;
    pointer.x = ((pendingClientX - rectLeft) / rectW) * 2 - 1;
    pointer.y = -((pendingClientY - rectTop) / rectH) * 2 + 1;
    raycaster.setFromCamera(pointer, getActiveCamera());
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
      setFloorEntryHover(hoveredEntry, false);
      hoveredEntry = nextEntry;
      setFloorEntryHover(hoveredEntry, true);
      scheduleRender();
    }
    if (nextEntry) {
      renderer.domElement.style.cursor = 'pointer';
      domTooltip?.show(nextEntry, pendingClientX, pendingClientY, viewW, viewH);
    } else {
      renderer.domElement.style.cursor = 'grab';
      domTooltip?.hide();
    }
  };

  const onPointerDown = (e: PointerEvent): void => {
    activePointers.add(e.pointerId);
    pointerDown = true;
    wheelZoomRemaining = 0;
    camAnim = null;
    controls.maxPolarAngle = currentView.xray ? XRAY_MAX_POLAR_ANGLE : DEFAULT_MAX_POLAR_ANGLE;
    renderer.domElement.style.cursor = 'grabbing';
    if (planMode) {
      planDragPointerId = e.pointerId;
      planDragStartX = e.clientX;
      planDragStartY = e.clientY;
      planDragLastX = e.clientX;
      planDragLastY = e.clientY;
      planDragKind = e.button === 2 ? 'pan' : 'exit';
    } else {
      callbacks.onManualCamera?.();
    }
    clearHoverUi();
    scheduleRender();
  };
  const onPointerUp = (e: PointerEvent): void => {
    if (!activePointers.delete(e.pointerId)) return;
    if (e.pointerId === planDragPointerId) {
      planDragKind = 'none';
      planDragPointerId = -1;
    }
    pointerDown = activePointers.size > 0;
    if (!pointerDown) {
      renderer.domElement.style.cursor = 'grab';
      scheduleRender();
    }
  };
  const onWindowBlur = (): void => {
    if (activePointers.size === 0) return;
    activePointers.clear();
    planDragKind = 'none';
    planDragPointerId = -1;
    pointerDown = false;
    renderer.domElement.style.cursor = 'grab';
    scheduleRender();
  };
  const onWheel = (e: WheelEvent): void => {
    if (disposed || (!controls.enabled && !planMode) || !controls.enableZoom) return;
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
    if (!planMode) {
      controls.maxPolarAngle = currentView.xray ? XRAY_MAX_POLAR_ANGLE : DEFAULT_MAX_POLAR_ANGLE;
      callbacks.onManualCamera?.();
    }
    wheelZoomRemaining = accumulateWheelZoomRemaining(
      wheelZoomRemaining,
      (clamped / 100) * WHEEL_ZOOM_STEP_PER_100PX,
      WHEEL_ZOOM_MAX_REMAINING,
    );
    scheduleRender();
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (planMode && pointerDown && e.pointerId === planDragPointerId) {
      if (planDragKind === 'pan') {
        const dxPx = e.clientX - planDragLastX;
        const dyPx = e.clientY - planDragLastY;
        planDragLastX = e.clientX;
        planDragLastY = e.clientY;
        if (rectW > 0 && rectH > 0) {
          const nextCx = planCenterX - (dxPx * planHalfW * 2) / (rectW * orthoCamera.zoom);
          const nextCz = planCenterZ - (dyPx * planHalfH * 2) / (rectH * orthoCamera.zoom);
          const [clampedX, , clampedZ] = clampOrbitTarget([nextCx, 0, nextCz], data.centerX, data.centerZ, maxPanRadius, 0, 0);
          planCenterX = clampedX;
          planCenterZ = clampedZ;
          const orthoY = Math.max(400, built.maxHeight + 250);
          orthoCamera.position.set(planCenterX, orthoY, planCenterZ);
          orthoCamera.lookAt(planCenterX, 0, planCenterZ);
          scheduleRender();
        }
        return;
      }
      if (planDragKind === 'exit' && Math.hypot(e.clientX - planDragStartX, e.clientY - planDragStartY) >= 6) {
        exitPlanMode(true);
        callbacks.onManualCamera?.();
      }
      return;
    }
    if (pointerDown || e.pointerType === 'touch') return;
    pendingClientX = e.clientX;
    pendingClientY = e.clientY;
    hasPendingHover = true;
    if (hoverRafId === 0) {
      hoverRafId = requestAnimationFrame(flushHover);
    }
  };
  const onContextMenu = (e: MouseEvent): void => {
    if (planMode) e.preventDefault();
  };
  const onPointerLeave = (): void => {
    if (hoveredEntry?.poured) {
      setFloorEntryHover(hoveredEntry, false);
      scheduleRender();
    }
    hoveredEntry = null;
    clearHoverUi();
  };

  const onWebGLContextLost = (e: Event): void => {
    e.preventDefault();
    if (disposed || contextLost) return;
    contextLost = true;
    activePointers.clear();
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
    controls.enabled = !planMode;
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
  window.addEventListener('blur', onWindowBlur);
  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);
  renderer.domElement.addEventListener('contextmenu', onContextMenu);

  const resizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      controls.maxDistance = baseMaxDistance * computePortraitCameraScale(w, h);
      const nextDpr = computeTargetPixelRatio(w);
      if (nextDpr !== renderer.getPixelRatio()) {
        renderer.setPixelRatio(nextDpr);
      }
      renderer.setSize(w, h);
      syncViewportMetrics();
      if (planMode) configurePlanCamera(false);
      scheduleRender();
    })
    : null;
  resizeObserver?.observe(container);
  scheduleRender();

  const getCameraPose = (): CameraPose3D => ({
    pos: [camera.position.x, camera.position.y, camera.position.z],
    target: [controls.target.x, controls.target.y, controls.target.z],
  });

  const captureCurrentCanvas = (options: Progress3DExportOptions, compassDeg: number): string | null => {
    const activeCam = getActiveCamera();
    renderer.render(scene, activeCam);
    return export3DCanvasPng({
      srcCanvas: renderer.domElement,
      anchors: built.anchors,
      camera: activeCam,
      projVec,
      theme: currentView.theme,
      showLabels: currentView.showLabels,
      showContext: currentView.showContext,
      options: { ...options, compassDeg: options.compassDeg ?? compassDeg },
    });
  };

  const exportPng = (options: Progress3DExportOptions): string | null => {
    if (disposed || contextLost) return null;
    if (pendingShadowUpdate && !planMode) {
      renderer.shadowMap.needsUpdate = true;
      lastShadowUpdateAt = performance.now();
      pendingShadowUpdate = false;
    }
    const compassDeg = planMode
      ? 0
      : compute3DCompassDegrees(
        camera.position.x - controls.target.x,
        camera.position.z - controls.target.z,
      );
    const prevDpr = renderer.getPixelRatio();
    const gl = renderer.getContext();
    const maxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 4096;
    const maxBuffer = Math.min(renderer.capabilities.maxTextureSize || 4096, maxRb);
    const exportDpr = compute3DExportPixelRatio(viewW, viewH, prevDpr, maxBuffer, viewW <= 760);

    if (exportDpr <= prevDpr + 0.05) {
      return captureCurrentCanvas(options, compassDeg);
    }

    const prevWireOpacity = wireEdgeMat.opacity;
    const prevCtxEdgeOpacity = contextEdgeMat.opacity;
    const prevPouredLineOpacity = pouredLineMat.opacity;
    const prevPouredMajorOpacity = pouredMajorLineMat.opacity;
    const prevBasementLineOpacity = basementLineMat.opacity;
    const lineBoost = Math.min(1.55, exportDpr / Math.max(1, prevDpr));
    let result: string | null = null;
    try {
      renderer.setPixelRatio(exportDpr);
      renderer.setSize(viewW, viewH, false);
      wireEdgeMat.opacity = Math.min(0.62, prevWireOpacity * lineBoost);
      contextEdgeMat.opacity = Math.min(0.68, prevCtxEdgeOpacity * lineBoost);
      pouredLineMat.opacity = Math.min(planMode ? 0.88 : 0.44, prevPouredLineOpacity * lineBoost);
      pouredMajorLineMat.opacity = Math.min(0.88, prevPouredMajorOpacity * lineBoost);
      basementLineMat.opacity = Math.min(0.62, prevBasementLineOpacity * lineBoost);
      result = captureCurrentCanvas(options, compassDeg);
    } catch {
      result = null;
    } finally {
      wireEdgeMat.opacity = prevWireOpacity;
      contextEdgeMat.opacity = prevCtxEdgeOpacity;
      pouredLineMat.opacity = prevPouredLineOpacity;
      pouredMajorLineMat.opacity = prevPouredMajorOpacity;
      basementLineMat.opacity = prevBasementLineOpacity;
      renderer.setPixelRatio(prevDpr);
      renderer.setSize(viewW, viewH, false);
      if (result && !disposed && !contextLost) {
        renderer.render(scene, getActiveCamera());
      }
    }
    if (result) return result;
    if (disposed || contextLost) return null;
    return captureCurrentCanvas(options, compassDeg);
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
    window.removeEventListener('blur', onWindowBlur);
    activePointers.clear();
    renderer.domElement.removeEventListener('pointermove', onPointerMove);
    renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
    renderer.domElement.removeEventListener('contextmenu', onContextMenu);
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

  return { update, setCameraPreset, alignNorth, getCameraPose, exportPng, dispose };
}
