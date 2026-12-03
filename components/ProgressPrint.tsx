import React from 'react';
import { ProgressBuilding } from '@/lib/pouring-progress';
import { PRINT_PAGE, progressPrintLayout, splitPrintBuildingName } from '@/lib/progress-print';
import { progressColor } from '@/lib/progress-color';
import { pourDatesLabel } from '@/lib/progress-entries';
import { shortDate } from '@/lib/date-only';

export function ProgressPrint({ buildings, siteName, basis, ink }: {
  buildings: ProgressBuilding[]; siteName: string; basis: string; ink: (color: string) => string;
}) {
  const layout = progressPrintLayout(buildings);
  if (!layout) return null;
  const { groupMeta, floorFactor, effectiveLines, blockWidth, perRow } = layout;
  const blockWidthVw = Number(((blockWidth / PRINT_PAGE.width) * 100).toFixed(3));
  // Sizes are set in page units in CSS so the A4 portrait sheet fills the paper cleanly regardless of print scale.
  return <div className="progress-print-only"><section className="progress-print-sheet" style={{
    '--print-per-row': perRow,
    '--print-groups': groupMeta.length,
    '--print-lines': effectiveLines,
    '--print-floor-em': floorFactor,
    '--print-block-vw': blockWidthVw,
  } as React.CSSProperties}>
    <h2>{siteName} · 동별 타설현황</h2>
    <p>{shortDate(basis)} 기준 · {buildings.length}개 동</p>
    {groupMeta.map((group, index) => (
      <div className="progress-print-row" key={index} style={{ '--print-name-factor': group.nameLineFactor } as React.CSSProperties}>
        {group.blocks.map(({ building: b, stages, topPad, bottomPad, groundIndex }) => {
          const { main, sub } = splitPrintBuildingName(b.name);
          return <table className="progress-print-block" key={b.id}>
            <colgroup><col className="progress-print-floor"/><col/></colgroup>
            <tbody>
              {Array.from({ length: topPad }, (_, i) => <tr key={`pad-top-${i}`} className="is-pad"><th/><td/></tr>)}
              <tr className="is-head-name"><th colSpan={2}>{sub ? <><span className="print-name-main">{main}</span><small className="print-name-sub">{sub}</small></> : main}</th></tr>
              <tr className="is-head-cols"><th>층</th><th>타설일</th></tr>
              {stages.map((s, sIdx) => {
                const record = b.records[s.id], background = progressColor(record);
                return <tr key={s.id} className={sIdx === groundIndex ? 'is-ground' : undefined}>
                  <th>{s.name}</th>
                  <td className={record?.dates && record.dates.length > 1 ? 'is-multi' : undefined} style={background ? { backgroundColor: background, color: ink(background) } : undefined}>{record?.date ? pourDatesLabel(record) : ''}</td>
                </tr>;
              })}
              {Array.from({ length: bottomPad }, (_, i) => <tr key={`pad-bot-${i}`} className="is-pad"><th/><td/></tr>)}
            </tbody>
          </table>;
        })}
      </div>
    ))}
  </section></div>;
}
