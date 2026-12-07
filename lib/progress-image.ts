import { buildingLabel, ProgressBuilding } from './pouring-progress';
import { PRINT_PAGE, progressPrintLayout, splitPrintBuildingName } from './progress-print';
import { progressColor } from './progress-color';
import { pourDatesLabel } from './progress-entries';
import { shortDate } from './date-only';

// The JPG is always the A4 portrait 타설현황 sheet (10mm margins, 190 x 277mm), matching ProgressPrint.tsx.
// 3 pixels per CSS px is about 290 dpi.
const MM = 96 / 25.4, MARGIN = 10 * MM, PAGE_W = 210 * MM, PAGE_H = 297 * MM, SCALE = 3;
const FONT = '"Pretendard Variable", Pretendard, sans-serif';
const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

// HTML5 Canvas는 CSS tabular-nums를 지원하지 않으므로 숫자(0~9)에 동일한 칸 폭을 적용해 날짜 자릿수와 점(.)을 세로로 정렬한다.
export function layoutTabularText(
  text: string,
  measure: (sample: string) => number,
): { totalWidth: number; glyphs: { char: string; centerOffset: number }[] } {
  if (!text) return { totalWidth: 0, glyphs: [] };
  const digitWidth = Math.max(...DIGITS.map(d => measure(d)));
  const glyphs: { char: string; centerOffset: number }[] = [];
  let cursor = 0;
  for (const char of text) {
    const slotWidth = char >= '0' && char <= '9' ? digitWidth : measure(char);
    glyphs.push({ char, centerOffset: cursor + slotWidth / 2 });
    cursor += slotWidth;
  }
  return { totalWidth: cursor, glyphs };
}

// Breaks text where the printed table does: at spaces, and inside a word only when the word alone is too wide.
function wrap(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  measureWidth: (value: string) => number = value => ctx.measureText(value).width,
): string[] {
  const lines: string[] = [];
  for (const word of text.split(' ').filter(Boolean)) {
    const last = lines[lines.length - 1];
    if (last && measureWidth(`${last} ${word}`) <= width) { lines[lines.length - 1] = `${last} ${word}`; continue; }
    let rest = word;
    while (rest.length > 1 && measureWidth(rest) > width) {
      let cut = rest.length - 1;
      while (cut > 1 && measureWidth(rest.slice(0, cut)) > width) cut--;
      lines.push(rest.slice(0, cut)); rest = rest.slice(cut);
    }
    lines.push(rest);
  }
  return lines.length ? lines : [''];
}

