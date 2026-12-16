// 3D 씬 고해상도 PNG 캡처 어댑터(임시 DPR 상향, 선 투명도 보정, 예외 시 원복 및 기본 해상도 폴백).
import type * as THREE from 'three';
import { compute3DCompassDegrees, compute3DExportPixelRatio } from './progress-3d';
import { export3DCanvasPng, Progress3DExportOptions } from './progress-3d-export';
import type { SceneRuntime } from './progress-3d-scene-types';

export interface Progress3DCaptureHooks {
  getActiveCamera: () => THREE.Camera;
}

/** 현재 3D 캔버스를 고해상도 PNG data URL로 캡처하는 함수를 생성한다. */
export function createProgress3DCapture(
  rt: SceneRuntime,
  hooks: Progress3DCaptureHooks,
): (options: Progress3DExportOptions) => string | null {
  const captureCurrentCanvas = (options: Progress3DExportOptions, compassDeg: number): string | null => {
    const activeCam = hooks.getActiveCamera();
    rt.renderer.render(rt.scene, activeCam);
    return export3DCanvasPng({
      srcCanvas: rt.renderer.domElement,
      anchors: rt.built.anchors,
      camera: activeCam,
      projVec: rt.projVec,
      theme: rt.currentView.theme,
      showLabels: rt.currentView.showLabels,
      showContext: rt.currentView.showContext,
      options: { ...options, compassDeg: options.compassDeg ?? compassDeg },
    });
  };

  return (options: Progress3DExportOptions): string | null => {
    if (rt.disposed || rt.contextLost) return null;
    if (rt.pendingShadowUpdate && !rt.plan.mode) {
      rt.renderer.shadowMap.needsUpdate = true;
      rt.lastShadowUpdateAt = performance.now();
      rt.pendingShadowUpdate = false;
    }
    const compassDeg = rt.plan.mode
      ? 0
      : compute3DCompassDegrees(
        rt.camera.position.x - rt.controls.target.x,
        rt.camera.position.z - rt.controls.target.z,
      );
    const { viewW, viewH } = rt.metrics;
    const prevDpr = rt.renderer.getPixelRatio();
    const gl = rt.renderer.getContext();
    const maxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 4096;
    const maxBuffer = Math.min(rt.renderer.capabilities.maxTextureSize || 4096, maxRb);
    const exportDpr = compute3DExportPixelRatio(viewW, viewH, prevDpr, maxBuffer, viewW <= 760);

    if (exportDpr <= prevDpr + 0.05) {
      return captureCurrentCanvas(options, compassDeg);
    }

    const { wireEdgeMat, contextEdgeMat, pouredLineMat, pouredMajorLineMat, basementLineMat } = rt.materials;
    const prevWireOpacity = wireEdgeMat.opacity;
    const prevCtxEdgeOpacity = contextEdgeMat.opacity;
    const prevPouredLineOpacity = pouredLineMat.opacity;
    const prevPouredMajorOpacity = pouredMajorLineMat.opacity;
    const prevBasementLineOpacity = basementLineMat.opacity;
    const lineBoost = Math.min(1.55, exportDpr / Math.max(1, prevDpr));
    let result: string | null = null;
    try {
      rt.renderer.setPixelRatio(exportDpr);
      rt.renderer.setSize(viewW, viewH, false);
      wireEdgeMat.opacity = Math.min(0.62, prevWireOpacity * lineBoost);
      contextEdgeMat.opacity = Math.min(0.68, prevCtxEdgeOpacity * lineBoost);
      pouredLineMat.opacity = Math.min(rt.plan.mode ? 0.88 : 0.44, prevPouredLineOpacity * lineBoost);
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
      rt.renderer.setPixelRatio(prevDpr);
      rt.renderer.setSize(viewW, viewH, false);
      if (result && !rt.disposed && !rt.contextLost) {
        rt.renderer.render(rt.scene, hooks.getActiveCamera());
      }
    }
    if (result) return result;
    if (rt.disposed || rt.contextLost) return null;
    return captureCurrentCanvas(options, compassDeg);
  };
}
