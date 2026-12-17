// 3D 타설현황 카메라 포즈·오빗 감쇠·직교 프러스텀·안개·단축키 순수 계산 유틸.
import type { Point2D, Site3DBuildingShape } from './progress-3d-cad';

export interface CameraPose3D {
  pos: [number, number, number];
  target: [number, number, number];
}

/** 카메라→타깃 수평 벡터(dx, dz)에서 진북(-Z) 기준 2D 나침반 회전각(0.1도 단위)을 계산한다. */
export function compute3DCompassDegrees(dx: number, dz: number): number {
  if (Math.hypot(dx, dz) < 1e-6) return 0;
  const deg = Math.round(((Math.atan2(dx, dz) * 180) / Math.PI) * 10) / 10;
  return Object.is(deg, -0) ? 0 : deg;
}

/** 프레임 간격(dtSec, 초)에 관계없이 동일한 물리 감속을 유지하는 OrbitControls 감쇠 계수를 계산한다. */
export function computeOrbitDampingFactor(dtSec: number, rate = 2.7): number {
  if (!Number.isFinite(dtSec) || dtSec <= 0) return 1 - Math.exp(-rate / 60);
  const clampedDt = Math.min(0.05, dtSec);
  return 1 - Math.exp(-rate * clampedDt);
}

/** 휠 확대·축소 잔여량에서 프레임률 독립 지수 감쇠 한 스텝과 남은 잔여량을 계산한다. */
export function computeWheelZoomStep(
  remaining: number,
  dtSec: number,
  rate = 9.5,
  epsilon = 0.0003,
): { step: number; nextRemaining: number } {
  if (!Number.isFinite(remaining) || remaining === 0) {
    return { step: 0, nextRemaining: 0 };
  }
  const factor = computeOrbitDampingFactor(dtSec, rate);
  let step = remaining * factor;
  let nextRemaining = remaining - step;
  if (Math.abs(nextRemaining) < epsilon) {
    step += nextRemaining;
    nextRemaining = 0;
  }
  return { step, nextRemaining };
}

/** 휠 입력을 누적하되 반대 방향 입력이 들어오면 이전 방향 잔여 관성을 비워 즉시 방향을 전환한다. */
export function accumulateWheelZoomRemaining(
  current: number,
  delta: number,
  maxRemaining = 1.4,
): number {
  if (!Number.isFinite(delta) || delta === 0) {
    return Number.isFinite(current) ? current : 0;
  }
  const base = Number.isFinite(current) && Math.sign(current) === Math.sign(delta) ? current : 0;
  return Math.max(-maxRemaining, Math.min(maxRemaining, base + delta));
}

/** 시작·도착 카메라 포즈 사이를 직선 관통 대신 최단 방위각 구면 원호로 보간한다. */
export function interpolateOrbitArc(
  p0: readonly [number, number, number],
  t0: readonly [number, number, number],
  p1: readonly [number, number, number],
  t1: readonly [number, number, number],
  ease: number,
): CameraPose3D {
  const k = Math.max(0, Math.min(1, ease));
  const tx = t0[0] + (t1[0] - t0[0]) * k;
  const ty = t0[1] + (t1[1] - t0[1]) * k;
  const tz = t0[2] + (t1[2] - t0[2]) * k;

  const dx0 = p0[0] - t0[0];
  const dy0 = p0[1] - t0[1];
  const dz0 = p0[2] - t0[2];
  const r0 = Math.hypot(dx0, dy0, dz0);
  const dx1 = p1[0] - t1[0];
  const dy1 = p1[1] - t1[1];
  const dz1 = p1[2] - t1[2];
  const r1 = Math.hypot(dx1, dy1, dz1);

  if (r0 < 1e-4 || r1 < 1e-4) {
    return {
      pos: [
        p0[0] + (p1[0] - p0[0]) * k,
        p0[1] + (p1[1] - p0[1]) * k,
        p0[2] + (p1[2] - p0[2]) * k,
      ],
      target: [tx, ty, tz],
    };
  }

  const phi0 = Math.acos(Math.max(-1, Math.min(1, dy0 / r0)));
  const phi1 = Math.acos(Math.max(-1, Math.min(1, dy1 / r1)));
  const theta0 = Math.atan2(dx0, dz0);
  const theta1 = Math.atan2(dx1, dz1);
  let dTheta = theta1 - theta0;
  while (dTheta > Math.PI) dTheta -= Math.PI * 2;
  while (dTheta < -Math.PI) dTheta += Math.PI * 2;

  const r = r0 + (r1 - r0) * k;
  const phi = phi0 + (phi1 - phi0) * k;
  const theta = theta0 + dTheta * k;
  const sinPhi = Math.sin(phi);
  return {
    pos: [
      tx + r * sinPhi * Math.sin(theta),
      ty + r * Math.cos(phi),
      tz + r * sinPhi * Math.cos(theta),
    ],
    target: [tx, ty, tz],
  };
}

