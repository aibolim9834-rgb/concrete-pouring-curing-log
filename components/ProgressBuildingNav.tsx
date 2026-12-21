'use client';

import React, { useEffect, useRef, useState } from 'react';

export interface NavBuilding { id: string; label: string; summary: string }

interface ProgressBuildingNavProps {
  wrapRef: React.RefObject<HTMLDivElement | null>;
  buildings: NavBuilding[];
  activeId?: string;
  selectedId?: string;
  layoutKey?: string;
  onPick?: (id: string) => void;
  onReorder?: (fromId: string, toIndex: number) => void;
  canReorder?: boolean;
}

interface DragState {
  pointerId: number;
  fromIndex: number;
  fromId: string;
  startX: number;
  lastX: number;
  startScrollLeft: number;
  threshold: number;
  active: boolean;
  slot: number | null;
  target: HTMLButtonElement;
}

// Header cells of the comparison table, read from the live layout so both helpers follow column widths as they change.
function tableHeader(wrap: HTMLElement | null) {
  const head = wrap?.querySelector('thead');
  const groups = Array.from(head?.querySelectorAll<HTMLElement>('tr:first-child > th.comparison-building-header') ?? []);
  const leaves = Array.from(head?.querySelectorAll<HTMLElement>('tr:nth-child(2) > th') ?? []);
  return { head, groups, leaves };
}

// Keeps work to one layout read per frame however fast scroll events arrive.
function useFrame(callback: () => void) {
  const frame = useRef(0), latest = useRef(callback);
  useEffect(() => { latest.current = callback; });
  useEffect(() => () => { cancelAnimationFrame(frame.current); frame.current = 0; }, []);
  // One stable function, so listeners attached with it are not re-attached on every render.
  const [run] = useState(() => () => { if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; latest.current(); }); });
  return run;
}

// Two-way scroll sync; each side ignores the echo of the scroll it caused. Returns the cleanup.
function linkScroll(a: HTMLElement, b: HTMLElement) {
  let leader: HTMLElement | null = null;
  const follow = (from: HTMLElement, to: HTMLElement) => () => {
    if (leader && leader !== from) return;
    leader = from; to.scrollLeft = from.scrollLeft;
    requestAnimationFrame(() => { leader = null; });
  };
  const fromA = follow(a, b), fromB = follow(b, a);
  b.scrollLeft = a.scrollLeft;
  a.addEventListener('scroll', fromA, { passive: true }); b.addEventListener('scroll', fromB, { passive: true });
  return () => { a.removeEventListener('scroll', fromA); b.removeEventListener('scroll', fromB); };
}

/** 칩 목록의 레이아웃 중심점(offsetLeft + offsetWidth/2) 기준으로 드롭 삽입 위치를 계산합니다. */
function findDropSlot(box: HTMLElement, clientX: number): number {
  const rect = box.getBoundingClientRect();
  const clamped = Math.max(rect.left, Math.min(rect.right, clientX));
  const x = clamped - rect.left + box.clientLeft + box.scrollLeft;
  const chips = Array.from(box.querySelectorAll<HTMLElement>('.progress-building-chip'));
  for (let i = 0; i < chips.length; i++) {
    if (x < chips[i].offsetLeft + chips[i].offsetWidth / 2) return i;
  }
  return chips.length;
}

/** 드롭 삽입 위치의 세로 마커 좌표를 CSS 변수로 갱신합니다. 제자리 드롭이면 마커를 숨깁니다. */
function updateDropMarker(box: HTMLElement | null, fromIndex: number, slot: number | null): void {
  if (!box) return;
  if (slot === null || slot === fromIndex || slot === fromIndex + 1) {
    box.removeAttribute('data-drop');
    box.style.removeProperty('--drop-x');
    box.style.removeProperty('--drop-y');
    box.style.removeProperty('--drop-h');
    return;
  }
  const chips = Array.from(box.querySelectorAll<HTMLElement>('.progress-building-chip'));
  if (!chips.length) return;
  const prev = slot > 0 ? chips[slot - 1].getBoundingClientRect() : null;
  const next = slot < chips.length ? chips[slot].getBoundingClientRect() : null;
  const refRect = prev ?? next!;
  const x = prev && next ? (prev.right + next.left) / 2 : prev ? prev.right + 3 : next!.left - 3;
  box.setAttribute('data-drop', 'true');
  box.style.setProperty('--drop-x', `${Math.round(x)}px`);
  box.style.setProperty('--drop-y', `${Math.round(refRect.top)}px`);
  box.style.setProperty('--drop-h', `${Math.round(refRect.height)}px`);
}

