// 3D 씬 테마·태양광·지하 투시 머티리얼 전환 및 동별·층별 타설 상태 일괄 갱신 모듈.
import * as THREE from 'three';
import type { ProgressStage } from './pouring-progress';
import { computeXrayExitPose, parseYmdDays, resolve3DFloorHighlight } from './progress-3d';
import {
  COLOR_BASEMENT_DARK,
  COLOR_BASEMENT_LIGHT,
  COLOR_POURED_DARK,
  COLOR_POURED_LIGHT,
  COLOR_RECENT,
  FloorBatch,
  syncFloorBatch,
  updateGridTheme,
} from './progress-3d-mesh';
import {
  DEFAULT_MAX_POLAR_ANGLE,
  DEFAULT_MIN_CAM_Y,
  Progress3DViewState,
  SceneRuntime,
  XRAY_MAX_POLAR_ANGLE,
} from './progress-3d-scene-types';
import { syncSurroundingsStyle } from './progress-3d-surroundings-mesh';

export interface Progress3DUpdaterHooks {
  syncFog: (dark?: boolean) => void;
  configurePlanCamera: (resetView: boolean) => void;
  clearHoverUi: () => void;
  scheduleRender: () => void;
}

export interface Progress3DUpdater {
  syncAllBatches: () => void;
  syncPlanVisualStyle: (dark: boolean) => void;
  resetPrevView: () => void;
  update: (next: Progress3DViewState) => { usedMonths: [string, string][] };
}

function setOpaqueXray(mat: THREE.MeshStandardMaterial, xray: boolean, xrayOpacity: number): void {
  if (mat.transparent !== xray) {
    mat.transparent = xray;
    mat.needsUpdate = true;
  }
  mat.opacity = xray ? xrayOpacity : 1;
  mat.depthWrite = !xray;
}