export interface FrontCameraBuildingInput {
  cx: number;
  cy: number;
  polygon: readonly Point2D[];
  height: number;
}

interface ProjectedFrontFootprint {
  uMin: number;
  uMax: number;
  uMid: number;
  w: number;
  dMin: number;
  dMax: number;
  dMid: number;
  h: number;
}

function projectFootprintAlongAxis(
  b: FrontCameraBuildingInput,
  centerX: number,
  centerZ: number,
  ux: number,
  uz: number,
  vx: number,
  vz: number,
): ProjectedFrontFootprint {
  let uMin = Infinity;
  let uMax = -Infinity;
  let dMin = Infinity;
  let dMax = -Infinity;
  const pts = b.polygon.length > 0 ? b.polygon : ([[b.cx, b.cy]] as readonly Point2D[]);
  for (const [px, py] of pts) {
    const rx = px - centerX;
    const rz = -py - centerZ;
    const u = rx * ux + rz * uz;
    const d = rx * vx + rz * vz;
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (d < dMin) dMin = d;
    if (d > dMax) dMax = d;
  }
  return {
    uMin,
    uMax,
    uMid: (uMin + uMax) / 2,
    w: Math.max(6, uMax - uMin),
    dMin,
    dMax,
    dMid: (dMin + dMax) / 2,
    h: Math.max(6, b.height),
  };
}

function scoreFrontAzimuth(
  buildings: readonly FrontCameraBuildingInput[],
  contextBuildings: readonly Pick<Site3DBuildingShape, 'cx' | 'cy'>[],
  centerX: number,
  centerZ: number,
  rad: number,
): { score: number; uMin: number; uMax: number; dMin: number; dMax: number } {
  const vx = Math.sin(rad);
  const vz = Math.cos(rad);
  const ux = Math.cos(rad);
  const uz = -Math.sin(rad);
  const proj = buildings.map(b => projectFootprintAlongAxis(b, centerX, centerZ, ux, uz, vx, vz));
  const uMin = Math.min(...proj.map(p => p.uMin));
  const uMax = Math.max(...proj.map(p => p.uMax));
  const dMin = Math.min(...proj.map(p => p.dMin));
  const dMax = Math.max(...proj.map(p => p.dMax));
  const spanU = Math.max(10, uMax - uMin);
  const spanD = Math.max(1, dMax - dMin);

  if (proj.length === 1) {
    const obliqueScore = spanU * 1.5 + Math.min(spanU * 0.42, spanD) * 0.9;
    let ctxPen = 0;
    for (const cb of contextBuildings) {
      const rx = cb.cx - centerX;
      const rz = -cb.cy - centerZ;
      const cu = rx * ux + rz * uz;
      const cd = rx * vx + rz * vz;
      if (cd > proj[0].dMid + 8 && Math.abs(cu - proj[0].uMid) < proj[0].w * 1.3) ctxPen += 70;
    }
    return { score: obliqueScore - ctxPen + Math.cos(rad) * 8 + Math.sin(rad) * 3, uMin, uMax, dMin, dMax };
  }

  let overlapPen = 0;
  let sepPen = 0;
  for (let i = 0; i < proj.length; i++) {
    for (let k = i + 1; k < proj.length; k++) {
      const front = proj[i].dMid >= proj[k].dMid ? proj[i] : proj[k];
      const back = front === proj[i] ? proj[k] : proj[i];
      const ov = Math.max(0, Math.min(front.uMax, back.uMax) - Math.max(front.uMin, back.uMin));
      if (ov > 0) {
        const ratio = ov / Math.min(front.w, back.w);
        const heightWeight = front.h >= back.h * 0.92 ? 1.5 : 0.75 + 0.75 * (front.h / Math.max(1, back.h));
        overlapPen += ratio * ratio * 160 * heightWeight;
      }
      const cGap = Math.abs(front.uMid - back.uMid);
      if (cGap < 14) sepPen += (14 - cGap) * 2.2;
    }
  }
  const avgH = proj.reduce((s, p) => s + p.h, 0) / proj.length;
  let stadiumBonus = 0;
  for (const p of proj) {
    stadiumBonus -= ((p.h - avgH) * p.dMid) / Math.max(40, spanU) * 0.6;
  }
  let ctxBlockPen = 0;
  for (const cb of contextBuildings) {
    const rx = cb.cx - centerX;
    const rz = -cb.cy - centerZ;
    const cu = rx * ux + rz * uz;
    const cd = rx * vx + rz * vz;
    for (const a of proj) {
      if (cd > a.dMid + 8 && Math.abs(cu - a.uMid) < a.w * 1.3) {
        ctxBlockPen += 70;
      }
    }
  }
  const sunBonus = Math.cos(rad) * 8 + Math.sin(rad) * 3;
  return {
    score: spanU * 1.4 - overlapPen - sepPen + stadiumBonus - ctxBlockPen + sunBonus,
    uMin,
    uMax,
    dMin,
    dMax,
  };
}