function setRootDragging(active: boolean): void {
  if (typeof document !== 'undefined' && document.documentElement?.classList) {
    document.documentElement.classList.toggle('is-reordering-buildings', active);
  }
}

// One button per building (the one in focus is marked) and a horizontal scrollbar that moves the table,
// both in the fixed toolbar block so the table can be moved sideways from the top of the screen.
// When canReorder is enabled, dragging a chip (or Alt+ArrowLeft/Right) reorders buildings directly.
export function ProgressBuildingNav({ wrapRef, buildings, activeId, selectedId, layoutKey = '', onPick, onReorder, canReorder = false }: ProgressBuildingNavProps) {
  const [state, setState] = useState({ overflow: false, active: 0, left: 0, width: 0, inner: 0 });
  const [dragUi, setDragUi] = useState<{ from: number; dx: number } | null>(null);
  const chipsRef = useRef<HTMLDivElement>(null), trackRef = useRef<HTMLDivElement>(null);
  const picked = useRef<number | null>(null), settling = useRef(0);
  const dragRef = useRef<DragState | null>(null);
  const scrollRafRef = useRef(0), suppressClickRef = useRef(false);
  const orderKey = buildings.map(b => b.id).join(',');

  const measure = useFrame(() => {
    const wrap = wrapRef.current, holder = trackRef.current?.parentElement, { groups } = tableHeader(wrap);
    if (!wrap || !groups.length) return;
    const from = wrap.scrollLeft, to = wrap.scrollLeft + wrap.clientWidth, middle = (from + to) / 2;
    const onScreen = (g: HTMLElement) => Math.min(to, g.offsetLeft + g.offsetWidth) - Math.max(from, g.offsetLeft) >= g.offsetWidth / 2;
    if (picked.current !== null && performance.now() > settling.current && !(groups[picked.current] && onScreen(groups[picked.current]))) picked.current = null;
    const nearest = groups.reduce((best, g, i) => Math.abs(g.offsetLeft + g.offsetWidth / 2 - middle) < Math.abs(groups[best].offsetLeft + groups[best].offsetWidth / 2 - middle) ? i : best, 0);
    const next = { overflow: wrap.scrollWidth > wrap.clientWidth + 1, active: picked.current ?? nearest,
      left: holder ? Math.round(wrap.getBoundingClientRect().left - holder.getBoundingClientRect().left) : 0, width: wrap.clientWidth, inner: wrap.scrollWidth };
    setState(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
  });

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const observer = new ResizeObserver(measure);
    observer.observe(wrap); const table = wrap.querySelector('table'); if (table) observer.observe(table);
    wrap.addEventListener('scroll', measure, { passive: true }); window.addEventListener('resize', measure);
    measure();
    return () => { observer.disconnect(); wrap.removeEventListener('scroll', measure); window.removeEventListener('resize', measure); };
  }, [wrapRef, orderKey, layoutKey, measure]);

  const showRow = buildings.length > 1;
  const showScroll = !activeId && showRow && state.overflow;
  useEffect(() => { if (showScroll) measure(); }, [showScroll, measure]);
  useEffect(() => {
    const wrap = wrapRef.current, track = trackRef.current;
    return wrap && track && showScroll ? linkScroll(wrap, track) : undefined;
  }, [wrapRef, showScroll]);

  useEffect(() => {
    const box = chipsRef.current, chip = box?.children[state.active] as HTMLElement | undefined;
    if (!box || !chip || dragRef.current) return;
    const a = chip.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (a.left < b.left || a.right > b.right) box.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
  }, [state.active]);

  function stopAutoScroll(): void {
    if (scrollRafRef.current) { cancelAnimationFrame(scrollRafRef.current); scrollRafRef.current = 0; }
  }

  function finishDrag(commitDrop: boolean): void {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    stopAutoScroll();
    setRootDragging(false);
    updateDropMarker(chipsRef.current, drag.fromIndex, null);
    setDragUi(null);
    if (drag.target.hasPointerCapture?.(drag.pointerId)) {
      try { drag.target.releasePointerCapture(drag.pointerId); } catch { /* 이미 해제됨 */ }
    }
    if (drag.active) {
      suppressClickRef.current = true;
      setTimeout(() => { suppressClickRef.current = false; }, 0);
    }
    if (commitDrop && drag.active && drag.slot !== null && drag.slot !== drag.fromIndex && drag.slot !== drag.fromIndex + 1) {
      const toIndex = drag.slot > drag.fromIndex ? drag.slot - 1 : drag.slot;
      onReorder?.(drag.fromId, toIndex);
    }
  }

  function startAutoScroll(): void {
    const box = chipsRef.current;
    if (scrollRafRef.current || !box || box.scrollWidth <= box.clientWidth + 1) return;
    let lastTime = performance.now();
    const step = (now: number) => {
      const drag = dragRef.current, box = chipsRef.current;
      if (!drag || !drag.active || !box) { scrollRafRef.current = 0; return; }
      const dt = Math.min(48, Math.max(0, now - lastTime));
      lastTime = now;
      const rect = box.getBoundingClientRect();
      const zone = Math.min(44, rect.width / 3);
      let speed = 0;
      if (drag.lastX < rect.left + zone) speed = -Math.min(1.5, (rect.left + zone - drag.lastX) / zone);
      else if (drag.lastX > rect.right - zone) speed = Math.min(1.5, (drag.lastX - (rect.right - zone)) / zone);
      if (speed !== 0) {
        const before = box.scrollLeft;
        box.scrollLeft += speed * dt * 0.45;
        if (box.scrollLeft !== before) {
          drag.slot = findDropSlot(box, drag.lastX);
          updateDropMarker(box, drag.fromIndex, drag.slot);
          setDragUi({ from: drag.fromIndex, dx: drag.lastX - drag.startX + (box.scrollLeft - drag.startScrollLeft) });
        }
      }
      scrollRafRef.current = requestAnimationFrame(step);
    };
    scrollRafRef.current = requestAnimationFrame(step);
  }

  const finishDragRef = useRef(finishDrag);
  finishDragRef.current = finishDrag;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragRef.current) {
        e.preventDefault();
        finishDragRef.current(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      stopAutoScroll();
      setRootDragging(false);
    };
  }, []);

  function onChipPointerDown(e: React.PointerEvent<HTMLButtonElement>, b: NavBuilding, i: number): void {
    if (!canReorder || !onReorder || e.button !== 0 || dragRef.current) return;
    const isGrip = Boolean((e.target as Element | null)?.closest('.progress-building-grip'));
    // 터치 기기에서는 그립(⋮⋮)을 잡을 때만 드래그를 시작해 일반 가로 스크롤을 방해하지 않는다.
    if (e.pointerType === 'touch' && !isGrip) return;
    const box = chipsRef.current;
    if (!box) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* 비활성 포인터 ID 예외 방어 */
    }
    // 그립(⋮⋮) 위에서는 3px만 움직여도 바로 잡히고, 동 이름 위에서는 오클릭 방지를 위해 8px 임계값을 둔다.
    dragRef.current = {
      pointerId: e.pointerId, fromIndex: i, fromId: b.id, startX: e.clientX, lastX: e.clientX,
      startScrollLeft: box.scrollLeft, threshold: isGrip ? 3 : 8,
      active: isGrip && e.pointerType === 'touch', slot: null, target: e.currentTarget,
    };
    if (dragRef.current.active) {
      setRootDragging(true);
      setDragUi({ from: i, dx: 0 });
      startAutoScroll();
    }
  }

  function onChipPointerMove(e: React.PointerEvent<HTMLButtonElement>): void {
    const drag = dragRef.current, box = chipsRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !box) return;
    drag.lastX = e.clientX;
    if (!drag.active && Math.abs(e.clientX - drag.startX) >= drag.threshold) {
      drag.active = true;
      setRootDragging(true);
      startAutoScroll();
    }
    if (!drag.active) return;
    drag.slot = findDropSlot(box, e.clientX);
    updateDropMarker(box, drag.fromIndex, drag.slot);
    setDragUi({ from: drag.fromIndex, dx: e.clientX - drag.startX + (box.scrollLeft - drag.startScrollLeft) });
  }

  function onChipKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, b: NavBuilding, i: number): void {
    if (!canReorder || !onReorder || !e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const nextIndex = i + (e.key === 'ArrowLeft' ? -1 : 1);
    if (nextIndex < 0 || nextIndex >= buildings.length) return;
    e.preventDefault();
    onReorder(b.id, nextIndex);
    requestAnimationFrame(() => {
      const btn = chipsRef.current?.querySelector<HTMLButtonElement>(`[data-building-id="${CSS.escape(b.id)}"]`);
      btn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      btn?.focus({ preventScroll: true });
    });
  }

  function goTo(index: number) {
    const wrap = wrapRef.current, { groups } = tableHeader(wrap), group = groups[index];
    if (!wrap || !group) return;
    picked.current = index; settling.current = performance.now() + 1200;
    wrap.scrollTo({ left: group.offsetLeft + group.offsetWidth / 2 - wrap.clientWidth / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    measure();
  }

  if (!showRow) return null;
  const reorderReady = canReorder && Boolean(onReorder);
  const isReordering = dragUi !== null;
  const hasSelected = Boolean(!activeId && selectedId && buildings.some(b => b.id === selectedId));
  return <>
    <div className={isReordering ? 'progress-building-row is-reordering' : 'progress-building-row'} role="group" aria-label={reorderReady ? '동 이동 및 순서 변경' : '동 이동'}>
      <span className="ui-label">동 이동</span>
      <div ref={chipsRef} className="progress-building-chips">{buildings.map((b, i) => {
        const isDragging = dragUi?.from === i;
        const isCurrent = activeId ? b.id === activeId : hasSelected ? b.id === selectedId : state.active === i;
        const isInView = !activeId && hasSelected && state.active === i && b.id !== selectedId;
        return <button type="button" key={b.id} data-building-id={b.id}
          className={isDragging ? 'progress-building-chip is-dragging' : 'progress-building-chip'}
          style={isDragging ? { translate: `${dragUi.dx}px 0` } : undefined}
          aria-current={isCurrent || undefined}
          data-in-view={isInView ? 'true' : undefined}
          title={reorderReady ? `${b.label} · 끌어다 놓거나 Alt+←/→로 순서 변경` : b.label}
          aria-label={activeId ? `${b.label} 보기` : reorderReady ? `${b.label}, 가운데로 이동. 끌어다 놓거나 Alt+화살표로 순서 변경` : `${b.label}, 가운데로 이동`}
          onPointerDown={e => onChipPointerDown(e, b, i)}
          onPointerMove={onChipPointerMove}
          onPointerUp={e => { if (dragRef.current?.pointerId === e.pointerId) finishDrag(true); }}
          onPointerCancel={e => { if (dragRef.current?.pointerId === e.pointerId) finishDrag(false); }}
          onLostPointerCapture={e => { if (dragRef.current?.pointerId === e.pointerId) finishDrag(false); }}
          onKeyDown={e => onChipKeyDown(e, b, i)}
          onClick={() => { if (suppressClickRef.current) return; if (!activeId) goTo(i); onPick?.(b.id); }}>
          {reorderReady && <span className="progress-building-grip" aria-hidden="true">⋮⋮</span>}
          <span>{b.label.replace(/\s*[(（].*$/, '') || b.label}</span>
        </button>;
      })}</div>
      {isReordering && <span className="progress-building-drag-hint" role="status">놓으면 순서 저장 · Esc 취소</span>}
    </div>
    {showScroll && <div ref={trackRef} className="progress-building-scroll" aria-hidden="true" style={{ marginInlineStart: state.left, inlineSize: state.width }}><div style={{ inlineSize: state.inner }}/></div>}
  </>;
}

interface FloatingLayout {
  show: boolean;
  left: number;
  width: number;
  tableWidth: number;
  columns: number[];
  groupHeight: number;
}

/** 플로팅 헤더의 레이아웃 스냅샷을 직렬화 없이 필드 단위로 비교합니다. */
function sameFloatingLayout(a: FloatingLayout | null, b: FloatingLayout): boolean {
  if (!a) return false;
  if (a.show !== b.show || a.left !== b.left || a.width !== b.width || a.tableWidth !== b.tableWidth || a.groupHeight !== b.groupHeight) return false;
  if (a.columns.length !== b.columns.length) return false;
  for (let i = 0; i < a.columns.length; i++) {
    if (a.columns[i] !== b.columns[i]) return false;
  }
  return true;
}

// A copy of the building header that sticks under the toolbar once the real header has scrolled away.
// It scrolls sideways with the table (wheel or drag), without a scrollbar of its own: the toolbar block has one.
export function ProgressFloatingHeader({ wrapRef, buildings, layoutKey = '' }: { wrapRef: React.RefObject<HTMLDivElement | null>; buildings: NavBuilding[]; layoutKey?: string }): React.ReactElement {
  const [layout, setLayout] = useState<FloatingLayout | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null), stripRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLTableSectionElement | null>(null), showRef = useRef<boolean>(false);
  const orderKey = buildings.map(b => b.id).join(',');

  // 열 폭·위치 등 전체 레이아웃 측정은 리사이즈·동 구조 변경·플로팅 헤더 최초 표시 시점에만 실행한다.
  const readGeometry = (): void => {
    const wrap = wrapRef.current, anchor = anchorRef.current, { head, groups, leaves } = tableHeader(wrap);
    if (!wrap || !anchor || !head || !groups.length) return;
    headRef.current = head;
    const anchorRect = anchor.getBoundingClientRect();
    const show = head.getBoundingClientRect().bottom < anchorRect.top + 1;
    const table = wrap.querySelector('table');
    // 동 수가 적어 표가 래퍼보다 좁을 때 오른쪽 빈 공간까지 그림자 막대가 뻗지 않도록 표 실제 폭으로 제한한다.
    const tableWidth = table ? table.offsetWidth : wrap.clientWidth;
    const width = Math.min(wrap.clientWidth, tableWidth);
    const next: FloatingLayout = {
      show,
      left: wrap.getBoundingClientRect().left - anchorRect.left,
      width,
      tableWidth,
      columns: leaves.map(cell => cell.offsetWidth),
      groupHeight: groups[0]?.offsetHeight ?? 0,
    };
    showRef.current = show;
    setLayout(prev => sameFloatingLayout(prev, next) ? prev : next);
  };

  const measureGeometry = useFrame(readGeometry);

  // 세로 스크롤 중에는 표시 임계값(show)만 가볍게 확인하고, 상태가 바뀔 때만 레이아웃을 갱신한다.
  const checkScroll = useFrame(() => {
    const wrap = wrapRef.current, anchor = anchorRef.current;
    if (!wrap || !anchor) return;
    const cachedHead = headRef.current;
    const head = cachedHead && cachedHead.isConnected ? cachedHead : (headRef.current = wrap.querySelector('thead'));
    if (!head) return;
    const show = head.getBoundingClientRect().bottom < anchor.getBoundingClientRect().top + 1;
    if (show === showRef.current) return;
    if (show) {
      readGeometry();
      return;
    }
    showRef.current = false;
    setLayout(prev => (prev && prev.show ? { ...prev, show: false } : prev));
  });

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    headRef.current = null;
    const observer = new ResizeObserver(measureGeometry);
    observer.observe(wrap); const table = wrap.querySelector('table'); if (table) observer.observe(table);
    window.addEventListener('scroll', checkScroll, { passive: true });
    window.addEventListener('resize', measureGeometry);
    measureGeometry();
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', checkScroll);
      window.removeEventListener('resize', measureGeometry);
    };
  }, [wrapRef, orderKey, layoutKey, measureGeometry, checkScroll]);
  // Cells reached with the arrow keys scroll clear of this row too.
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--progress-float-height', layout?.show ? `${stripRef.current?.offsetHeight ?? 0}px` : '0px');
    return () => root.setProperty('--progress-float-height', '0px');
  }, [layout?.show, layout?.groupHeight]);
  useEffect(() => {
    const wrap = wrapRef.current, strip = stripRef.current;
    return wrap && strip && layout?.show ? linkScroll(wrap, strip) : undefined;
  }, [wrapRef, layout?.show]);
  useEffect(() => {
    if (layout?.show && wrapRef.current && stripRef.current) {
      stripRef.current.scrollLeft = wrapRef.current.scrollLeft;
    }
  }, [wrapRef, layout?.show, layout?.width, layout?.tableWidth]);
  const columns = layout?.columns ?? [];
  return <div ref={anchorRef} className="progress-float-anchor print:hidden" aria-hidden="true">
    {layout?.show && columns.length === buildings.length * 4 && <div ref={stripRef} className="progress-float-header" style={{ left: layout.left, width: `min(100%, ${layout.tableWidth}px)` }}>
      <div className="progress-float-grid" style={{ gridTemplateColumns: columns.map(w => `${w}px`).join(' '), gridTemplateRows: `${layout.groupHeight}px auto` }}>
        {buildings.map(b => <div key={b.id} className="progress-float-building"><span>{b.label}</span><small>{b.summary}</small></div>)}
        {buildings.map(b => <React.Fragment key={b.id}><div>층</div><div>예정일</div><div>타설일</div><div className="progress-float-end">차이</div></React.Fragment>)}
      </div>
    </div>}
  </div>;
}
