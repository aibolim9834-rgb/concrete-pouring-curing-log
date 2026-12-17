import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  computeOrbitDampingFactor,
  computePortraitCameraScale,
  guardCanvasPointerCapture,
  Resolved3DScene,
  Site3DSurroundings,
  todayYmd,
} from './progress-3d';
import {
  BASEMENT_H,
  createBuildingMeshes,
  createEnvironment,
  createMonthColorCache,
  SceneDisposables,
} from './progress-3d-mesh';
import { createDomPins, createDomTooltip } from './progress-3d-overlay';
import {
  computeTargetPixelRatio,
  DEFAULT_MAX_POLAR_ANGLE,
  ORBIT_DAMPING_RATE,
  ORBIT_ROTATE_SPEED,
  Progress3DController,
  Progress3DSceneCallbacks,
  SceneMaterials,
  SceneRuntime,
  ViewportMetrics,
} from './progress-3d-scene-types';
import { createProgress3DCameraController } from './progress-3d-scene-camera';
import { createProgress3DCapture } from './progress-3d-scene-capture';
import { bindProgress3DInput, Progress3DInputBinding } from './progress-3d-scene-input';
import { createProgress3DUpdater, Progress3DUpdater } from './progress-3d-scene-update';
import { createSurroundingsMeshes, syncSurroundingsCamera, syncSurroundingsStyle } from './progress-3d-surroundings-mesh';