/** 세로 화면(스마트폰 등)에서 가로 화각 축소로 주동이 좌우로 잘리지 않도록 카메라 거리 배수를 계산한다. */
export function computePortraitCameraScale(width: number, height: number): number {
  const aspect = Math.max(1, width) / Math.max(1, height);
  if (aspect >= 1.12) return 1;
  return Math.min(2.85, 1.28 / Math.max(0.42, aspect));
}

/** 모든 현장(실측·자동 배치·신규 현장)의 주동 배치와 높이를 분석해 가림이 최소인 낮은 정면 투시 카메라 포즈를 계산한다. */
export function computeOptimalFrontCameraPose(
  buildings: readonly FrontCameraBuildingInput[],
  contextBuildings: readonly Pick<Site3DBuildingShape, 'cx' | 'cy'>[],
  fallbackCenterX: number,
  fallbackCenterZ: number,
  fallbackSpan: number,
  maxHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  fovDeg = 36,
): CameraPose3D {
  const safeH = Math.max(12, maxHeight);
  const aspect = Math.max(0.42, Math.max(1, viewportWidth) / Math.max(1, viewportHeight));
  if (buildings.length === 0) {
    const dist = Math.max(140, fallbackSpan * 1.15) * computePortraitCameraScale(viewportWidth, viewportHeight);
    const ty = Math.max(10, safeH * 0.46);
    return { pos: [fallbackCenterX, Math.max(20, ty + dist * 0.22), fallbackCenterZ + dist], target: [fallbackCenterX, ty, fallbackCenterZ] };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const b of buildings) {
    const pts = b.polygon.length > 0 ? b.polygon : ([[b.cx, b.cy]] as readonly Point2D[]);
    for (const [px, py] of pts) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      const pz = -py;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
  }
  const baseCenterX = Number.isFinite(minX) ? (minX + maxX) / 2 : fallbackCenterX;
  const baseCenterZ = Number.isFinite(minZ) ? (minZ + maxZ) / 2 : fallbackCenterZ;

  let bestRad = 0;
  let best = scoreFrontAzimuth(buildings, contextBuildings, baseCenterX, baseCenterZ, 0);
  for (let deg = -180; deg < 180; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const candidate = scoreFrontAzimuth(buildings, contextBuildings, baseCenterX, baseCenterZ, rad);
    if (candidate.score > best.score) {
      best = candidate;
      bestRad = rad;
    }
  }

  const ux = Math.cos(bestRad);
  const uz = -Math.sin(bestRad);
  const vx = Math.sin(bestRad);
  const vz = Math.cos(bestRad);
  const uShift = (best.uMin + best.uMax) / 2;
  const dShift = (best.dMin + best.dMax) / 2;
  const targetX = baseCenterX + uShift * ux + dShift * vx;
  const targetZ = baseCenterZ + uShift * uz + dShift * vz;
  const targetY = Math.max(10, safeH * 0.46);

  const spanU = Math.max(24, best.uMax - best.uMin);
  const spanD = Math.max(12, best.dMax - best.dMin);
  const depthRatio = spanD / Math.max(24, safeH);
  const elevDeg = 12 + Math.min(4, Math.max(0, (depthRatio - 1) * 2.5));
  const elevRad = (elevDeg * Math.PI) / 180;

  const vFov = (fovDeg * Math.PI) / 180;
  const tanHalfV = Math.tan(vFov / 2);
  const tanHalfH = tanHalfV * aspect;
  const halfW = spanU * 0.5;
  const halfH = (safeH * Math.cos(elevRad) + spanD * Math.sin(elevRad)) * 0.52;
  const widthFill = aspect < 0.8 ? 0.78 : 0.68;
  const heightFill = aspect < 0.8 ? 0.50 : 0.56;
  const distW = halfW / (tanHalfH * widthFill) + spanD * 0.35;
  const distH = halfH / (tanHalfV * heightFill) + spanD * 0.35;
  const dist = Math.max(95, distW, distH);

  const horizDist = dist * Math.cos(elevRad);
  return {
    pos: [
      targetX + horizDist * vx,
      Math.max(18, targetY + dist * Math.sin(elevRad)),
      targetZ + horizDist * vz,
    ],
    target: [targetX, targetY, targetZ],
  };
}

