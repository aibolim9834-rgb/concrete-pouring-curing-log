import * as THREE from 'three';
import {
  buildPngLegendItems,
  PngLabelSeed,
  PngLegendItem,
  Progress3DTheme,
  resolvePngLabelBoxes,
} from './progress-3d';
import type { BuildingAnchor } from './progress-3d-mesh';

export const PROGRESS_3D_PNG_FONT = '"Pretendard Variable", Pretendard, sans-serif';

export interface Progress3DExportOptions {
  title: string;
  subtitle: string;
  dark: boolean;
  badge?: string;
  badgeIsCad?: boolean;
  usedMonths?: readonly [string, string][];
  basis?: string;
  done?: number;
  total?: number;
  percent?: number;
  topLabel?: string;
  compassDeg?: number;
  hasOsmAttribution?: boolean;
}

export interface RoundedRectContext {
  beginPath: () => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  quadraticCurveTo: (cpx: number, cpy: number, x: number, y: number) => void;
  closePath: () => void;
  roundRect?: (x: number, y: number, w: number, h: number, radii?: number | DOMPointInit | Iterable<number | DOMPointInit>) => void;
}

interface ReportKpiChip {
  label: string;
  value: string;
  accent: boolean;
}

interface HeaderLayoutMetrics {
  headerH: number;
  stacked: boolean;
  padX: number;
  badgeW: number;
  titlePx: number;
  chipKeyPx: number;
  chipValPx: number;
  chipWidths: number[];
  totalChipsW: number;
}

interface FooterLayoutMetrics {
  footerH: number;
  padX: number;
  fontPx: number;
  sw: number;
  itemGap: number;
  rowH: number;
  compassR: number;
  showCompassLabel: boolean;
  rows: { item: PngLegendItem; w: number }[][];
}

/** 3D PNG에 사용할 Pretendard Variable 동적 서브셋 글리프를 백그라운드에서 미리 불러온다. */
export async function preloadProgress3DPngFonts(sampleText: string): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.load !== 'function') {
    return;
  }
  const text = `${sampleText}0123456789./-%|·()동층기준완료최고실측도면자동배치최근타설미착수방위진북N월`;
  try {
    await Promise.all([600, 700, 800].map(w => document.fonts.load(`${w} 16px ${PROGRESS_3D_PNG_FONT}`, text)));
  } catch {
    // 오프라인·폰트 API 미지원 환경에서는 시스템 글꼴 폴백을 허용한다.
  }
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

function fitTextWithEllipsis(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (maxW <= 0 || ctx.measureText(text).width <= maxW + 0.5) return text;
  const ellipsis = '…';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}${ellipsis}`).width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${text.slice(0, lo)}${ellipsis}` : ellipsis;
}

function buildReportKpiChips(options: Progress3DExportOptions): ReportKpiChip[] {
  const chips: ReportKpiChip[] = [];
  if (options.basis) {
    chips.push({ label: '기준일', value: options.basis, accent: false });
  }
  if (typeof options.done === 'number' && typeof options.total === 'number' && typeof options.percent === 'number') {
    chips.push({ label: '완료', value: `${options.done}/${options.total}층 (${options.percent.toFixed(1)}%)`, accent: true });
  }
  if (options.topLabel && options.topLabel !== '-') {
    chips.push({ label: '최고', value: options.topLabel, accent: false });
  }
  if (!chips.length && options.subtitle) {
    chips.push({ label: '', value: options.subtitle, accent: false });
  }
  return chips;
}

