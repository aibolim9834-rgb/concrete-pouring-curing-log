'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import type { PouringLog } from '@/lib/types';
import { datePeriod } from '@/lib/log-export';
import {
  filterLogsByMonth,
  formatMonthLabel,
  formatVolumeSummaryText,
  summarizeLogVolumes,
  summaryRowsForTab,
  type VolumeSummary,
  type VolumeSummaryRow,
  type VolumeSummaryTab,
} from '@/lib/volume-summary';
import { Modal } from './Modal';

interface VolumeSummaryDialogProps {
  siteName: string;
  logs: PouringLog[];
  onExportExcel?: (targetLogs?: PouringLog[], periodSuffix?: string) => void;
  onClose: () => void;
}

const TABS: { key: VolumeSummaryTab; label: string; shortLabel: string; copyLabel: string }[] = [
  { key: 'month', label: '월별', shortLabel: '월별', copyLabel: '월별' },
  { key: 'pair', label: '레미콘사 × 강도별', shortLabel: '업체×강도', copyLabel: '업체×강도' },
  { key: 'company', label: '레미콘사별', shortLabel: '업체별', copyLabel: '업체별' },
  { key: 'strength', label: '타설강도별', shortLabel: '강도별', copyLabel: '강도별' },
  { key: 'member', label: '부위별', shortLabel: '부위별', copyLabel: '부위별' },
];

function firstColHeader(tab: VolumeSummaryTab): string {
  if (tab === 'month') return '년월';
  if (tab === 'pair' || tab === 'company') return '레미콘사';
  if (tab === 'strength') return '타설강도';
  return '부위';
}

interface SummaryTableProps {
  tab: VolumeSummaryTab;
  summary: VolumeSummary;
  rows: VolumeSummaryRow[];
  canDrillMonth: boolean;
  onDrillMonth: (ym: string) => void;
}