export interface PlanOrthoFrustum {
  cx: number;
  cz: number;
  halfW: number;
  halfH: number;
}

/** 단지 평면(직교 정사영)에서 대지 외곽과 표시 중인 동 전체가 여백을 두고 딱 들어맞는 직교 프러스텀을 계산한다. */
export function computePlanOrthoFrustum(
  siteBoundary: readonly Point2D[],
  buildings: readonly Pick<Site3DBuildingShape, 'polygon'>[],
  contextBuildings: readonly Pick<Site3DBuildingShape, 'polygon'>[],
  showContext: boolean,
  viewportWidth: number,
  viewportHeight: number,
): PlanOrthoFrustum {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const includePoly = (poly: readonly Point2D[]): void => {
    for (const [px, py] of poly) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      const pz = -py;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
  };
  includePoly(siteBoundary);
  for (const b of buildings) includePoly(b.polygon);
  if (showContext) {
    for (const cb of contextBuildings) includePoly(cb.polygon);
  }
  if (!Number.isFinite(minX)) {
    minX = -60;
    maxX = 60;
    minZ = -60;
    maxZ = 60;
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const spanX = Math.max(40, maxX - minX);
  const spanZ = Math.max(40, maxZ - minZ);
  const aspect = Math.max(0.42, Math.max(1, viewportWidth) / Math.max(1, viewportHeight));
  // 상단 툴바·하단 타임라인 여백을 감안해 세로 여백을 조금 더 넉넉히 잡는다.
  const padX = 1.18;
  const padZ = 1.32;
  let halfW = (spanX * padX) / 2;
  let halfH = (spanZ * padZ) / 2;
  if (halfW / halfH > aspect) {
    halfH = halfW / aspect;
  } else {
    halfW = halfH * aspect;
  }
  return { cx, cz, halfW, halfH };
}

/** 패닝 중 OrbitControls 타깃이 단지 외곽 밖이나 지반 아래·과도한 상공으로 벗어나지 않도록 클램프한다. */
export function clampOrbitTarget(
  target: readonly [number, number, number],
  centerX: number,
  centerZ: number,
  maxRadius: number,
  minY: number,
  maxY: number,
): [number, number, number] {
  let dx = target[0] - centerX;
  let dz = target[2] - centerZ;
  const dist = Math.hypot(dx, dz);
  if (maxRadius > 0 && dist > maxRadius) {
    const scale = maxRadius / dist;
    dx *= scale;
    dz *= scale;
  }
  const y = Math.max(minY, Math.min(maxY, target[1]));
  return [centerX + dx, y, centerZ + dz];
}

export type Progress3DShortcutAction = 'close' | 'togglePlay' | 'stepPrev' | 'stepNext' | 'alignNorth';

export interface Progress3DShortcutInput {
  key: string;
  code?: string;
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  targetTag?: string;
  targetType?: string;
  targetFocusVisible?: boolean;
}

/** 3D 모달 키보드 입력을 단축 동작으로 변환한다(조합키·IME 조합·텍스트 입력 중에는 무시). */
export function resolve3DShortcutAction(input: Progress3DShortcutInput): Progress3DShortcutAction | null {
  if (input.isComposing || input.ctrlKey || input.metaKey || input.altKey) return null;
  if (input.key === 'Escape') return 'close';

  const tag = (input.targetTag || '').toUpperCase();
  const type = (input.targetType || '').toLowerCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && type !== 'range')) {
    return null;
  }

  if (input.code === 'Space' || input.key === ' ') {
    if (input.repeat) return null;
    // 키보드 Tab(:focus-visible)으로 버튼에 포커스가 있을 때만 브라우저 기본 버튼 클릭에 Space를 양보한다.
    if (tag === 'BUTTON' && input.targetFocusVisible) return null;
    return 'togglePlay';
  }
  if (input.key === 'ArrowLeft') return 'stepPrev';
  if (input.key === 'ArrowRight') return 'stepNext';
  if (input.code === 'KeyN' || input.key === 'n' || input.key === 'N') {
    if (input.repeat) return null;
    return 'alignNorth';
  }
  return null;
}