function measureHeaderLayout(
  octx: CanvasRenderingContext2D,
  options: Progress3DExportOptions,
  chips: readonly ReportKpiChip[],
  outW: number,
  s: number,
): HeaderLayoutMetrics {
  const padX = 24 * s;
  const titlePx = Math.round(19 * s);
  const badgePx = Math.round(11.5 * s);
  const chipKeyPx = Math.round(11.5 * s);
  const chipValPx = Math.round(13.5 * s);
  const badgeText = options.badge || '';
  let badgeW = 0;
  if (badgeText) {
    octx.font = `700 ${badgePx}px ${PROGRESS_3D_PNG_FONT}`;
    badgeW = Math.ceil(octx.measureText(badgeText).width + 16 * s);
  }
  octx.font = `800 ${titlePx}px ${PROGRESS_3D_PNG_FONT}`;
  const titleW = octx.measureText(options.title).width;
  const leftNeededW = (badgeW > 0 ? badgeW + 12 * s : 0) + titleW;

  const chipWidths = chips.map(chip => {
    let kw = 0;
    if (chip.label) {
      octx.font = `600 ${chipKeyPx}px ${PROGRESS_3D_PNG_FONT}`;
      kw = octx.measureText(chip.label).width + 6 * s;
    }
    octx.font = `800 ${chipValPx}px ${PROGRESS_3D_PNG_FONT}`;
    return Math.ceil(kw + octx.measureText(chip.value).width + 26 * s);
  });
  const chipGap = 8 * s;
  const totalChipsW = chipWidths.reduce((acc, w, idx) => acc + w + (idx > 0 ? chipGap : 0), 0);
  const innerW = Math.max(200 * s, outW - padX * 2);
  const stacked = chips.length > 0 && leftNeededW + totalChipsW + 20 * s > innerW;
  const headerH = Math.round((stacked ? 98 : 68) * s);
  return { headerH, stacked, padX, badgeW, titlePx, chipKeyPx, chipValPx, chipWidths, totalChipsW };
}

function drawReportHeaderBand(
  octx: CanvasRenderingContext2D,
  options: Progress3DExportOptions,
  chips: readonly ReportKpiChip[],
  metrics: HeaderLayoutMetrics,
  outW: number,
  s: number,
): void {
  const { dark } = options;
  const { headerH, stacked, padX, badgeW, titlePx, chipKeyPx, chipValPx, chipWidths } = metrics;
  const badgeText = options.badge || '';
  const badgePx = Math.round(11.5 * s);
  const topRowY = stacked ? 28 * s : headerH * 0.5;

  octx.save();
  octx.fillStyle = dark ? '#161C27' : '#FFFFFF';
  octx.fillRect(0, 0, outW, headerH);
  octx.fillStyle = '#EA580C';
  octx.fillRect(0, 0, 5 * s, headerH);
  octx.strokeStyle = dark ? '#2A3446' : '#DEDBD2';
  octx.lineWidth = 1.4 * s;
  octx.beginPath();
  octx.moveTo(0, headerH - 0.7 * s);
  octx.lineTo(outW, headerH - 0.7 * s);
  octx.stroke();

  let titleX = padX;
  if (badgeText && badgeW > 0) {
    const badgeH = 22 * s;
    octx.fillStyle = options.badgeIsCad ? '#EA580C' : (dark ? '#2B3445' : '#E7E5DF');
    traceRoundedRect(octx, titleX, topRowY - badgeH * 0.5, badgeW, badgeH, 4 * s);
    octx.fill();
    octx.fillStyle = options.badgeIsCad ? '#FFFFFF' : (dark ? '#D4D4D8' : '#3F3F46');
    octx.font = `700 ${badgePx}px ${PROGRESS_3D_PNG_FONT}`;
    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    octx.fillText(badgeText, titleX + badgeW * 0.5, topRowY + 0.5 * s);
    titleX += badgeW + 12 * s;
  }

  const maxTitleW = Math.max(80 * s, (stacked ? outW - padX : outW - padX - metrics.totalChipsW - 18 * s) - titleX);
  octx.textAlign = 'left';
  octx.textBaseline = 'middle';
  octx.fillStyle = dark ? '#F4F4F5' : '#18181B';
  octx.font = `800 ${titlePx}px ${PROGRESS_3D_PNG_FONT}`;
  octx.fillText(fitTextWithEllipsis(octx, options.title, maxTitleW), titleX, topRowY + 0.5 * s);

  const chipH = 34 * s;
  const chipGap = 8 * s;
  const chipCy = stacked ? 70 * s : headerH * 0.5;
  let cx = stacked ? padX : outW - padX - metrics.totalChipsW;
  for (let i = 0; i < chips.length; i++) {
    const chip = chips[i];
    const cw = Math.min(chipWidths[i], outW - padX - cx);
    if (cw < 40 * s) break;
    octx.fillStyle = dark ? '#1F2736' : '#F4F3EE';
    octx.strokeStyle = dark ? '#303C50' : '#E2DFD7';
    octx.lineWidth = 1.1 * s;
    traceRoundedRect(octx, cx, chipCy - chipH * 0.5, cw, chipH, 7 * s);
    octx.fill();
    octx.stroke();

    let tx = cx + 11 * s;
    if (chip.label) {
      octx.fillStyle = dark ? '#94A3B8' : '#6B6E75';
      octx.font = `600 ${chipKeyPx}px ${PROGRESS_3D_PNG_FONT}`;
      octx.fillText(chip.label, tx, chipCy + 0.5 * s);
      tx += octx.measureText(chip.label).width + 6 * s;
    }
    octx.fillStyle = chip.accent ? '#EA580C' : (dark ? '#F4F4F5' : '#18181B');
    octx.font = `800 ${chipValPx}px ${PROGRESS_3D_PNG_FONT}`;
    octx.fillText(fitTextWithEllipsis(octx, chip.value, Math.max(24 * s, cx + cw - 11 * s - tx)), tx, chipCy + 0.5 * s);
    cx += cw + chipGap;
  }
  octx.restore();
}