function SummaryTable({ tab, summary, rows, canDrillMonth, onDrillMonth }: SummaryTableProps): React.ReactElement {
  const isPair = tab === 'pair';
  const isMonth = tab === 'month';

  return (
    <div className="volume-summary-table-wrap">
      <table className="volume-summary-table">
        <thead>
          <tr>
            <th>{firstColHeader(tab)}</th>
            {isPair && (
              <th className="is-center">
                <span className="volume-label-pc">타설강도</span>
                <span className="volume-label-mob">강도</span>
              </th>
            )}
            <th className="is-num">건수</th>
            <th className="is-num">
              <span className="volume-label-pc">타설물량(m³)</span>
              <span className="volume-label-mob">물량(m³)</span>
            </th>
            <th className="is-num">
              <span className="volume-label-pc">레미콘 대수</span>
              <span className="volume-label-mob">대수</span>
            </th>
            <th className="is-num volume-ratio-col">비중</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => {
            const drillable = isMonth && canDrillMonth && !row.isMissing;
            const rowClass = [
              row.isVendorStart ? 'is-vendor-start' : '',
              drillable ? 'is-clickable' : '',
            ].filter(Boolean).join(' ') || undefined;
            const labelNode = drillable ? (
              <button
                type="button"
                className="volume-drill-btn"
                title={`${formatMonthLabel(row.key)} 레미콘사·강도별 집계 보기`}
                onClick={() => onDrillMonth(row.key)}
              >
                <span className="volume-label-pc">{formatMonthLabel(row.key)}</span>
                <span className="volume-label-mob">{formatMonthLabel(row.key, true)}</span>
                <span className="volume-drill-arrow" aria-hidden="true">›</span>
              </button>
            ) : isMonth ? (
              <>
                <span className="volume-label-pc">{formatMonthLabel(row.key)}</span>
                <span className="volume-label-mob">{formatMonthLabel(row.key, true)}</span>
              </>
            ) : (
              <span className={row.isMissing ? 'is-muted' : undefined}>{row.label}</span>
            );

            return (
              <tr key={row.key} className={rowClass}>
                <td className="is-primary-col">{labelNode}</td>
                {isPair && (
                  <td className={`is-center${row.isSubMissing ? ' is-muted' : ''}`}>
                    {row.subLabel ?? '미입력'}
                  </td>
                )}
                <td className="is-num">{row.count}건</td>
                <td className="is-num is-strong">{row.volume.toLocaleString('ko-KR')} m³</td>
                <td className="is-num">{row.trucks.toLocaleString('ko-KR')}대</td>
                <td className="is-num volume-ratio-col">
                  <div className="volume-ratio-cell">
                    <span className="volume-ratio-bar" aria-hidden="true">
                      <i style={{ width: `${Math.min(100, Math.max(0, row.ratio))}%` }} />
                    </span>
                    <span>{row.ratio.toFixed(1)}%</span>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={isPair ? 2 : 1} className="is-center">합계</td>
            <td className="is-num">{summary.count}건</td>
            <td className="is-num">{summary.volume.toLocaleString('ko-KR')} m³</td>
            <td className="is-num">{summary.trucks.toLocaleString('ko-KR')}대</td>
            <td className="is-num volume-ratio-col">{summary.volume > 0 ? '100.0%' : '0.0%'}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export function VolumeSummaryDialog({
  siteName,
  logs,
  onExportExcel,
  onClose,
}: VolumeSummaryDialogProps): React.ReactElement {
  const [tab, setTab] = useState<VolumeSummaryTab>('month');
  const [drillMonth, setDrillMonth] = useState<string>('');
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const scopedLogs = useMemo(() => filterLogsByMonth(logs, drillMonth), [logs, drillMonth]);
  const summary = useMemo(() => summarizeLogVolumes(scopedLogs), [scopedLogs]);
  const rows = useMemo(() => summaryRowsForTab(summary, tab), [summary, tab]);
  const periodLabel = useMemo(
    () => (drillMonth ? formatMonthLabel(drillMonth) : datePeriod(scopedLogs.map(log => log.date))),
    [drillMonth, scopedLogs],
  );
  const activeTabMeta = TABS.find(t => t.key === tab) ?? TABS[0];

  const handleDrillMonth = (ym: string): void => {
    setDrillMonth(ym);
    setTab('pair');
  };

  const handleClearDrill = (): void => {
    setDrillMonth('');
    setTab('month');
  };

  const handleCopy = async (): Promise<void> => {
    const text = formatVolumeSummaryText(siteName, periodLabel, tab, summary);
    try {
      await navigator.clipboard.writeText(text);
      setCopyState('copied');
    } catch {
      setCopyState('error');
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopyState('idle'), 1800);
  };

  const copyLabel = copyState === 'copied'
    ? '복사됨'
    : copyState === 'error'
      ? '복사 실패'
      : `${activeTabMeta.copyLabel} 텍스트 복사`;

  return (
    <Modal onClose={onClose} labelledBy="volume-summary-title">
      <div className="volume-summary-dialog">
        <div className="volume-summary-head">
          <div className="volume-summary-title-wrap">
            <div className="volume-summary-title-line">
              <h2 id="volume-summary-title" className="ui-section-title">물량 집계</h2>
              {drillMonth && (
                <button
                  type="button"
                  className="volume-month-chip"
                  onClick={handleClearDrill}
                  aria-label={`${formatMonthLabel(drillMonth, true)} 필터 해제`}
                >
                  <span>{formatMonthLabel(drillMonth, true)} 필터</span>
                  <span className="volume-month-chip-x" aria-hidden="true">×</span>
                </button>
              )}
            </div>
            <p className="volume-summary-sub">
              {siteName}{periodLabel ? ` · ${periodLabel}` : ''} · {summary.count}건
            </p>
          </div>
          <button type="button" className="ui-button volume-summary-close" aria-label="닫기" onClick={onClose}>
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="volume-summary-body">
          <div className="volume-kpi-strip">
            <div className="volume-kpi-box">
              <span className="volume-kpi-label">조회 건수</span>
              <strong className="volume-kpi-value">{summary.count}건</strong>
            </div>
            <div className="volume-kpi-box">
              <span className="volume-kpi-label">물량 합계</span>
              <strong className="volume-kpi-value is-accent">{summary.volume.toLocaleString('ko-KR')} m³</strong>
            </div>
            <div className="volume-kpi-box">
              <span className="volume-kpi-label">레미콘 대수</span>
              <strong className="volume-kpi-value">{summary.trucks.toLocaleString('ko-KR')}대</strong>
            </div>
          </div>

          <div className="volume-summary-tabs" role="tablist" aria-label="집계 기준">
            {TABS.map(item => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={tab === item.key}
                className={`volume-tab-btn${tab === item.key ? ' is-active' : ''}`}
                onClick={() => setTab(item.key)}
              >
                <span className="volume-label-pc">{item.label}</span>
                <span className="volume-label-mob">{item.shortLabel}</span>
              </button>
            ))}
          </div>

          {rows.length > 0 ? (
            <SummaryTable
              tab={tab}
              summary={summary}
              rows={rows}
              canDrillMonth={!drillMonth}
              onDrillMonth={handleDrillMonth}
            />
          ) : (
            <p className="volume-summary-empty">조회된 일지가 없습니다.</p>
          )}
        </div>

        <div className="volume-summary-foot">
          <span className="volume-summary-note">대수 = 행별 6m³ 올림 합산</span>
          <div className="volume-summary-actions">
            <button
              type="button"
              className={`ui-button volume-copy-btn${copyState === 'copied' ? ' is-copied' : ''}`}
              disabled={!rows.length}
              onClick={() => void handleCopy()}
            >
              {copyState === 'copied' ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{copyLabel}</span>
            </button>
            {onExportExcel && (
              <button
                type="button"
                className="ui-button ui-primary page-output-button"
                disabled={!scopedLogs.length}
                onClick={() => onExportExcel(scopedLogs, drillMonth || undefined)}
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>엑셀 내려받기</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
