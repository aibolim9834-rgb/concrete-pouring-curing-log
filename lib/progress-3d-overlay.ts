import * as THREE from 'three';
import { shortDate } from './date-only';
import { compute3DCompassDegrees, diffPourDays } from './progress-3d';
import type { BuildingAnchor, FloorMeshEntry } from './progress-3d-mesh';

export interface DomPinEntry {
  anchor: BuildingAnchor;
  el: HTMLElement;
  subEl: HTMLSpanElement | null;
  lastSub: string;
  lastDone: boolean;
  lastVisible: boolean;
  lastTransform: string;
}

export interface DomTooltipController {
  show: (entry: FloorMeshEntry, x: number, y: number, viewW: number, viewH: number) => void;
  hide: () => void;
}

/** 3D 동 라벨 핀 DOM 노드를 한 번만 생성해 프레임마다 React 리렌더 없이 위치만 갱신한다. */
export function createDomPins(
  container: HTMLElement,
  anchors: readonly BuildingAnchor[],
  onSelectAnchor?: (buildingId: string) => void,
): DomPinEntry[] {
  container.replaceChildren();
  const frag = document.createDocumentFragment();
  const pins: DomPinEntry[] = [];
  for (const anchor of anchors) {
    const interactive = !anchor.context && Boolean(onSelectAnchor);
    const el: HTMLElement = interactive ? document.createElement('button') : document.createElement('div');
    if (el instanceof HTMLButtonElement) {
      el.type = 'button';
      el.setAttribute('aria-label', `${anchor.text} 확대 보기`);
      el.addEventListener('pointerdown', e => { e.stopPropagation(); });
      el.addEventListener('click', e => {
        e.stopPropagation();
        onSelectAnchor?.(anchor.id);
      });
    }
    el.className = `p3d-pin${anchor.context ? ' is-context' : ''}`;
    el.style.left = '0px';
    el.style.top = '0px';
    el.style.display = 'none';
    const b = document.createElement('b');
    b.textContent = anchor.text;
    el.appendChild(b);
    let subEl: HTMLSpanElement | null = null;
    if (!anchor.context) {
      subEl = document.createElement('span');
      subEl.textContent = anchor.sub;
      el.appendChild(subEl);
    }
    frag.appendChild(el);
    pins.push({
      anchor,
      el,
      subEl,
      lastSub: anchor.sub,
      lastDone: anchor.done,
      lastVisible: false,
      lastTransform: '',
    });
  }
  container.appendChild(frag);
  return pins;
}

/** 3D 앵커 좌표를 화면 좌표로 투영해 DOM 핀 위치·표시 상태를 동기화한다. */
export function syncDomPins(
  pins: readonly DomPinEntry[],
  camera: THREE.Camera,
  projVec: THREE.Vector3,
  viewW: number,
  viewH: number,
  showLabels: boolean,
  showContext: boolean,
): void {
  for (const pin of pins) {
    const a = pin.anchor;
    if (!showLabels || (a.context && !showContext)) {
      if (pin.lastVisible) {
        pin.el.style.display = 'none';
        pin.lastVisible = false;
      }
      continue;
    }
    projVec.set(a.x, a.y, a.z).project(camera);
    if (projVec.z > 1) {
      if (pin.lastVisible) {
        pin.el.style.display = 'none';
        pin.lastVisible = false;
      }
      continue;
    }
    if (!pin.lastVisible) {
      pin.el.style.display = '';
      pin.lastVisible = true;
    }
    if (pin.subEl && pin.lastSub !== a.sub) {
      pin.subEl.textContent = a.sub;
      pin.lastSub = a.sub;
    }
    if (pin.lastDone !== a.done) {
      pin.el.classList.toggle('is-done', a.done);
      pin.lastDone = a.done;
    }
    const x = Math.round((projVec.x * 0.5 + 0.5) * viewW * 4) / 4;
    const y = Math.round((-projVec.y * 0.5 + 0.5) * viewH * 4) / 4;
    const tf = `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`;
    if (pin.lastTransform !== tf) {
      pin.el.style.transform = tf;
      pin.lastTransform = tf;
    }
  }
}