export async function progressImage(buildings: ProgressBuilding[], siteName: string, basis: string, ink: (color: string) => string): Promise<Blob> {
  const layout = progressPrintLayout(buildings);
  if (!layout) throw new Error('JPG로 저장할 동이 없습니다.');
  const { groupMeta, floorFactor, effectiveLines, blockWidth: layoutBlockW } = layout;
  const title = `${siteName} · 동별 타설현황`, subtitle = `${shortDate(basis)} 기준 · ${buildings.length}개 동`;
  // Pretendard is split by character range, so the characters on the sheet are fetched before drawing.
  const text = [title, subtitle, '층타설일', ...buildings.flatMap(b => [buildingLabel(b.name), ...b.stages.map(s => s.name), ...Object.values(b.records).map(pourDatesLabel)])].join('');
  await Promise.all([400, 600, 700].map(weight => document.fonts.load(`${weight} 16px ${FONT}`, text)));

  const W = PAGE_W - 2 * MARGIN, H = PAGE_H - 2 * MARGIN, vw = W / 100, vh = H / 100;
  const colGap = 1.4 * vw, rowGap = 1.25 * vw, titleY = 5.4 * vw;
  const row = Math.min(24, (98.5 * vh - titleY - (groupMeta.length - 1) * rowGap) / effectiveLines);
  const blockWidth = (layoutBlockW / PRINT_PAGE.width) * W;
  const font = Math.min(1.81 * vw, row * 0.66, (blockWidth - 1.35 * vw) / (floorFactor + 4.8));
  const floorWidth = floorFactor * font + 0.8 * vw, dateWidth = blockWidth - floorWidth;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(PAGE_W * SCALE); canvas.height = Math.round(PAGE_H * SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('이 브라우저에서는 이미지를 만들 수 없습니다.');
  const setFont = (weight: number, size: number): void => { ctx.font = `${weight} ${size}px ${FONT}`; };
  const charWidths = new Map<string, number>();
  const measureChar = (weight: number, size: number, sample: string): number => {
    const key = `${weight}:${size}:${sample}`;
    const cached = charWidths.get(key);
    if (cached !== undefined) return cached;
    const width = ctx.measureText(sample).width;
    charWidths.set(key, width);
    return width;
  };
  const drawTabularLine = (line: string, x: number, centerY: number, w: number, weight: number, size: number): void => {
    const { totalWidth, glyphs } = layoutTabularText(line, sample => measureChar(weight, size, sample));
    if (!glyphs.length) return;
    const maxW = Math.max(1, w - 4);
    const scaleX = totalWidth > maxW ? maxW / totalWidth : 1;
    const startX = x + (w - totalWidth * scaleX) / 2;
    for (const glyph of glyphs) ctx.fillText(glyph.char, startX + glyph.centerOffset * scaleX, centerY);
  };
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, PAGE_W, PAGE_H); // JPG has no transparency
  ctx.translate(MARGIN, MARGIN);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  setFont(700, 2.05 * vw); ctx.fillStyle = '#111'; ctx.fillText(title, W / 2, 1.35 * vw, W);
  setFont(400, 1.35 * vw); ctx.fillStyle = '#333'; ctx.fillText(subtitle, W / 2, 3.85 * vw, W);
  let y = titleY;

  // A table cell: 1px #7b8780 border, 2px side padding, text centered and cut at the cell edge.
  const cell = (x: number, top: number, w: number, h: number, background: string | undefined, color: string, weight: number, textLines: string[], size: number, lineHeight: number, tabular = false): void => {
    if (background) { ctx.fillStyle = background; ctx.fillRect(x, top, w, h); }
    ctx.strokeStyle = '#7b8780'; ctx.lineWidth = 1; ctx.strokeRect(x, top, w, h);
    ctx.save(); ctx.beginPath(); ctx.rect(x + 2, top, w - 4, h); ctx.clip();
    setFont(weight, size); ctx.fillStyle = color;
    textLines.forEach((line, i) => {
      const centerY = top + h / 2 + (i - (textLines.length - 1) / 2) * lineHeight;
      if (tabular) drawTabularLine(line, x, centerY, w, weight, size);
      else ctx.fillText(line, x + w / 2, centerY);
    });
    ctx.restore();
  };

  const drawBuildingHeader = (x: number, top: number, w: number, h: number, rawName: string) => {
    ctx.fillStyle = '#e8efea'; ctx.fillRect(x, top, w, h);
    ctx.strokeStyle = '#7b8780'; ctx.lineWidth = 1; ctx.strokeRect(x, top, w, h);
    const { main, sub } = splitPrintBuildingName(rawName);
    ctx.save(); ctx.beginPath(); ctx.rect(x + 2, top, w - 4, h); ctx.clip();
    if (sub) {
      const mainSize = Math.min(font, h * 0.44);
      const subSize = Math.max(6, Math.min(font * 0.78, h * 0.34));
      setFont(700, mainSize); ctx.fillStyle = '#111'; ctx.fillText(main, x + w / 2, top + h * 0.34, w - 4);
      setFont(500, subSize); ctx.fillStyle = '#46544a'; ctx.fillText(sub, x + w / 2, top + h * 0.73, w - 4);
    } else {
      setFont(700, font); ctx.fillStyle = '#111';
      const lines = wrap(ctx, main, w - 4);
      lines.forEach((line, i) => ctx.fillText(line, x + w / 2, top + h / 2 + (i - (lines.length - 1) / 2) * (font * 1.15)));
    }
    ctx.restore();
  };

  for (const group of groupMeta) {
    const nameHeight = group.nameLineFactor * row;
    const totalGroupW = group.blocks.length * blockWidth + (group.blocks.length - 1) * colGap;
    const startX = Math.max(0, (W - totalGroupW) / 2);

    group.blocks.forEach(({ building, stages, topPad, groundIndex }, index) => {
      const x = startX + index * (blockWidth + colGap);
      // Shorter buildings drop their headers right above their own highest stage so 1F and 버림 line up.
      const headerY = y + topPad * row;
      drawBuildingHeader(x, headerY, blockWidth, nameHeight, building.name);
      cell(x, headerY + nameHeight, floorWidth, row, '#e8efea', '#111', 700, ['층'], font, row);
      cell(x + floorWidth, headerY + nameHeight, dateWidth, row, '#e8efea', '#111', 700, ['타설일'], font, row);

      let top = headerY + nameHeight + row;
      stages.forEach((stage, sIdx) => {
        const record = building.records[stage.id], background = progressColor(record), color = background ? ink(background) : '#111';
        const label = record?.date ? pourDatesLabel(record) : '';
        // 숫자가 포함된 층 이름(1F~44F, B1F~B4F, PH1 등)도 날짜와 동일하게 고정폭 숫자로 정렬한다.
        cell(x, top, floorWidth, row, '#f1f4f1', '#111', 600, [stage.name], font, row, /\d/.test(stage.name));
        // Several pour dates (25.09.26, 10.10) take two half-height lines inside the same row.
        if (record?.dates && record.dates.length > 1) {
          const half = Math.max(5.5, (row - 2) / 2), size = Math.min(font * 0.92, half);
          setFont(600, size);
          const lines = wrap(ctx, label, dateWidth - 4, value => layoutTabularText(value, s => measureChar(600, size, s)).totalWidth);
          cell(x + floorWidth, top, dateWidth, row, background, color, 600, lines, size, half, true);
        } else cell(x + floorWidth, top, dateWidth, row, background, color, 600, [label], font, row, true);
        if (sIdx === groundIndex) {
          ctx.save();
          ctx.strokeStyle = '#1b3824'; ctx.lineWidth = 2.2;
          ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x + blockWidth, top); ctx.stroke();
          ctx.restore();
        }
        top += row;
      });
    });
    y += nameHeight + (group.height + 1) * row + rowGap;
  }
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('JPG 이미지를 만들지 못했습니다.')), 'image/jpeg', 0.92));
}