export type { Progress3DExportOptions } from './progress-3d-export';
export type {
  CameraPreset,
  Progress3DController,
  Progress3DSceneCallbacks,
  Progress3DViewState,
} from './progress-3d-scene-types';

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
  scene.background = new THREE.Color(0xF0EEE7);
  const sceneFog = new THREE.Fog(0xF0EEE7, 400, 1200);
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
  const materials: SceneMaterials = {
    pouredMat: new THREE.MeshStandardMaterial({
      color: 0xFFFFFF,
      roughness: 0.78,
      metalness: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    }),
    glassMat: new THREE.MeshStandardMaterial({ color: 0xCBD5E1, roughness: 0.32, metalness: 0.05, transparent: true, opacity: 0.13, depthWrite: false }),
    wireEdgeMat: new THREE.LineBasicMaterial({ color: 0x64748B, transparent: true, opacity: 0.34 }),
    pouredLineMat: new THREE.LineBasicMaterial({ color: 0x0F172A, transparent: true, opacity: 0.26 }),
    pouredMajorLineMat: new THREE.LineBasicMaterial({ color: 0x090D16, transparent: true, opacity: 0.68 }),
    basementLineMat: new THREE.LineBasicMaterial({ color: 0xCBD5E1, transparent: true, opacity: 0.42 }),
    contextMat: new THREE.MeshStandardMaterial({ color: 0x2B3447, roughness: 0.85, transparent: true, opacity: 0.56 }),
    contextEdgeMat: new THREE.LineBasicMaterial({ color: 0x64748B, transparent: true, opacity: 0.45 }),
  };
  disposables.materials.push(
    materials.pouredMat,
    materials.glassMat,
    materials.wireEdgeMat,
    materials.pouredLineMat,
    materials.pouredMajorLineMat,
    materials.basementLineMat,
    materials.contextMat,
    materials.contextEdgeMat,
  );

  const maxBelowCount = data.buildings.reduce(
    (max, item) => Math.max(max, item.building.stages.filter(s => s.order < 0).length),
    0,
  );
  const maxBasementDepth = Math.max(6.4, maxBelowCount * BASEMENT_H + 0.6);
  const env = createEnvironment(scene, data, maxBasementDepth, disposables);
  const built = createBuildingMeshes(scene, data, materials, disposables);
  let focusBuildingFn: (buildingId: string) => void = () => {};
  const domPins = callbacks.labelsContainer
    ? createDomPins(callbacks.labelsContainer, built.anchors, id => focusBuildingFn(id))
    : null;
  const domTooltip = callbacks.tooltipElement ? createDomTooltip(callbacks.tooltipElement) : null;

  const initW = Math.max(1, container.clientWidth);
  const initH = Math.max(1, container.clientHeight);
  const metrics: ViewportMetrics = { viewW: initW, viewH: initH, rectLeft: 0, rectTop: 0, rectW: initW, rectH: initH };
  const syncViewportMetrics = (): void => {
    metrics.viewW = Math.max(1, container.clientWidth);
    metrics.viewH = Math.max(1, container.clientHeight);
    const rect = renderer.domElement.getBoundingClientRect();
    metrics.rectLeft = rect.left;
    metrics.rectTop = rect.top;
    metrics.rectW = rect.width || metrics.viewW;
    metrics.rectH = rect.height || metrics.viewH;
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

  const rt: SceneRuntime = {
    container,
    data,
    callbacks,
    renderer,
    scene,
    sceneFog,
    camera,
    orthoCamera,
    controls,
    hemiLight,
    sunLight,
    materials,
    env,
    surroundings: null,
    built,
    domPins,
    domTooltip,
    getMonthColor,
    maxBasementDepth,
    baseMaxDistance,
    maxPanRadius,
    maxTargetY,
    metrics,
    syncViewportMetrics,
    projVec: new THREE.Vector3(),
    currentView: {
      basis: todayYmd(),
      mode: 'actual',
      theme: 'maquette',
      sun: 'golden',
      xray: false,
      showContext: true,
      showWire: true,
      showLabels: true,
      showSurroundRoads: true,
      showSurroundBuildings: true,
    },
    plan: { mode: false, halfW: 100, halfH: 100, centerX: data.centerX, centerZ: data.centerZ },
    hoveredEntry: null,
    pendingClientX: 0,
    pendingClientY: 0,
    camAnim: null,
    pointerDown: false,
    wheelZoomRemaining: 0,
    wheelZoomNdcX: 0,
    wheelZoomNdcY: 0,
    lastShadowUpdateAt: 0,
    pendingShadowUpdate: false,
    contextLost: false,
    disposed: false,
  };

  let updater: Progress3DUpdater | null = null;
  let input: Progress3DInputBinding | null = null;
  const cameraCtrl = createProgress3DCameraController(rt, {
    syncAllBatches: () => updater?.syncAllBatches(),
    syncPlanVisualStyle: dark => updater?.syncPlanVisualStyle(dark),
    resetPlanDrag: () => input?.resetPlanDrag(),
  });
  focusBuildingFn = cameraCtrl.focusBuilding;
  updater = createProgress3DUpdater(rt, {
    syncFog: dark => cameraCtrl.syncFog(dark),
    configurePlanCamera: resetView => cameraCtrl.configurePlanCamera(resetView),
    clearHoverUi: () => input?.clearHoverUi(),
    scheduleRender: () => cameraCtrl.scheduleRender(),
  });
  const activeUpdater = updater;
  input = bindProgress3DInput(rt, {
    getActiveCamera: cameraCtrl.getActiveCamera,
    configurePlanCamera: cameraCtrl.configurePlanCamera,
    exitPlanMode: cameraCtrl.exitPlanMode,
    scheduleRender: cameraCtrl.scheduleRender,
    cancelRenderLoop: cameraCtrl.cancelRenderLoop,
    resetPrevView: activeUpdater.resetPrevView,
    reapplyCurrentView: () => { activeUpdater.update(rt.currentView); },
  });
  const activeInput = input;
  const exportPng = createProgress3DCapture(rt, { getActiveCamera: cameraCtrl.getActiveCamera });
  cameraCtrl.scheduleRender();

  const setSurroundings = (nextData: Site3DSurroundings | null): void => {
    if (rt.disposed) return;
    if (rt.surroundings) {
      rt.surroundings.dispose();
      rt.surroundings = null;
    }
    if (nextData) {
      const builtSurr = createSurroundingsMeshes(nextData, Math.max(42, data.span * 0.42));
      rt.surroundings = builtSurr;
      scene.add(builtSurr.root);
      syncSurroundingsStyle(
        builtSurr,
        rt.currentView.theme === 'dark',
        rt.currentView.xray,
        rt.currentView.showSurroundRoads,
        rt.currentView.showSurroundBuildings,
      );
      syncSurroundingsCamera(builtSurr, rt.camera.position, rt.controls.target, rt.plan.mode);
      const hasVisibleSurroundRoads = builtSurr.hasRoads && rt.currentView.showSurroundRoads;
      env.grid.visible = !rt.currentView.xray && !hasVisibleSurroundRoads;
      if (env.legacyRoadMesh) {
        env.legacyRoadMesh.visible = !hasVisibleSurroundRoads;
      }
    } else {
      env.grid.visible = !rt.currentView.xray;
      if (env.legacyRoadMesh) {
        env.legacyRoadMesh.visible = true;
      }
    }
    rt.pendingShadowUpdate = true;
    cameraCtrl.scheduleRender();
  };

  const dispose = (): void => {
    rt.disposed = true;
    cameraCtrl.cancelRenderLoop();
    activeInput.unbind();
    callbacks.tooltipElement?.replaceChildren();
    controls.dispose();
    restorePointerCapture();
    callbacks.labelsContainer?.replaceChildren();
    if (rt.surroundings) {
      rt.surroundings.dispose();
      rt.surroundings = null;
    }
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

  return {
    update: activeUpdater.update,
    setSurroundings,
    setCameraPreset: cameraCtrl.setCameraPreset,
    focusBuilding: cameraCtrl.focusBuilding,
    alignNorth: cameraCtrl.alignNorth,
    getCameraPose: cameraCtrl.getCameraPose,
    exportPng,
    dispose,
  };
}
