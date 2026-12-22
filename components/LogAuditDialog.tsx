'use client';

import React, { useMemo, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import type { PouringLog } from '@/lib/types';
import { datePeriod } from '@/lib/log-export';
import { shortDate } from '@/lib/date-only';
import { auditLogs, type AuditCategory, type NamingAuditItem } from '@/lib/log-audit';
import { Modal } from './Modal';
import { askConfirm } from './ConfirmDialog';

interface LogAuditDialogProps {
  siteName: string;
  logs: PouringLog[];
  allLogs: PouringLog[];
  readOnly?: boolean;
  blocked?: boolean;
  onEditLog: (log: PouringLog, column: number) => void;
  onBulkUnify?: (item: NamingAuditItem) => Promise<void>;
  onClose: () => void;
}

type NavKey = 'all' | AuditCategory;

export function LogAuditDialog({
  siteName,
  logs,
  allLogs,
  readOnly = false,
  blocked = false,
  onEditLog,
  onBulkUnify,
  onClose,
}: LogAuditDialogProps): React.ReactElement {
  const [activeNav, setActiveNav] = useState<NavKey>('all');
  const [unifyingId, setUnifyingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const report = useMemo(() => auditLogs(logs, allLogs), [logs, allLogs]);
  const logById = useMemo(() => new Map(logs.map(log => [log.id, log])), [logs]);
  const period = useMemo(() => datePeriod(logs.map(log => log.date)), [logs]);
  const canEdit = !readOnly && !blocked;
  const isBusy = unifyingId !== null;

  const visibleItems = useMemo(() => {
    if (activeNav === 'naming') return [];
    if (activeNav === 'all') return report.items;
    return report.items.filter(item => item.category === activeNav);
  }, [activeNav, report.items]);

  const showNaming = activeNav === 'all' || activeNav === 'naming';
  const visibleNaming = showNaming ? report.namingItems : [];

  const handleClose = (): void => {
    if (isBusy) return;
    onClose();
  };

  const handleUnify = async (item: NamingAuditItem): Promise<void> => {
    if (!onBulkUnify || isBusy || !canEdit) return;
    const confirmed = await askConfirm({
      title: `${item.fieldLabel} 표기 통일`,
      message: `'${item.minor}' ${item.minorCount}건을 '${item.major}'(으)로 변경하시겠습니까?`,
      confirmLabel: '통일',
    });
    if (!confirmed) return;

    setUnifyingId(item.id);
    setError('');
    setNotice('');
    try {
      await onBulkUnify(item);
      setNotice(`${item.fieldLabel} '${item.minor}' ${item.minorCount}건을 '${item.major}'(으)로 통일했습니다.`);
      requestAnimationFrame(() => {
        closeBtnRef.current?.focus();
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : '표기 통일에 실패했습니다.');
    } finally {
      setUnifyingId(null);
    }
  };

  const allTone = report.totalIssueCount === 0
    ? 'is-ok'
    : report.items.some(i => i.severity === 'danger')
      ? 'is-danger'
      : 'is-warn';

  return (
    <Modal onClose={handleClose} labelledBy="log-audit-title">
      <section className="log-audit-dialog">
        <div className="log-audit-head">
          <div className="log-audit-title-wrap">
            <div className="log-audit-title-line">
              <h2 id="log-audit-title">마감 점검</h2>
              <span className={`log-audit-badge ${report.totalIssueCount ? 'is-warn' : 'is-ok'}`}>
                {report.totalIssueCount ? `확인 ${report.totalIssueCount}건` : '이상 없음'}
              </span>
            </div>
            <p className="log-audit-sub">
              {siteName}{period ? ` · ${period}` : ''} · {report.checkedCount}건 검사
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="ui-button log-audit-close"
            onClick={handleClose}
            disabled={isBusy}
            aria-label="닫기"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="log-audit-split">
          <div className="log-audit-nav" role="tablist" aria-label="점검 항목">
            <button
              type="button"
              role="tab"
              aria-selected={activeNav === 'all'}
              className="log-audit-nav-item"
              onClick={() => setActiveNav('all')}
              disabled={isBusy}
            >
              <span>전체</span>
              <span className={`log-audit-nav-count ${allTone}`}>{report.totalIssueCount}</span>
            </button>
            {report.categories.map(cat => (
              <button
                key={cat.key}
                type="button"
                role="tab"
                aria-selected={activeNav === cat.key}
                className="log-audit-nav-item"
                onClick={() => setActiveNav(cat.key)}
                disabled={isBusy}
              >
                <span>{cat.label}</span>
                <span className={`log-audit-nav-count is-${cat.tone}`}>{cat.count}</span>
              </button>
            ))}
          </div>

          <div className="log-audit-main" role="tabpanel">
            {visibleItems.length === 0 && visibleNaming.length === 0 ? (
              <div className="log-audit-empty">
                <span className="log-audit-empty-icon" aria-hidden="true">
                  <Check className="w-4 h-4" />
                </span>
                <p className="log-audit-empty-title">확인할 항목이 없습니다</p>
                <p className="log-audit-empty-meta">검사 대상 {report.checkedCount}건</p>
              </div>
            ) : (
              <>
                {visibleItems.map(item => {
                  const targetLog = logById.get(item.logId);
                  return (
                    <div key={item.id} className="log-audit-item">
                      <div className="log-audit-item-main">
                        <div className="log-audit-item-top">
                          <span className={`log-audit-badge is-${item.severity}`}>{item.typeLabel}</span>
                          <span className="log-audit-item-date">{shortDate(item.date, '.') || item.date}</span>
                          <span className="log-audit-item-loc">{item.location}</span>
                        </div>
                        <div className="log-audit-item-desc">
                          <strong>{item.valueText}</strong>
                          {item.reason && <span>{item.reason}</span>}
                        </div>
                      </div>
                      {canEdit && targetLog && (
                        <button
                          type="button"
                          className="ui-button log-audit-action-btn"
                          disabled={isBusy}
                          onClick={() => onEditLog(targetLog, item.targetColumn)}
                        >
                          수정
                        </button>
                      )}
                    </div>
                  );
                })}

                {visibleNaming.map(item => {
                  const busyThis = unifyingId === item.id;
                  return (
                    <div key={item.id} className="log-audit-item">
                      <div className="log-audit-item-main">
                        <div className="log-audit-item-top">
                          <span className="log-audit-badge is-info">표기 불일치</span>
                          <span className="log-audit-item-loc">{item.fieldLabel}</span>
                          <span className="log-audit-item-date">{item.minorCount}건</span>
                        </div>
                        <div className="log-audit-unify-box">
                          <span className="is-from">{item.minor}</span>
                          <span aria-hidden="true">→</span>
                          <span className="is-to">{item.major}</span>
                          <span className="log-audit-unify-ref">(현장 {item.majorCount}건)</span>
                        </div>
                      </div>
                      {canEdit && onBulkUnify && (
                        <button
                          type="button"
                          className="ui-button ui-primary log-audit-action-btn"
                          disabled={isBusy}
                          onClick={() => void handleUnify(item)}
                        >
                          {busyThis ? '통일 중...' : '일괄 통일'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>

        <div className="log-audit-foot">
          {error ? (
            <span className="log-audit-foot-msg is-error" role="alert">{error}</span>
          ) : (
            <span className={`log-audit-foot-msg${notice ? ' is-ok' : ''}`} role="status">
              {isBusy
                ? '표기 통일 저장 중...'
                : (notice || (logs.length < allLogs.length
                  ? `조회 ${logs.length}건 / 전체 ${allLogs.length}건`
                  : `현장 전체 ${logs.length}건`))}
            </span>
          )}
          <button type="button" className="ui-button" onClick={handleClose} disabled={isBusy}>
            닫기
          </button>
        </div>
      </section>
    </Modal>
  );
}
