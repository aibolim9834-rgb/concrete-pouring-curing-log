// 3D 씬 포인터·휠·호버 레이캐스팅·WebGL 컨텍스트 복구·ResizeObserver 바인딩 및 대칭 해제.
import * as THREE from 'three';
import {
  accumulateWheelZoomRemaining,
  clampOrbitTarget,
  computePlanTouchTransform,
  computePortraitCameraScale,
  isTouchTapGesture,
} from './progress-3d';
import { FloorBatch, FloorMeshEntry, setFloorEntryHover } from './progress-3d-mesh';
import {
  computeTargetPixelRatio,
  DEFAULT_MAX_POLAR_ANGLE,
  SceneRuntime,
  WHEEL_ZOOM_MAX_REMAINING,
  WHEEL_ZOOM_STEP_PER_100PX,
  XRAY_MAX_POLAR_ANGLE,
} from './progress-3d-scene-types';

export interface Progress3DInputHooks {
  getActiveCamera: () => THREE.Camera;
  configurePlanCamera: (resetView: boolean) => void;
  exitPlanMode: (syncPerspFromPlan: boolean) => void;
  scheduleRender: () => void;
  cancelRenderLoop: () => void;
  resetPrevView: () => void;
  reapplyCurrentView: () => void;
}

export interface Progress3DInputBinding {
  clearHoverUi: () => void;
  resetPlanDrag: () => void;
  unbind: () => void;
}

const WHEEL_CAPTURE_OPTIONS = { capture: true } as const;

