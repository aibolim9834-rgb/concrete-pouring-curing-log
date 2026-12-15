import * as THREE from 'three';
import {
  buildPngLegendItems,
  PngLabelSeed,
  PngLegendItem,
  Progress3DTheme,
  resolvePngLabelBoxes,
} from './progress-3d';
import type { BuildingAnchor } from './progress-3d-mesh';

export interface Progress3DExportOptions {
  title: string;
  subtitle: string;
  dark: boolean;
  badge?: string;
  badgeIsCad?: boolean;
  usedMonths?: readonly [string, string][];
}

export interface RoundedRectContext {
  beginPath: () => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  quadraticCurveTo: (cpx: number, cpy: number, x: number, y: number) => void;
  closePath: () => void;
  roundRect?: (x: number, y: number, w: number, h: number, radii?: number | DOMPointInit | Iterable<number | DOMPointInit>) => void;
}

/** roundRect 미지원 구형 브라우저·웹뷰에서도 둥근 사각형 경로를 안전하게 그린다. */
export function traceRoundedRect(
  ctx: RoundedRectContext,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w * 0.5, h * 0.5));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function collectPngLabelSeeds(
  octx: CanvasRenderingContext2D,
  anchors: readonly BuildingAnchor[],
  camera: THREE.Camera,
  projVec: THREE.Vector3,
  showContext: boolean,
  outW: number,
  outH: number,
  s: number,
): PngLabelSeed[] {
  const titlePx = Math.round(13 * s);
  const subPx = Math.round(11.5 * s);
  const ctxPx = Math.round(11 * s);
  const seeds: PngLabelSeed[] = [];
  for (const a of anchors) {
    if (a.context && !showContext) continue;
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
}

function drawPngDongLabels(
  octx: CanvasRenderingContext2D,
  anchors: readonly BuildingAnchor[],
  camera: THREE.Camera,
  projVec: THREE.Vector3,
  showContext: boolean,
  outW: number,
  outH: number,
  s: number,
  dark: boolean,
): void {
  const titlePx = Math.round(13 * s);
  const subPx = Math.round(11.5 * s);
  const ctxPx = Math.round(11 * s);
  const seeds = collectPngLabelSeeds(octx, anchors, camera, projVec, showContext, outW, outH, s);
  const boxes = resolvePngLabelBoxes(seeds, outW, outH, s, 16 * s);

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
    traceRoundedRect(octx, x, y, p.bw, p.bh, (p.context ? 5 : 7) * s);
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
}

function drawPngTitleCard(
  octx: CanvasRenderingContext2D,
  options: Progress3DExportOptions,
  outW: number,
  s: number,
): void {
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
  traceRoundedRect(octx, bx, by, boxW, boxH, 10 * s);
  octx.fill();
  octx.stroke();

  let titleX = bx + padX;
  if (badgeText && badgeW > 0) {
    const badgeH = 20 * s;
    const badgeY = by + 13 * s;
    octx.fillStyle = options.badgeIsCad ? '#EA580C' : (dark ? '#2B3445' : '#E7E5DF');
    traceRoundedRect(octx, titleX, badgeY, badgeW, badgeH, 4 * s);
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
}

function packPngLegendRows(
  octx: CanvasRenderingContext2D,
  items: readonly PngLegendItem[],
  sw: number,
  itemGap: number,
  maxInnerW: number,
  s: number,
): { item: PngLegendItem; w: number }[][] {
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
}

function drawPngLegendBar(
  octx: CanvasRenderingContext2D,
  items: readonly PngLegendItem[],
  dark: boolean,
  outW: number,
  outH: number,
  s: number,
): void {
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
  traceRoundedRect(octx, bx, by, boxW, boxH, 8 * s);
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
      traceRoundedRect(octx, cx, cy - sw * 0.5, sw, sw, 2.5 * s);
      octx.fill();
      octx.stroke();
      octx.fillStyle = dark ? '#E4E4E7' : '#27272A';
      octx.fillText(entry.item.label, cx + sw + 6 * s, cy + 0.5 * s);
      cx += entry.w + itemGap;
    }
  });
  octx.restore();
}

/** WebGL 캔버스에 동 라벨·제목·범례를 동기 합성해 PNG data URL로 반환한다(합성 실패 시 원본 캔버스 1차 폴백). */
export function export3DCanvasPng(params: {
  srcCanvas: HTMLCanvasElement;
  anchors: readonly BuildingAnchor[];
  camera: THREE.Camera;
  projVec: THREE.Vector3;
  theme: Progress3DTheme;
  showLabels: boolean;
  showContext: boolean;
  options: Progress3DExportOptions;
}): string | null {
  const { srcCanvas, anchors, camera, projVec, theme, showLabels, showContext, options } = params;
  try {
    const out = document.createElement('canvas');
    out.width = srcCanvas.width;
    out.height = srcCanvas.height;
    const octx = out.getContext('2d');
    if (octx) {
      octx.drawImage(srcCanvas, 0, 0);
      const s = Math.max(0.75, out.width / 1400);
      if (showLabels) {
        drawPngDongLabels(octx, anchors, camera, projVec, showContext, out.width, out.height, s, options.dark);
      }
      drawPngTitleCard(octx, options, out.width, s);
      const legendItems = buildPngLegendItems(theme, options.usedMonths ?? []);
      drawPngLegendBar(octx, legendItems, options.dark, out.width, out.height, s);
      return out.toDataURL('image/png');
    }
  } catch {
    // 2D 오버레이 합성 실패 시 원본 WebGL 캔버스 캡처로 1차 폴백한다.
  }
  try {
    return srcCanvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