function collectPngLabelSeeds(
  octx: CanvasRenderingContext2D,
  anchors: readonly BuildingAnchor[],
  camera: THREE.Camera,
  projVec: THREE.Vector3,
  showContext: boolean,
  sceneW: number,
  sceneH: number,
  offsetY: number,
  s: number,
): PngLabelSeed[] {
  const titlePx = Math.round(12.5 * s);
  const subPx = Math.round(11 * s);
  const ctxPx = Math.round(10.5 * s);
  const seeds: PngLabelSeed[] = [];
  for (const a of anchors) {
    if (a.context && !showContext) continue;
    projVec.set(a.x, a.y, a.z).project(camera);
    if (projVec.z > 1) continue;
    const ax = (projVec.x * 0.5 + 0.5) * sceneW;
    const ayRaw = (-projVec.y * 0.5 + 0.5) * sceneH;
    if (ax < -40 * s || ax > sceneW + 40 * s || ayRaw < -40 * s || ayRaw > sceneH + 40 * s) continue;
    const ay = ayRaw + offsetY;
    if (a.context) {
      octx.font = `600 ${ctxPx}px ${PROGRESS_3D_PNG_FONT}`;
      const w = Math.max(50 * s, octx.measureText(a.text).width + 14 * s);
      seeds.push({ text: a.text, sub: '', done: false, context: true, ax, ay, z: projVec.z, bw: w, bh: 21 * s });
    } else {
      octx.font = `800 ${titlePx}px ${PROGRESS_3D_PNG_FONT}`;
      const tw = octx.measureText(a.text).width;
      octx.font = `700 ${subPx}px ${PROGRESS_3D_PNG_FONT}`;
      const sw = octx.measureText(a.sub).width;
      const w = Math.max(76 * s, Math.max(tw, sw) + 18 * s);
      seeds.push({ text: a.text, sub: a.sub, done: a.done, context: false, ax, ay, z: projVec.z, bw: w, bh: 36 * s });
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
  sceneW: number,
  sceneH: number,
  headerH: number,
  s: number,
  dark: boolean,
): void {
  const titlePx = Math.round(12.5 * s);
  const subPx = Math.round(11 * s);
  const ctxPx = Math.round(10.5 * s);
  const seeds = collectPngLabelSeeds(octx, anchors, camera, projVec, showContext, sceneW, sceneH, headerH, s);
  const boxes = resolvePngLabelBoxes(seeds, sceneW, headerH + sceneH, s, headerH + 14 * s, 14 * s);

  octx.save();
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  for (const p of boxes) {
    const x = p.bx - p.bw * 0.5;
    const y = p.by - p.bh;
    octx.strokeStyle = p.context
      ? (dark ? 'rgba(148,163,184,0.32)' : 'rgba(100,116,139,0.32)')
      : (dark ? 'rgba(234,88,12,0.72)' : 'rgba(24,24,27,0.42)');
    octx.lineWidth = 1.25 * s;
    octx.beginPath();
    octx.moveTo(p.ax, p.ay);
    octx.lineTo(p.bx, p.by);
    octx.stroke();

    if (p.context) {
      octx.fillStyle = dark ? 'rgba(20,25,34,0.74)' : 'rgba(255,255,255,0.78)';
      traceRoundedRect(octx, x, y, p.bw, p.bh, 5 * s);
      octx.fill();
    } else {
      octx.fillStyle = p.done ? '#22C55E' : '#EA580C';
      octx.beginPath();
      octx.arc(p.ax, p.ay, 2.8 * s, 0, Math.PI * 2);
      octx.fill();

      octx.save();
      octx.shadowColor = dark ? 'rgba(0,0,0,0.42)' : 'rgba(24,24,27,0.12)';
      octx.shadowBlur = 10 * s;
      octx.shadowOffsetY = 3 * s;
      octx.fillStyle = dark ? 'rgba(18,23,32,0.94)' : 'rgba(255,255,255,0.96)';
      traceRoundedRect(octx, x, y, p.bw, p.bh, 7 * s);
      octx.fill();
      octx.restore();
    }

    octx.strokeStyle = p.context
      ? (dark ? '#334155' : '#CFCBC0')
      : (p.done ? '#22C55E' : (dark ? '#EA580C' : '#27272A'));
    octx.lineWidth = (p.context ? 1.0 : 1.4) * s;
    traceRoundedRect(octx, x, y, p.bw, p.bh, (p.context ? 5 : 7) * s);
    octx.stroke();

    if (p.context) {
      octx.fillStyle = dark ? '#94A3B8' : '#71717A';
      octx.font = `600 ${ctxPx}px ${PROGRESS_3D_PNG_FONT}`;
      octx.fillText(p.text, p.bx, y + p.bh * 0.5 + 0.5 * s);
    } else {
      octx.fillStyle = dark ? '#F4F4F5' : '#18181B';
      octx.font = `800 ${titlePx}px ${PROGRESS_3D_PNG_FONT}`;
      octx.fillText(p.text, p.bx, y + p.bh * 0.34);
      octx.fillStyle = p.done ? (dark ? '#4ADE80' : '#15803D') : '#EA580C';
      octx.font = `700 ${subPx}px ${PROGRESS_3D_PNG_FONT}`;
      octx.fillText(p.sub, p.bx, y + p.bh * 0.72);
    }
  }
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
    const w = sw + 5.5 * s + octx.measureText(item.label).width;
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

function measureFooterLayout(
  octx: CanvasRenderingContext2D,
  items: readonly PngLegendItem[],
  outW: number,
  s: number,
): FooterLayoutMetrics {
  const padX = 24 * s;
  const fontPx = Math.round(12 * s);
  const sw = 11 * s;
  const itemGap = 14 * s;
  const rowH = 24 * s;
  const compassR = 17 * s;
  const showCompassLabel = outW >= 540 * s;
  const compassReserve = compassR * 2 + (showCompassLabel ? 92 * s : 16 * s);
  const maxLegendW = Math.max(120 * s, outW - padX * 2 - compassReserve);
  octx.font = `700 ${fontPx}px ${PROGRESS_3D_PNG_FONT}`;
  const rows = items.length ? packPngLegendRows(octx, items, sw, itemGap, maxLegendW, s) : [];
  const footerH = Math.max(Math.round(48 * s), Math.round(rows.length * rowH + 16 * s));
  return { footerH, padX, fontPx, sw, itemGap, rowH, compassR, showCompassLabel, rows };
}

function drawReportCompass(
  octx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  deg: number,
  dark: boolean,
): void {
  octx.save();
  octx.translate(cx, cy);
  octx.fillStyle = dark ? '#1F2736' : '#FAF9F5';
  octx.strokeStyle = dark ? '#334155' : '#D6D3C9';
  octx.lineWidth = Math.max(1, r * 0.06);
  octx.beginPath();
  octx.arc(0, 0, r, 0, Math.PI * 2);
  octx.fill();
  octx.stroke();

  octx.rotate((deg * Math.PI) / 180);
  octx.strokeStyle = dark ? 'rgba(244,244,245,0.18)' : 'rgba(24,24,27,0.16)';
  octx.lineWidth = Math.max(0.8, r * 0.05);
  octx.beginPath();
  octx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
  octx.stroke();

  octx.fillStyle = '#EA580C';
  octx.beginPath();
  octx.moveTo(0, -r * 0.46);
  octx.lineTo(r * 0.18, 0);
  octx.lineTo(0, -r * 0.09);
  octx.lineTo(-r * 0.18, 0);
  octx.closePath();
  octx.fill();

  octx.fillStyle = dark ? 'rgba(244,244,245,0.34)' : 'rgba(24,24,27,0.28)';
  octx.beginPath();
  octx.moveTo(0, r * 0.54);
  octx.lineTo(r * 0.18, 0);
  octx.lineTo(0, r * 0.10);
  octx.lineTo(-r * 0.18, 0);
  octx.closePath();
  octx.fill();

  octx.fillStyle = '#EA580C';
  octx.font = `800 ${Math.round(r * 0.36)}px ${PROGRESS_3D_PNG_FONT}`;
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  octx.fillText('N', 0, -r * 0.65);
  octx.restore();
}

function drawReportFooterBand(
  octx: CanvasRenderingContext2D,
  metrics: FooterLayoutMetrics,
  dark: boolean,
  compassDeg: number,
  outW: number,
  fy: number,
  s: number,
): void {
  const { footerH, padX, fontPx, sw, itemGap, rowH, compassR, showCompassLabel, rows } = metrics;
  octx.save();
  octx.fillStyle = dark ? '#161C27' : '#FFFFFF';
  octx.fillRect(0, fy, outW, footerH);
  octx.strokeStyle = dark ? '#2A3446' : '#DEDBD2';
  octx.lineWidth = 1.4 * s;
  octx.beginPath();
  octx.moveTo(0, fy + 0.7 * s);
  octx.lineTo(outW, fy + 0.7 * s);
  octx.stroke();

  octx.font = `700 ${fontPx}px ${PROGRESS_3D_PNG_FONT}`;
  octx.textAlign = 'left';
  octx.textBaseline = 'middle';
  const rowsTop = fy + (footerH - rows.length * rowH) * 0.5;
  rows.forEach((row, rIdx) => {
    let cx = padX;
    const cy = rowsTop + rowH * (rIdx + 0.5);
    for (const entry of row) {
      octx.fillStyle = entry.item.glass ? (dark ? 'rgba(148,163,184,0.22)' : 'rgba(100,116,139,0.16)') : entry.item.color;
      octx.strokeStyle = entry.item.glass ? (dark ? '#94A3B8' : '#71717A') : (dark ? 'rgba(255,255,255,0.22)' : 'rgba(24,24,27,0.18)');
      octx.lineWidth = 1.1 * s;
      traceRoundedRect(octx, cx, cy - sw * 0.5, sw, sw, 2.5 * s);
      octx.fill();
      octx.stroke();
      octx.fillStyle = dark ? '#E4E4E7' : '#27272A';
      octx.fillText(entry.item.label, cx + sw + 5.5 * s, cy + 0.5 * s);
      cx += entry.w + itemGap;
    }
  });

  const compCx = outW - padX - compassR;
  const compCy = fy + footerH * 0.5;
  drawReportCompass(octx, compCx, compCy, compassR, compassDeg, dark);
  if (showCompassLabel) {
    octx.textAlign = 'right';
    octx.textBaseline = 'middle';
    octx.fillStyle = dark ? '#94A3B8' : '#6B6E75';
    octx.font = `700 ${Math.round(11.5 * s)}px ${PROGRESS_3D_PNG_FONT}`;
    octx.fillText('방위 (진북 N)', compCx - compassR - 8 * s, compCy + 0.5 * s);
  }
  octx.restore();
}

/** WebGL 캔버스에 상하단 보고서 밴드(제목·KPI·범례·나침반)와 동 라벨을 동기 합성해 PNG data URL로 반환한다. */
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
    const sceneW = srcCanvas.width;
    const sceneH = srcCanvas.height;
    const out = document.createElement('canvas');
    const measureCtx = out.getContext('2d');
    if (measureCtx) {
      const s = Math.max(0.72, sceneW / 1400);
      const chips = buildReportKpiChips(options);
      const header = measureHeaderLayout(measureCtx, options, chips, sceneW, s);
      const legendItems = buildPngLegendItems(theme, options.usedMonths ?? []);
      const footer = measureFooterLayout(measureCtx, legendItems, sceneW, s);

      out.width = sceneW;
      out.height = header.headerH + sceneH + footer.footerH;
      const octx = out.getContext('2d');
      if (octx) {
        octx.drawImage(srcCanvas, 0, header.headerH);
        if (showLabels) {
          drawPngDongLabels(octx, anchors, camera, projVec, showContext, sceneW, sceneH, header.headerH, s, options.dark);
        }
        drawReportHeaderBand(octx, options, chips, header, sceneW, s);
        if (options.hasOsmAttribution) {
          octx.save();
          octx.textAlign = 'left';
          octx.textBaseline = 'bottom';
          octx.font = `500 ${Math.round(10.5 * s)}px ${PROGRESS_3D_PNG_FONT}`;
          octx.fillStyle = options.dark ? 'rgba(148,163,184,0.62)' : 'rgba(63,63,70,0.58)';
          octx.fillText('© OpenStreetMap', 14 * s, header.headerH + sceneH - 10 * s);
          octx.restore();
        }
        drawReportFooterBand(octx, footer, options.dark, options.compassDeg ?? 0, sceneW, header.headerH + sceneH, s);
        return out.toDataURL('image/png');
      }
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