/** 테마·태양광·지하 투시 및 타설 현황 일괄 갱신 컨트롤러를 생성한다. */
export function createProgress3DUpdater(
  rt: SceneRuntime,
  hooks: Progress3DUpdaterHooks,
): Progress3DUpdater {
  let prevView: Progress3DViewState | null = null;

  const syncAllBatches = (): void => {
    const dark = rt.currentView.theme === 'dark';
    for (const anchor of rt.built.anchors) {
      if (anchor.context) continue;
      for (const batch of anchor.batches) {
        syncFloorBatch(batch, dark, rt.hoveredEntry, rt.plan.mode);
      }
    }
  };

  const syncPlanVisualStyle = (dark: boolean): void => {
    const { glassMat, pouredLineMat, pouredMajorLineMat } = rt.materials;
    if (rt.plan.mode) {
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

  const applyThemeAndSun = (view: Progress3DViewState): void => {
    const dark = view.theme === 'dark';
    const bg = dark ? 0x11151D : 0xF0EEE7;
    (rt.scene.background as THREE.Color).setHex(bg);
    rt.sceneFog.color.setHex(bg);
    hooks.syncFog(dark);
    rt.env.boardMat.color.setHex(dark ? 0x161B26 : 0xE7E4DC);
    rt.env.roadMat.color.setHex(dark ? 0x1F2636 : 0xD6D3CA);
    rt.env.siteMat.color.setHex(dark ? 0x202736 : 0xF5F3EC);
    rt.env.parkMat.color.setHex(dark ? 0x1E352B : 0xDCE5D5);
    rt.env.amenityMat.color.setHex(dark ? 0x2C3547 : 0xEAE7DF);
    rt.materials.contextMat.color.setHex(dark ? 0x2B3447 : 0xECEAE4);
    rt.materials.wireEdgeMat.color.setHex(dark ? 0x64748B : 0x94A3B8);
    syncPlanVisualStyle(dark);
    rt.materials.basementLineMat.color.setHex(dark ? 0xCBD5E1 : 0x334155);
    rt.materials.basementLineMat.opacity = dark ? 0.42 : 0.36;
    rt.hemiLight.groundColor.setHex(dark ? 0x334155 : 0xD9D4C7);

    if (view.sun === 'morning') {
      rt.sunLight.position.set(rt.data.centerX + 220, 175, rt.data.centerZ - 130);
      rt.sunLight.color.setHex(0xFFF6E5);
      rt.sunLight.intensity = dark ? 1.05 : 1.15;
    } else if (view.sun === 'golden') {
      rt.sunLight.position.set(rt.data.centerX - 230, 105, rt.data.centerZ + 160);
      rt.sunLight.color.setHex(0xFFD7A8);
      rt.sunLight.intensity = dark ? 1.2 : 1.3;
    } else {
      rt.sunLight.position.set(rt.data.centerX + 170, 250, rt.data.centerZ + 150);
      rt.sunLight.color.setHex(0xFFF9EE);
      rt.sunLight.intensity = dark ? 0.98 : 1.15;
    }

    rt.env.board.visible = !view.xray;
    updateGridTheme(rt.env.grid, dark);
    const hasVisibleSurroundRoads = Boolean(rt.surroundings?.hasRoads && view.showSurroundRoads);
    rt.env.grid.visible = !view.xray && !hasVisibleSurroundRoads;
    setOpaqueXray(rt.env.roadMat, view.xray, 0.16);
    setOpaqueXray(rt.env.siteMat, view.xray, 0.14);
    rt.env.parkMat.opacity = view.xray ? 0.12 : 0.85;
    rt.env.parkMat.depthWrite = !view.xray;
    setOpaqueXray(rt.env.amenityMat, view.xray, 0.22);
    if (rt.env.basementGroup) rt.env.basementGroup.visible = view.xray;
    if (rt.env.basementMat) rt.env.basementMat.color.setHex(dark ? 0x38BDF8 : 0x475569);
    if (rt.env.basementEdgeMat) rt.env.basementEdgeMat.color.setHex(dark ? 0x7DD3FC : 0x334155);
    rt.built.contextGroup.visible = view.showContext;
    if (rt.surroundings) {
      syncSurroundingsStyle(rt.surroundings, dark, view.xray, view.showSurroundRoads, view.showSurroundBuildings);
      if (rt.env.legacyRoadMesh) {
        rt.env.legacyRoadMesh.visible = !(rt.surroundings.hasRoads && view.showSurroundRoads);
      }
    } else if (rt.env.legacyRoadMesh) {
      rt.env.legacyRoadMesh.visible = true;
    }

    if (view.xray) {
      rt.controls.maxPolarAngle = XRAY_MAX_POLAR_ANGLE;
    } else {
      const exitPose = computeXrayExitPose(
        [rt.camera.position.x, rt.camera.position.y, rt.camera.position.z],
        [rt.controls.target.x, rt.controls.target.y, rt.controls.target.z],
        DEFAULT_MAX_POLAR_ANGLE,
        DEFAULT_MIN_CAM_Y,
      );
      if (exitPose) {
        // 지상 복귀 애니메이션 중 첫 프레임 스냅을 막기 위해 완료 시점까지 현재 상한을 유지한다.
        rt.wheelZoomRemaining = 0;
        rt.camAnim = {
          t0: performance.now(),
          dur: 320,
          p0: rt.camera.position.clone(),
          p1: new THREE.Vector3(...exitPose.pos),
          t0v: rt.controls.target.clone(),
          t1v: new THREE.Vector3(...exitPose.target),
        };
      } else {
        rt.controls.maxPolarAngle = DEFAULT_MAX_POLAR_ANGLE;
      }
    }
  };

  const update = (next: Progress3DViewState): { usedMonths: [string, string][] } => {
    const prev = prevView;
    rt.currentView = next;
    const dark = next.theme === 'dark';
    const envChanged = !prev
      || prev.theme !== next.theme
      || prev.sun !== next.sun
      || prev.xray !== next.xray
      || prev.showContext !== next.showContext
      || prev.showSurroundRoads !== next.showSurroundRoads
      || prev.showSurroundBuildings !== next.showSurroundBuildings;
    const darkChanged = !prev || (prev.theme === 'dark') !== dark;
    if (envChanged) applyThemeAndSun(next);
    if (rt.plan.mode && prev && prev.showContext !== next.showContext) {
      hooks.configurePlanCamera(Math.abs(rt.orthoCamera.zoom - 1) < 0.02);
    }

    const basisDays = parseYmdDays(next.basis) ?? 0;
    const usedMonths = new Map<string, string>();
    const dirtyBatches = new Set<FloorBatch>();
    let shadowGeometryChanged = false;
    let labelChanged = !prev || prev.showLabels !== next.showLabels;

    for (const anchor of rt.built.anchors) {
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
            nextColor = rt.getMonthColor(hex, dark);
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

    if (rt.hoveredEntry) {
      if (next.playing || (!rt.hoveredEntry.poured && !rt.hoveredEntry.showGlass)) {
        dirtyBatches.add(rt.hoveredEntry.batch);
        rt.hoveredEntry = null;
        rt.renderer.domElement.style.cursor = 'grab';
        hooks.clearHoverUi();
      } else if (rt.domTooltip && rt.callbacks.tooltipElement && !rt.callbacks.tooltipElement.hidden) {
        rt.domTooltip.show(
          rt.hoveredEntry,
          rt.pendingClientX - rt.metrics.rectLeft,
          rt.pendingClientY - rt.metrics.rectTop,
          rt.metrics.viewW,
          rt.metrics.viewH,
        );
      }
    }

    dirtyBatches.forEach(batch => {
      syncFloorBatch(batch, dark, rt.hoveredEntry, rt.plan.mode);
    });

    const envShadowChanged = !prev
      || prev.sun !== next.sun
      || prev.xray !== next.xray
      || prev.showContext !== next.showContext;
    const stoppedPlaying = Boolean(prev?.playing) && !next.playing;
    if (envShadowChanged || shadowGeometryChanged) rt.pendingShadowUpdate = true;

    const now = performance.now();
    if (rt.pendingShadowUpdate && !rt.plan.mode && (!next.playing || envShadowChanged || stoppedPlaying || now - rt.lastShadowUpdateAt >= 140)) {
      rt.renderer.shadowMap.needsUpdate = true;
      rt.lastShadowUpdateAt = now;
      rt.pendingShadowUpdate = false;
    }
    prevView = next;

    if (!prev || envChanged || dirtyBatches.size > 0 || labelChanged || stoppedPlaying) {
      hooks.scheduleRender();
    }
    return { usedMonths: Array.from(usedMonths.entries()).sort((a, b) => a[0].localeCompare(b[0])).slice(-6) };
  };

  return {
    syncAllBatches,
    syncPlanVisualStyle,
    resetPrevView: () => { prevView = null; },
    update,
  };
}