/** 카메라 거리·단지 폭·테마에 맞춰 건물 본체가 안개에 가리지 않는 선형 안개(near, far) 범위를 계산한다. */
export function compute3DFogRange(
  camDist: number,
  span: number,
  dark: boolean,
): { near: number; far: number } {
  const safeDist = Number.isFinite(camDist) ? Math.max(80, camDist) : 240;
  const safeSpan = Number.isFinite(span) ? Math.max(40, span) : 120;
  const baseNear = Math.max(safeDist + safeSpan * 0.65, safeSpan * 2.2);
  const near = Math.round(baseNear * (dark ? 1.0 : 1.15));
  const far = Math.round(Math.max(near * 2.3, near + safeSpan * 2.8));
  return { near, far };
}

/** 지하 투시 해제 시 카메라·타깃이 지면 아래에 머물러 있으면 방위와 거리를 유지한 채 지상 시점으로 보정한다. */
export function computeXrayExitPose(
  camPos: readonly [number, number, number],
  target: readonly [number, number, number],
  defaultMaxPolarAngle: number,
  minCamY = 4,
): CameraPose3D | null {
  const dx = camPos[0] - target[0];
  const dy = camPos[1] - target[1];
  const dz = camPos[2] - target[2];
  const dist = Math.hypot(dx, dy, dz);
  const nextTargetY = Math.max(0, target[1]);
  const minDy = Math.max(minCamY - nextTargetY, dist * Math.cos(defaultMaxPolarAngle));

  if (target[1] >= 0 && camPos[1] >= nextTargetY + minDy - 1e-3) {
    return null;
  }

  const safeDist = Math.max(dist, minDy + 0.1);
  const nextDy = Math.min(safeDist, Math.max(minDy, dy));
  const nextHoriz = Math.sqrt(Math.max(0, safeDist * safeDist - nextDy * nextDy));
  const horiz = Math.hypot(dx, dz);
  const ux = horiz > 1e-6 ? dx / horiz : 0;
  const uz = horiz > 1e-6 ? dz / horiz : 1;

  return {
    pos: [target[0] + ux * nextHoriz, nextTargetY + nextDy, target[2] + uz * nextHoriz],
    target: [target[0], nextTargetY, target[2]],
  };
}

export interface TouchTapGestureInput {
  dx: number;
  dy: number;
  durationMs: number;
  hadMultiTouch: boolean;
  maxDistance?: number;
  maxDurationMs?: number;
}

/** 단일 터치가 드래그·핀치가 아닌 짧은 탭 제스처인지 판별한다. */
export function isTouchTapGesture(input: TouchTapGestureInput): boolean {
  const maxDist = input.maxDistance ?? 8;
  const maxDur = input.maxDurationMs ?? 400;
  return !input.hadMultiTouch
    && Number.isFinite(input.dx)
    && Number.isFinite(input.dy)
    && Math.hypot(input.dx, input.dy) < maxDist
    && input.durationMs >= 0
    && input.durationMs <= maxDur;
}

export interface BuildingFocusPoseInput {
  cx: number;
  cz: number;
  width: number;
  depth: number;
  height: number;
  camPos: readonly [number, number, number];
  target: readonly [number, number, number];
  viewW: number;
  viewH: number;
  maxDistance: number;
}

/** 특정 동 라벨 클릭 시 현재 수평 방위각을 유지한 채 해당 동을 확대 포커스하는 카메라 포즈를 산출한다. */
export function computeBuildingFocusPose(input: BuildingFocusPoseInput): CameraPose3D {
  const safeHeight = Number.isFinite(input.height) && input.height > 0 ? input.height : 12;
  const targetY = Math.max(8, Math.min(safeHeight * 0.48, safeHeight - 4));
  const bldSpan = Math.max(20, input.width, input.depth);
  const portraitScale = computePortraitCameraScale(input.viewW, input.viewH);
  const rawDist = Math.max(68, bldSpan * 2.5, safeHeight * 1.95) * portraitScale;
  const dist = Math.min(Math.max(68, input.maxDistance), rawDist);

  const dx = input.camPos[0] - input.target[0];
  const dz = input.camPos[2] - input.target[2];
  const horizLen = Math.hypot(dx, dz);
  const ux = horizLen > 1e-4 ? dx / horizLen : 0.55;
  const uz = horizLen > 1e-4 ? dz / horizLen : 0.835;

  const elevY = Math.max(22, dist * 0.52);
  const horiz = Math.sqrt(Math.max(100, dist * dist - elevY * elevY));

  return {
    pos: [input.cx + ux * horiz, targetY + elevY, input.cz + uz * horiz],
    target: [input.cx, targetY, input.cz],
  };
}