/** 3D 호버 툴팁 DOM을 한 번만 구성해 마우스 이동 시 React 리렌더 없이 내용과 transform만 갱신한다. */
export function createDomTooltip(el: HTMLElement): DomTooltipController {
  const makeRow = (label: string): { row: HTMLDivElement; val: HTMLElement } => {
    const row = document.createElement('div');
    row.className = 'p3d-tt-row';
    const key = document.createElement('span');
    key.textContent = label;
    const val = document.createElement('strong');
    row.append(key, val);
    return { row, val };
  };
  const head = document.createElement('div');
  head.className = 'p3d-tt-head';
  const dot = document.createElement('i');
  dot.className = 'p3d-tt-dot';
  const title = document.createElement('span');
  head.append(dot, title);
  const status = makeRow('상태');
  const dateRow = makeRow('타설일');
  const planned = makeRow('예정일');
  const diff = makeRow('예정 대비');
  el.replaceChildren(head, status.row, dateRow.row, planned.row, diff.row);
  el.hidden = true;

  let lastKey = '';
  let lastTransform = '';
  return {
    show(entry, x, y, viewW, viewH) {
      const rec = entry.rec;
      const dateStr = rec?.date || '';
      const plannedStr = rec?.plannedDate || '';
      const color = rec?.color || '#EA580C';
      const simulated = Boolean(rec?.simulated);
      const key = `${entry.item.building.id}:${entry.stage.id}:${entry.poured ? 1 : 0}:${dateStr}:${plannedStr}:${color}:${simulated ? 1 : 0}`;
      if (key !== lastKey) {
        lastKey = key;
        dot.style.background = entry.poured ? color : 'transparent';
        title.textContent = `${entry.item.label} ${entry.stage.name}`;
        status.val.textContent = entry.poured ? (simulated ? '완공 시뮬레이션' : '타설 완료') : '미타설';
        dateRow.val.textContent = entry.poured ? shortDate(dateStr, '.') : '-';
        planned.row.hidden = !plannedStr;
        if (plannedStr) planned.val.textContent = shortDate(plannedStr, '.');
        const diffDays = entry.poured && plannedStr ? diffPourDays(dateStr, plannedStr) : null;
        diff.row.hidden = diffDays === null;
        if (diffDays !== null) {
          diff.val.textContent = diffDays === 0 ? '일치' : diffDays < 0 ? `${Math.abs(diffDays)}일 빠름` : `${diffDays}일 늦음`;
          diff.val.className = diffDays <= 0 ? 'is-fast' : 'is-late';
        }
      }
      const isCompact = viewW <= 760;
      const minTop = isCompact ? 66 : 12;
      const bottomReserve = isCompact ? 195 : 135;
      const left = Math.round(Math.min(Math.max(12, viewW - 205), Math.max(12, x + 14)));
      const top = Math.round(Math.min(Math.max(minTop, viewH - bottomReserve), Math.max(minTop, y - 12)));
      const tf = `translate3d(${left}px,${top}px,0)`;
      if (tf !== lastTransform) {
        el.style.transform = tf;
        lastTransform = tf;
      }
      if (el.hidden) el.hidden = false;
    },
    hide() {
      if (!el.hidden) el.hidden = true;
    },
  };
}

/** 카메라 방위에 맞춰 나침반 다이얼 회전각을 갱신하고 적용된 각도를 반환한다. */
export function syncCompassDial(
  el: HTMLElement | null | undefined,
  cameraPos: THREE.Vector3,
  targetPos: THREE.Vector3,
  lastDeg: number,
): number {
  if (!el) return lastDeg;
  const deg = compute3DCompassDegrees(cameraPos.x - targetPos.x, cameraPos.z - targetPos.z);
  if (deg !== lastDeg) {
    el.style.transform = `rotate(${deg}deg)`;
  }
  return deg;
}