/** DOM·Window·WebGL 이벤트와 ResizeObserver를 등록하고 일괄 해제 핸들을 반환한다. */
export function bindProgress3DInput(
  rt: SceneRuntime,
  hooks: Progress3DInputHooks,
): Progress3DInputBinding {
  const activePointers = new Set<number>();
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(-9, -9);
  let hoverRafId = 0;
  let hasPendingHover = false;
  let planDragKind: 'none' | 'pan' | 'pinch' | 'exit' = 'none';
  let planDragPointerId = -1;
  let planDragLastX = 0;
  let planDragLastY = 0;
  let planDragStartX = 0;
  let planDragStartY = 0;
  const planTouchPts = new Map<number, { x: number; y: number }>();
  let prevPinchMidX = 0;
  let prevPinchMidY = 0;
  let prevPinchDist = 0;
  let touchTapId = -1;
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartAt = 0;
  let touchMoved = false;
  let touchHadMulti = false;

  const resetTouchTap = (): void => {
    touchTapId = -1;
    touchMoved = false;
    touchHadMulti = false;
  };

  const resetPlanDrag = (): void => {
    planDragKind = 'none';
    planDragPointerId = -1;
    planTouchPts.clear();
    prevPinchDist = 0;
  };

  const applyPlanCameraTransform = (nextCx: number, nextCz: number, nextZoom?: number): void => {
    const [clampedX, , clampedZ] = clampOrbitTarget([nextCx, 0, nextCz], rt.data.centerX, rt.data.centerZ, rt.maxPanRadius, 0, 0);
    rt.plan.centerX = clampedX;
    rt.plan.centerZ = clampedZ;
    if (nextZoom !== undefined) {
      rt.orthoCamera.zoom = nextZoom;
      rt.orthoCamera.updateProjectionMatrix();
    }
    const orthoY = Math.max(400, rt.built.maxHeight + 250);
    rt.orthoCamera.position.set(rt.plan.centerX, orthoY, rt.plan.centerZ);
    rt.orthoCamera.lookAt(rt.plan.centerX, 0, rt.plan.centerZ);
    hooks.scheduleRender();
  };

  const syncPinchAnchor = (): void => {
    const pts = Array.from(planTouchPts.values());
    if (pts.length < 2) return;
    prevPinchMidX = (pts[0].x + pts[1].x) * 0.5;
    prevPinchMidY = (pts[0].y + pts[1].y) * 0.5;
    prevPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  };

  const handlePlanPinchMove = (): void => {
    const pts = Array.from(planTouchPts.values());
    if (pts.length < 2) return;
    const nextMidX = (pts[0].x + pts[1].x) * 0.5;
    const nextMidY = (pts[0].y + pts[1].y) * 0.5;
    const nextDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const { rectLeft, rectTop, rectW, rectH } = rt.metrics;
    const next = computePlanTouchTransform({
      centerX: rt.plan.centerX,
      centerZ: rt.plan.centerZ,
      zoom: rt.orthoCamera.zoom,
      halfW: rt.plan.halfW,
      halfH: rt.plan.halfH,
      rectLeft,
      rectTop,
      rectW,
      rectH,
      prevMidX: prevPinchMidX,
      prevMidY: prevPinchMidY,
      nextMidX,
      nextMidY,
      prevDist: prevPinchDist,
      nextDist,
    });
    prevPinchMidX = nextMidX;
    prevPinchMidY = nextMidY;
    prevPinchDist = nextDist;
    if (next.changed) {
      applyPlanCameraTransform(next.centerX, next.centerZ, next.zoom);
    }
  };

  const clearHoverUi = (): void => {
    hasPendingHover = false;
    if (hoverRafId !== 0) {
      cancelAnimationFrame(hoverRafId);
      hoverRafId = 0;
    }
    rt.domTooltip?.hide();
  };

  const pickAndShowHover = (clientX: number, clientY: number): void => {
    const { rectLeft, rectTop, rectW, rectH, viewW, viewH } = rt.metrics;
    if (!rectW || !rectH) return;
    pointer.x = ((clientX - rectLeft) / rectW) * 2 - 1;
    pointer.y = -((clientY - rectTop) / rectH) * 2 + 1;
    raycaster.setFromCamera(pointer, hooks.getActiveCamera());
    const activeTargets = rt.built.interactMeshes.filter(m => {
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

    if (nextEntry !== rt.hoveredEntry) {
      setFloorEntryHover(rt.hoveredEntry, false);
      rt.hoveredEntry = nextEntry;
      setFloorEntryHover(rt.hoveredEntry, true);
      hooks.scheduleRender();
    }
    if (nextEntry) {
      rt.renderer.domElement.style.cursor = 'pointer';
      rt.domTooltip?.show(nextEntry, clientX - rectLeft, clientY - rectTop, viewW, viewH);
    } else {
      rt.renderer.domElement.style.cursor = 'grab';
      rt.domTooltip?.hide();
    }
  };

  const flushHover = (): void => {
    hoverRafId = 0;
    if (rt.disposed || rt.contextLost || rt.pointerDown || !hasPendingHover) return;
    hasPendingHover = false;
    pickAndShowHover(rt.pendingClientX, rt.pendingClientY);
  };

  const onPointerDown = (e: PointerEvent): void => {
    activePointers.add(e.pointerId);
    if (e.pointerType === 'touch') {
      if (activePointers.size === 1) {
        touchTapId = e.pointerId;
        touchStartX = e.clientX;
        touchStartY = e.clientY;
        touchStartAt = performance.now();
        touchMoved = false;
        touchHadMulti = false;
      } else {
        touchHadMulti = true;
      }
    }
    rt.pointerDown = true;
    rt.wheelZoomRemaining = 0;
    rt.camAnim = null;
    rt.controls.maxPolarAngle = rt.currentView.xray ? XRAY_MAX_POLAR_ANGLE : DEFAULT_MAX_POLAR_ANGLE;
    rt.renderer.domElement.style.cursor = 'grabbing';
    if (rt.plan.mode) {
      if (e.pointerType === 'touch') {
        planTouchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (planTouchPts.size === 1) {
          planDragPointerId = e.pointerId;
          planDragLastX = e.clientX;
          planDragLastY = e.clientY;
          planDragKind = 'pan';
        } else {
          planDragKind = 'pinch';
          touchHadMulti = true;
          syncPinchAnchor();
        }
      } else {
        planDragPointerId = e.pointerId;
        planDragStartX = e.clientX;
        planDragStartY = e.clientY;
        planDragLastX = e.clientX;
        planDragLastY = e.clientY;
        planDragKind = e.button === 2 ? 'pan' : 'exit';
      }
    } else {
      rt.callbacks.onManualCamera?.();
    }
    if (rt.hoveredEntry) {
      setFloorEntryHover(rt.hoveredEntry, false);
      rt.hoveredEntry = null;
    }
    clearHoverUi();
    hooks.scheduleRender();
  };

  const onPointerUp = (e: PointerEvent): void => {
    if (!activePointers.delete(e.pointerId)) return;
    if (e.pointerType === 'touch') {
      planTouchPts.delete(e.pointerId);
    }
    if (rt.plan.mode && e.pointerType === 'touch' && planTouchPts.size === 1) {
      const [[remId, remPt]] = Array.from(planTouchPts.entries());
      planDragKind = 'pan';
      planDragPointerId = remId;
      planDragLastX = remPt.x;
      planDragLastY = remPt.y;
      prevPinchDist = 0;
    } else if (e.pointerId === planDragPointerId || (e.pointerType === 'touch' && planTouchPts.size === 0)) {
      resetPlanDrag();
    }
    rt.pointerDown = activePointers.size > 0;
    if (e.pointerType === 'touch' && !rt.pointerDown) {
      const shouldPick = e.pointerId === touchTapId
        && !touchMoved
        && isTouchTapGesture({
          dx: e.clientX - touchStartX,
          dy: e.clientY - touchStartY,
          durationMs: performance.now() - touchStartAt,
          hadMultiTouch: touchHadMulti,
        });
      resetTouchTap();
      if (shouldPick && !rt.disposed && !rt.contextLost) {
        rt.pendingClientX = e.clientX;
        rt.pendingClientY = e.clientY;
        pickAndShowHover(e.clientX, e.clientY);
      }
    }
    if (!rt.pointerDown) {
      rt.renderer.domElement.style.cursor = 'grab';
      hooks.scheduleRender();
    }
  };

  const onWindowBlur = (): void => {
    if (activePointers.size === 0) return;
    activePointers.clear();
    resetPlanDrag();
    resetTouchTap();
    rt.pointerDown = false;
    rt.renderer.domElement.style.cursor = 'grab';
    hooks.scheduleRender();
  };

  const onWheel = (e: WheelEvent): void => {
    if (rt.disposed || (!rt.controls.enabled && !rt.plan.mode) || !rt.controls.enableZoom) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const rawDelta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 120 : e.deltaY;
    const clamped = Math.max(-260, Math.min(260, rawDelta));
    if (clamped === 0) return;
    const { rectLeft, rectTop, rectW, rectH } = rt.metrics;
    if (rectW > 0 && rectH > 0) {
      rt.wheelZoomNdcX = ((e.clientX - rectLeft) / rectW) * 2 - 1;
      rt.wheelZoomNdcY = -((e.clientY - rectTop) / rectH) * 2 + 1;
    }
    rt.camAnim = null;
    if (!rt.plan.mode) {
      rt.controls.maxPolarAngle = rt.currentView.xray ? XRAY_MAX_POLAR_ANGLE : DEFAULT_MAX_POLAR_ANGLE;
      rt.callbacks.onManualCamera?.();
    }
    rt.wheelZoomRemaining = accumulateWheelZoomRemaining(
      rt.wheelZoomRemaining,
      (clamped / 100) * WHEEL_ZOOM_STEP_PER_100PX,
      WHEEL_ZOOM_MAX_REMAINING,
    );
    hooks.scheduleRender();
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (rt.plan.mode && rt.pointerDown) {
      if (e.pointerType === 'touch') {
        planTouchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (e.pointerId === touchTapId && !touchMoved && Math.hypot(e.clientX - touchStartX, e.clientY - touchStartY) >= 8) {
          touchMoved = true;
        }
      }
      if (planDragKind === 'pinch' && planTouchPts.size >= 2) {
        handlePlanPinchMove();
        return;
      }
      if (planDragKind === 'pan' && e.pointerId === planDragPointerId) {
        const dxPx = e.clientX - planDragLastX;
        const dyPx = e.clientY - planDragLastY;
        planDragLastX = e.clientX;
        planDragLastY = e.clientY;
        const { rectW, rectH } = rt.metrics;
        if (rectW > 0 && rectH > 0) {
          const nextCx = rt.plan.centerX - (dxPx * rt.plan.halfW * 2) / (rectW * rt.orthoCamera.zoom);
          const nextCz = rt.plan.centerZ - (dyPx * rt.plan.halfH * 2) / (rectH * rt.orthoCamera.zoom);
          applyPlanCameraTransform(nextCx, nextCz);
        }
        return;
      }
      if (planDragKind === 'exit' && e.pointerId === planDragPointerId && Math.hypot(e.clientX - planDragStartX, e.clientY - planDragStartY) >= 6) {
        hooks.exitPlanMode(true);
        rt.callbacks.onManualCamera?.();
      }
      return;
    }
    if (e.pointerType === 'touch') {
      if (e.pointerId === touchTapId && !touchMoved && Math.hypot(e.clientX - touchStartX, e.clientY - touchStartY) >= 8) {
        touchMoved = true;
      }
      return;
    }
    if (rt.pointerDown) return;
    rt.pendingClientX = e.clientX;
    rt.pendingClientY = e.clientY;
    hasPendingHover = true;
    if (hoverRafId === 0) {
      hoverRafId = requestAnimationFrame(flushHover);
    }
  };

  const onContextMenu = (e: MouseEvent): void => {
    if (rt.plan.mode) e.preventDefault();
  };

  const onPointerLeave = (): void => {
    if (rt.hoveredEntry?.poured) {
      setFloorEntryHover(rt.hoveredEntry, false);
      hooks.scheduleRender();
    }
    rt.hoveredEntry = null;
    clearHoverUi();
  };

  const onWebGLContextLost = (e: Event): void => {
    e.preventDefault();
    if (rt.disposed || rt.contextLost) return;
    rt.contextLost = true;
    activePointers.clear();
    rt.pointerDown = false;
    rt.camAnim = null;
    rt.wheelZoomRemaining = 0;
    rt.controls.enabled = false;
    hooks.cancelRenderLoop();
    clearHoverUi();
    rt.callbacks.onContextLost?.();
  };

  const onWebGLContextRestored = (): void => {
    if (rt.disposed) return;
    rt.contextLost = false;
    rt.controls.enabled = !rt.plan.mode;
    rt.renderer.shadowMap.needsUpdate = true;
    hooks.resetPrevView();
    hooks.reapplyCurrentView();
    rt.callbacks.onContextRestored?.();
  };

  const canvasEl = rt.renderer.domElement;
  rt.controls.addEventListener('change', hooks.scheduleRender);
  rt.controls.addEventListener('start', hooks.scheduleRender);
  canvasEl.addEventListener('webglcontextlost', onWebGLContextLost);
  canvasEl.addEventListener('webglcontextrestored', onWebGLContextRestored);
  canvasEl.addEventListener('wheel', onWheel, { passive: false, capture: WHEEL_CAPTURE_OPTIONS.capture });
  canvasEl.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  window.addEventListener('blur', onWindowBlur);
  canvasEl.addEventListener('pointermove', onPointerMove);
  canvasEl.addEventListener('pointerleave', onPointerLeave);
  canvasEl.addEventListener('contextmenu', onContextMenu);

  const resizeObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => {
      const w = Math.max(1, rt.container.clientWidth);
      const h = Math.max(1, rt.container.clientHeight);
      rt.camera.aspect = w / h;
      rt.camera.updateProjectionMatrix();
      rt.controls.maxDistance = rt.baseMaxDistance * computePortraitCameraScale(w, h);
      const nextDpr = computeTargetPixelRatio(w);
      if (nextDpr !== rt.renderer.getPixelRatio()) {
        rt.renderer.setPixelRatio(nextDpr);
      }
      rt.renderer.setSize(w, h);
      rt.syncViewportMetrics();
      if (rt.plan.mode) hooks.configurePlanCamera(false);
      hooks.scheduleRender();
    })
    : null;
  resizeObserver?.observe(rt.container);

  const unbind = (): void => {
    clearHoverUi();
    resizeObserver?.disconnect();
    rt.controls.removeEventListener('change', hooks.scheduleRender);
    rt.controls.removeEventListener('start', hooks.scheduleRender);
    canvasEl.removeEventListener('webglcontextlost', onWebGLContextLost);
    canvasEl.removeEventListener('webglcontextrestored', onWebGLContextRestored);
    canvasEl.removeEventListener('wheel', onWheel, WHEEL_CAPTURE_OPTIONS);
    canvasEl.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    window.removeEventListener('blur', onWindowBlur);
    activePointers.clear();
    canvasEl.removeEventListener('pointermove', onPointerMove);
    canvasEl.removeEventListener('pointerleave', onPointerLeave);
    canvasEl.removeEventListener('contextmenu', onContextMenu);
  };

  return { clearHoverUi, resetPlanDrag, unbind };
}
