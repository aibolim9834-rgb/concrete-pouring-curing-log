// 3D 씬 카메라 프리셋·투시/직교 평면도 전환·커서 기준 휠 줌·안개 동기화 및 rAF 렌더 루프.
import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  CameraPose3D,
  clampOrbitTarget,
  compute3DFogRange,
  computeBuildingFocusPose,
  computeOptimalFrontCameraPose,
  computeOrbitDampingFactor,
  computePlanOrthoFrustum,
  computePortraitCameraScale,
  computeWheelZoomStep,
  interpolateOrbitArc,
} from './progress-3d';
import { syncCompassDial, syncDomPins } from './progress-3d-overlay';
import { syncSurroundingsCamera } from './progress-3d-surroundings-mesh';
import {
  CameraPreset,
  DEFAULT_MAX_POLAR_ANGLE,
  DEFAULT_MIN_CAM_Y,
  ORBIT_DAMPING_RATE,
  SceneRuntime,
  WHEEL_ZOOM_DECAY_RATE,
  WHEEL_ZOOM_EPSILON,
  XRAY_MAX_POLAR_ANGLE,
} from './progress-3d-scene-types';

const tmpDollyDir = new THREE.Vector3();
const tmpCamForward = new THREE.Vector3();

function isValidCameraPose(pose: CameraPose3D | null | undefined): pose is CameraPose3D {
  if (!pose) return false;
  return pose.pos.length === 3
    && pose.target.length === 3
    && pose.pos.every(Number.isFinite)
    && pose.target.every(Number.isFinite);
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

export interface Progress3DCameraHooks {
  syncAllBatches: () => void;
  syncPlanVisualStyle: (dark: boolean) => void;
  resetPlanDrag: () => void;
}

export interface Progress3DCameraController {
  getActiveCamera: () => THREE.Camera;
  syncFog: (dark?: boolean) => void;
  configurePlanCamera: (resetView: boolean) => void;
  enterPlanMode: () => void;
  exitPlanMode: (syncPerspFromPlan: boolean) => void;
  scheduleRender: () => void;
  cancelRenderLoop: () => void;
  setCameraPreset: (preset: CameraPreset) => void;
  focusBuilding: (buildingId: string) => void;
  alignNorth: () => void;
  getCameraPose: () => CameraPose3D;
}

/** 투시·직교 이중 카메라, 프리셋 보간 및 프레임-온-디맨드 WebGL 렌더 루프를 생성한다. */
export function createProgress3DCameraController(
  rt: SceneRuntime,
  hooks: Progress3DCameraHooks,
): Progress3DCameraController {
  const frontBuildingInputs = rt.data.buildings.map(item => {
    const anchor = rt.built.anchors.find(a => !a.context && a.id === item.building.id);
    const height = anchor
      ? anchor.floors.reduce((m, f) => Math.max(m, f.isBasement ? 0 : f.y + f.bodyH), 0)
      : rt.built.maxHeight;
    return { cx: item.cx, cy: item.cy, polygon: item.polygon, height: Math.max(8, height) };
  });
  const focusX = rt.data.buildings.length
    ? rt.data.buildings.reduce((s, b) => s + b.cx, 0) / rt.data.buildings.length
    : rt.data.centerX;
  const focusZ = rt.data.buildings.length
    ? rt.data.buildings.reduce((s, b) => s - b.cy, 0) / rt.data.buildings.length
    : rt.data.centerZ;
  const midY = Math.max(14, rt.built.maxHeight * 0.52);

  const getPresetPose = (preset: CameraPreset): CameraPose3D => {
    if (preset === 'hero') {
      return computeOptimalFrontCameraPose(
        frontBuildingInputs,
        rt.data.contextBuildings,
        rt.data.centerX,
        rt.data.centerZ,
        rt.data.span,
        rt.built.maxHeight,
        rt.container.clientWidth,
        rt.container.clientHeight,
        rt.camera.fov,
      );
    }
    const portraitScale = computePortraitCameraScale(rt.container.clientWidth, rt.container.clientHeight);
    const dist = Math.max(155, rt.data.span * 1.15, rt.built.maxHeight * 3.05) * portraitScale;
    const cx = rt.data.centerX;
    const cz = rt.data.centerZ;
    const map: Record<Exclude<CameraPreset, 'hero'>, CameraPose3D> = {
      se: { pos: [cx + dist * 0.72, Math.max(105, midY + dist * 0.52), cz + dist * 0.72], target: [cx, midY, cz] },
      focus: { pos: [focusX - dist * 0.48, Math.max(64, midY + dist * 0.24), focusZ + dist * 0.36], target: [focusX, midY * 0.85, focusZ] },
      top: { pos: [cx, Math.max(240, rt.built.maxHeight + dist * 1.32), cz + 35], target: [cx, 0, cz] },
    };
    return map[preset];
  };

  const heroPose = getPresetPose('hero');
  const heroDist = Math.hypot(
    heroPose.pos[0] - heroPose.target[0],
    heroPose.pos[1] - heroPose.target[1],
    heroPose.pos[2] - heroPose.target[2],
  );
  rt.controls.maxDistance = Math.max(rt.controls.maxDistance, heroDist * 1.5);
  const restoredPose = isValidCameraPose(rt.callbacks.initialCameraPose) ? rt.callbacks.initialCameraPose : null;
  const initialPose = restoredPose ?? heroPose;
  if (restoredPose && restoredPose.pos[1] < restoredPose.target[1]) {
    // 지하 투시 중 재마운트될 때 초기 controls.update()가 지상으로 스냅하지 않도록 상한을 먼저 열어 둔다.
    rt.controls.maxPolarAngle = XRAY_MAX_POLAR_ANGLE;
  }
  rt.camera.far = Math.max(2400, Math.hypot(...heroPose.pos) * 5, Math.hypot(...initialPose.pos) * 5);
  rt.camera.updateProjectionMatrix();
  rt.camera.position.set(...initialPose.pos);
  rt.controls.target.set(...initialPose.target);
  rt.controls.update();

  const prevCamPos = new THREE.Vector3();
  const prevTarget = new THREE.Vector3();
  let lastFrameAt = 0;
  let rafId = 0;
  let rendering = false;
  let needsRender = false;
  let lastCompassDeg = Number.NaN;
  let lastFogNear = -1;
  let lastFogFar = -1;

  const getActiveCamera = (): THREE.Camera => (rt.plan.mode ? rt.orthoCamera : rt.camera);

  /** 카메라 거리·단지 폭·테마에 맞춰 선형 안개 거리를 동기화해 원거리(세로 모바일)에서도 건물 색을 선명하게 유지한다. */
  const syncFog = (dark = rt.currentView.theme === 'dark'): void => {
    const camDist = rt.camera.position.distanceTo(rt.controls.target);
    const { near, far } = compute3DFogRange(camDist, rt.data.span, dark);
    if (Math.abs(near - lastFogNear) >= 4 || Math.abs(far - lastFogFar) >= 8) {
      lastFogNear = near;
      lastFogFar = far;
      rt.sceneFog.near = near;
      rt.sceneFog.far = far;
      if (rt.camera.far < far * 1.35) {
        rt.camera.far = Math.ceil(far * 1.45);
        rt.camera.updateProjectionMatrix();
      }
    }
  };
  syncFog(true);

  const configurePlanCamera = (resetView: boolean): void => {
    const frustum = computePlanOrthoFrustum(
      rt.data.siteBoundary,
      rt.data.buildings,
      rt.data.contextBuildings,
      rt.currentView.showContext,
      rt.metrics.viewW,
      rt.metrics.viewH,
    );
    rt.plan.halfW = frustum.halfW;
    rt.plan.halfH = frustum.halfH;
    if (resetView) {
      rt.plan.centerX = frustum.cx;
      rt.plan.centerZ = frustum.cz;
      rt.orthoCamera.zoom = 1;
    }
    const orthoY = Math.max(400, rt.built.maxHeight + 250);
    rt.orthoCamera.left = -rt.plan.halfW;
    rt.orthoCamera.right = rt.plan.halfW;
    rt.orthoCamera.top = rt.plan.halfH;
    rt.orthoCamera.bottom = -rt.plan.halfH;
    rt.orthoCamera.position.set(rt.plan.centerX, orthoY, rt.plan.centerZ);
    rt.orthoCamera.lookAt(rt.plan.centerX, 0, rt.plan.centerZ);
    rt.orthoCamera.updateProjectionMatrix();
  };

  const stepPlanFrame = (dt: number): boolean => {
    let moved = false;
    if (rt.wheelZoomRemaining !== 0) {
      const { step, nextRemaining } = computeWheelZoomStep(
        rt.wheelZoomRemaining,
        dt,
        WHEEL_ZOOM_DECAY_RATE,
        WHEEL_ZOOM_EPSILON,
      );
      rt.wheelZoomRemaining = nextRemaining;
      const prevZoom = rt.orthoCamera.zoom;
      const nextZoom = Math.max(0.45, Math.min(6, prevZoom * Math.exp(-step)));
      if (Math.abs(nextZoom - prevZoom) > 1e-4) {
        const worldXBefore = rt.plan.centerX + (rt.wheelZoomNdcX * rt.plan.halfW) / prevZoom;
        const worldZBefore = rt.plan.centerZ - (rt.wheelZoomNdcY * rt.plan.halfH) / prevZoom;
        rt.orthoCamera.zoom = nextZoom;
        const nextCx = worldXBefore - (rt.wheelZoomNdcX * rt.plan.halfW) / nextZoom;
        const nextCz = worldZBefore + (rt.wheelZoomNdcY * rt.plan.halfH) / nextZoom;
        const [clampedX, , clampedZ] = clampOrbitTarget([nextCx, 0, nextCz], rt.data.centerX, rt.data.centerZ, rt.maxPanRadius, 0, 0);
        rt.plan.centerX = clampedX;
        rt.plan.centerZ = clampedZ;
        const orthoY = Math.max(400, rt.built.maxHeight + 250);
        rt.orthoCamera.position.set(rt.plan.centerX, orthoY, rt.plan.centerZ);
        rt.orthoCamera.lookAt(rt.plan.centerX, 0, rt.plan.centerZ);
        rt.orthoCamera.updateProjectionMatrix();
        moved = true;
      } else {
        rt.wheelZoomRemaining = 0;
      }
    }
    if (rt.surroundings) {
      syncSurroundingsCamera(rt.surroundings, rt.camera.position, rt.controls.target, true);
    }
    rt.renderer.render(rt.scene, rt.orthoCamera);
    if (rt.domPins) {
      syncDomPins(rt.domPins, rt.orthoCamera, rt.projVec, rt.metrics.viewW, rt.metrics.viewH, rt.currentView.showLabels, rt.currentView.showContext);
    }
    if (rt.callbacks.compassElement && lastCompassDeg !== 0) {
      rt.callbacks.compassElement.style.transform = 'rotate(0deg)';
      lastCompassDeg = 0;
    }
    return moved;
  };

  const stepPerspectiveFrame = (now: number, dt: number): boolean => {
    prevCamPos.copy(rt.camera.position);
    prevTarget.copy(rt.controls.target);
    if (rt.camAnim) {
      const t = Math.min(1, (now - rt.camAnim.t0) / rt.camAnim.dur);
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const arc = interpolateOrbitArc(
        [rt.camAnim.p0.x, rt.camAnim.p0.y, rt.camAnim.p0.z],
        [rt.camAnim.t0v.x, rt.camAnim.t0v.y, rt.camAnim.t0v.z],
        [rt.camAnim.p1.x, rt.camAnim.p1.y, rt.camAnim.p1.z],
        [rt.camAnim.t1v.x, rt.camAnim.t1v.y, rt.camAnim.t1v.z],
        ease,
      );
      rt.camera.position.set(...arc.pos);
      rt.controls.target.set(...arc.target);
      if (t >= 1) {
        rt.camAnim = null;
        rt.controls.maxPolarAngle = rt.currentView.xray ? XRAY_MAX_POLAR_ANGLE : DEFAULT_MAX_POLAR_ANGLE;
      }
    } else if (rt.wheelZoomRemaining !== 0) {
      const { step, nextRemaining } = computeWheelZoomStep(
        rt.wheelZoomRemaining,
        dt,
        WHEEL_ZOOM_DECAY_RATE,
        WHEEL_ZOOM_EPSILON,
      );
      rt.wheelZoomRemaining = nextRemaining;
      const minCamY = rt.currentView.xray ? -rt.maxBasementDepth : DEFAULT_MIN_CAM_Y;
      if (!applySmoothCursorZoom(rt.camera, rt.controls, step, rt.wheelZoomNdcX, rt.wheelZoomNdcY, minCamY)) {
        rt.wheelZoomRemaining = 0;
      }
    }
    rt.controls.dampingFactor = computeOrbitDampingFactor(dt, ORBIT_DAMPING_RATE);
    rt.controls.update();
    if (!rt.camAnim) {
      const minTargetY = rt.currentView.xray ? -rt.maxBasementDepth : 0;
      const [cx, cy, cz] = clampOrbitTarget(
        [rt.controls.target.x, rt.controls.target.y, rt.controls.target.z],
        rt.data.centerX,
        rt.data.centerZ,
        rt.maxPanRadius,
        minTargetY,
        rt.maxTargetY,
      );
      const clampDx = cx - rt.controls.target.x;
      const clampDy = cy - rt.controls.target.y;
      const clampDz = cz - rt.controls.target.z;
      if (clampDx !== 0 || clampDy !== 0 || clampDz !== 0) {
        rt.controls.target.set(cx, cy, cz);
        rt.camera.position.x += clampDx;
        rt.camera.position.y += clampDy;
        rt.camera.position.z += clampDz;
      }
      const minCamY = rt.currentView.xray ? -rt.maxBasementDepth : DEFAULT_MIN_CAM_Y;
      if (rt.camera.position.y < minCamY) {
        rt.camera.position.y = minCamY;
        rt.camera.lookAt(rt.controls.target);
      }
    }
    syncFog();
    if (rt.surroundings) {
      syncSurroundingsCamera(rt.surroundings, rt.camera.position, rt.controls.target, false);
    }
    rt.renderer.render(rt.scene, rt.camera);
    if (rt.domPins) {
      syncDomPins(rt.domPins, rt.camera, rt.projVec, rt.metrics.viewW, rt.metrics.viewH, rt.currentView.showLabels, rt.currentView.showContext);
    }
    lastCompassDeg = syncCompassDial(rt.callbacks.compassElement, rt.camera.position, rt.controls.target, lastCompassDeg);
    return rt.camera.position.distanceToSquared(prevCamPos) > 1e-7
      || rt.controls.target.distanceToSquared(prevTarget) > 1e-7;
  };

  // 필요한 프레임(회전·애니메이션·상태 변경)에만 WebGL을 렌더하고 정지 상태에서는 루프를 멈춘다.
  const renderFrame = (now: number): void => {
    rafId = 0;
    if (rt.disposed || rt.contextLost) return;
    // 프레임 실행 중 controls.update()의 change 이벤트가 rAF를 중복 예약하지 않도록 차단한다.
    rendering = true;
    needsRender = false;
    const dt = lastFrameAt > 0 ? Math.min(0.05, Math.max(0.001, (now - lastFrameAt) / 1000)) : 1 / 60;
    lastFrameAt = now;
    let moved = false;
    try {
      moved = rt.plan.mode ? stepPlanFrame(dt) : stepPerspectiveFrame(now, dt);
    } finally {
      rendering = false;
    }
    if (!rt.disposed && !rt.contextLost && rafId === 0 && (rt.camAnim !== null || rt.wheelZoomRemaining !== 0 || moved || rt.pointerDown || needsRender)) {
      rafId = requestAnimationFrame(renderFrame);
    } else if (rafId === 0) {
      lastFrameAt = 0;
    }
  };

  const scheduleRender = (): void => {
    if (rt.disposed || rt.contextLost) return;
    needsRender = true;
    if (!rendering && rafId === 0) {
      rafId = requestAnimationFrame(renderFrame);
    }
  };

  const cancelRenderLoop = (): void => {
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const enterPlanMode = (): void => {
    const wasPlan = rt.plan.mode;
    rt.plan.mode = true;
    hooks.resetPlanDrag();
    rt.wheelZoomRemaining = 0;
    rt.camAnim = null;
    rt.controls.enabled = false;
    rt.scene.fog = null;
    rt.sunLight.castShadow = false;
    configurePlanCamera(true);
    hooks.syncPlanVisualStyle(rt.currentView.theme === 'dark');
    if (!wasPlan) {
      hooks.syncAllBatches();
    }
    scheduleRender();
  };

  const exitPlanMode = (syncPerspFromPlan: boolean): void => {
    if (!rt.plan.mode) return;
    rt.plan.mode = false;
    hooks.resetPlanDrag();
    rt.wheelZoomRemaining = 0;
    rt.controls.enabled = true;
    rt.scene.fog = rt.sceneFog;
    rt.sunLight.castShadow = true;
    rt.renderer.shadowMap.needsUpdate = true;
    hooks.syncPlanVisualStyle(rt.currentView.theme === 'dark');
    if (syncPerspFromPlan) {
      const visibleH = (rt.plan.halfH * 2) / Math.max(0.25, rt.orthoCamera.zoom);
      const dist = Math.max(rt.controls.minDistance + 10, Math.min(rt.controls.maxDistance, (visibleH * 0.5) / Math.tan((rt.camera.fov * Math.PI) / 360)));
      rt.camera.position.set(rt.plan.centerX, Math.max(60, dist * 0.94), rt.plan.centerZ + dist * 0.34);
      rt.controls.target.set(rt.plan.centerX, 0, rt.plan.centerZ);
      rt.controls.update();
    }
    hooks.syncAllBatches();
    scheduleRender();
  };

  const setCameraPreset = (preset: CameraPreset): void => {
    if (preset === 'top') {
      enterPlanMode();
      return;
    }
    if (rt.plan.mode) {
      exitPlanMode(true);
    }
    rt.wheelZoomRemaining = 0;
    const next = getPresetPose(preset);
    rt.camAnim = {
      t0: performance.now(),
      dur: 680,
      p0: rt.camera.position.clone(),
      p1: new THREE.Vector3(...next.pos),
      t0v: rt.controls.target.clone(),
      t1v: new THREE.Vector3(...next.target),
    };
    scheduleRender();
  };

  const focusBuilding = (buildingId: string): void => {
    const anchor = rt.built.anchors.find(a => !a.context && a.id === buildingId);
    const item = rt.data.buildings.find(b => b.building.id === buildingId);
    if (!anchor || !item) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [px, py] of item.polygon) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const width = Number.isFinite(maxX - minX) ? maxX - minX : 24;
    const depth = Number.isFinite(maxY - minY) ? maxY - minY : 24;
    const height = Math.max(8, anchor.y - 4);

    if (rt.plan.mode) {
      exitPlanMode(true);
    }
    rt.wheelZoomRemaining = 0;
    const next = computeBuildingFocusPose({
      cx: anchor.x,
      cz: anchor.z,
      width,
      depth,
      height,
      camPos: [rt.camera.position.x, rt.camera.position.y, rt.camera.position.z],
      target: [rt.controls.target.x, rt.controls.target.y, rt.controls.target.z],
      viewW: rt.container.clientWidth,
      viewH: rt.container.clientHeight,
      maxDistance: rt.controls.maxDistance,
    });
    rt.camAnim = {
      t0: performance.now(),
      dur: 560,
      p0: rt.camera.position.clone(),
      p1: new THREE.Vector3(...next.pos),
      t0v: rt.controls.target.clone(),
      t1v: new THREE.Vector3(...next.target),
    };
    rt.callbacks.onManualCamera?.();
    scheduleRender();
  };

  const alignNorth = (): void => {
    if (rt.plan.mode) {
      rt.wheelZoomRemaining = 0;
      configurePlanCamera(true);
      scheduleRender();
      return;
    }
    rt.wheelZoomRemaining = 0;
    const dx = rt.camera.position.x - rt.controls.target.x;
    const dy = rt.camera.position.y - rt.controls.target.y;
    const dz = rt.camera.position.z - rt.controls.target.z;
    const horiz = Math.max(40, Math.hypot(dx, dz));
    rt.camAnim = {
      t0: performance.now(),
      dur: 560,
      p0: rt.camera.position.clone(),
      p1: new THREE.Vector3(rt.controls.target.x, rt.controls.target.y + dy, rt.controls.target.z + horiz),
      t0v: rt.controls.target.clone(),
      t1v: rt.controls.target.clone(),
    };
    scheduleRender();
  };

  const getCameraPose = (): CameraPose3D => ({
    pos: [rt.camera.position.x, rt.camera.position.y, rt.camera.position.z],
    target: [rt.controls.target.x, rt.controls.target.y, rt.controls.target.z],
  });

  return {
    getActiveCamera,
    syncFog,
    configurePlanCamera,
    enterPlanMode,
    exitPlanMode,
    scheduleRender,
    cancelRenderLoop,
    setCameraPreset,
    focusBuilding,
    alignNorth,
    getCameraPose,
  };
}
