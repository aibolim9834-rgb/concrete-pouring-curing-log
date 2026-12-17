import * as THREE from 'three';
import { shortDate } from './date-only';
import { compute3DCompassDegrees, diffPourDays, LivePinSeed, resolveLiveDomPinLayout } from './progress-3d';
import type { BuildingAnchor, FloorMeshEntry } from './progress-3d-mesh';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface DomPinEntry {
  anchor: BuildingAnchor;
  el: HTMLElement;
  subEl: HTMLSpanElement | null;
  leaderEl: SVGLineElement;
  bw: number;
  bh: number;
  measured: boolean;
  lastCompact: boolean;
  lastSub: string;
  lastDone: boolean;
  lastVisible: boolean;
  lastTransform: string;
  lastZIndex: string;
  lastLeaderKey: string;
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
  const leaderSvg = document.createElementNS(SVG_NS, 'svg');
  leaderSvg.setAttribute('class', 'p3d-pin-leaders');
  leaderSvg.setAttribute('aria-hidden', 'true');
  const frag = document.createDocumentFragment();
  frag.appendChild(leaderSvg);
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
    const leaderEl = document.createElementNS(SVG_NS, 'line');
    if (anchor.context) leaderEl.setAttribute('class', 'is-context');
    leaderEl.style.display = 'none';
    leaderSvg.appendChild(leaderEl);
    frag.appendChild(el);
    pins.push({
      anchor,
      el,
      subEl,
      leaderEl,
      bw: anchor.context ? 54 : 84,
      bh: anchor.context ? 20 : 34,
      measured: false,
      lastCompact: false,
      lastSub: anchor.sub,
      lastDone: anchor.done,
      lastVisible: false,
      lastTransform: '',
      lastZIndex: '',
      lastLeaderKey: 'none',
    });
  }
  container.appendChild(frag);
  return pins;
}

function hidePin(pin: DomPinEntry): void {
  if (pin.lastVisible) {
    pin.el.style.display = 'none';
    pin.lastVisible = false;
  }
  if (pin.lastLeaderKey !== 'none') {
    pin.leaderEl.style.display = 'none';
    pin.lastLeaderKey = 'none';
  }
}

/** 3D 앵커 좌표를 화면 좌표로 투영해 거리순 z-index·수직 충돌 회피·지시선을 동기화한다. */
export function syncDomPins(
  pins: readonly DomPinEntry[],
  camera: THREE.Camera,
  projVec: THREE.Vector3,
  viewW: number,
  viewH: number,
  showLabels: boolean,
  showContext: boolean,
): void {
  const isCompact = viewW <= 760;
  const visibleEntries: { pin: DomPinEntry; index: number; ax: number; ay: number; z: number }[] = [];
  const needMeasure: DomPinEntry[] = [];

  for (let i = 0; i < pins.length; i++) {
    const pin = pins[i];
    const a = pin.anchor;
    if (!showLabels || (a.context && !showContext)) {
      hidePin(pin);
      continue;
    }
    projVec.set(a.x, a.y, a.z).project(camera);
    if (projVec.z > 1) {
      hidePin(pin);
      continue;
    }
    const ax = Math.round((projVec.x * 0.5 + 0.5) * viewW * 4) / 4;
    const ay = Math.round((-projVec.y * 0.5 + 0.5) * viewH * 4) / 4;
    if (ax < -80 || ax > viewW + 80 || ay < -60 || ay > viewH + 80) {
      hidePin(pin);
      continue;
    }
    if (!pin.lastVisible) {
      pin.el.style.display = '';
      pin.lastVisible = true;
    }
    let subChanged = false;
    if (pin.subEl && pin.lastSub !== a.sub) {
      pin.subEl.textContent = a.sub;
      pin.lastSub = a.sub;
      subChanged = true;
    }
    if (pin.lastDone !== a.done) {
      pin.el.classList.toggle('is-done', a.done);
      pin.lastDone = a.done;
    }
    if (!pin.measured || subChanged || pin.lastCompact !== isCompact) {
      needMeasure.push(pin);
    }
    visibleEntries.push({ pin, index: i, ax, ay, z: projVec.z });
  }

  // 배치 읽기: 텍스트·브레이크포인트가 바뀐 핀만 1회 측정해 카메라 회전 중 리플로우를 막는다.
  for (const pin of needMeasure) {
    const w = pin.el.offsetWidth;
    const h = pin.el.offsetHeight;
    if (w > 0 && h > 0) {
      pin.bw = w;
      pin.bh = h;
      pin.measured = true;
      pin.lastCompact = isCompact;
    }
  }

  const seeds: LivePinSeed[] = visibleEntries.map(v => ({
    index: v.index,
    ax: v.ax,
    ay: v.ay,
    z: v.z,
    bw: v.pin.bw,
    bh: v.pin.bh,
    context: v.pin.anchor.context,
  }));
  const placed = resolveLiveDomPinLayout(seeds);

  for (const item of placed) {
    const pin = pins[item.index];
    const tf = `translate3d(${item.px}px,${item.py}px,0) translate(-50%,-100%)`;
    if (pin.lastTransform !== tf) {
      pin.el.style.transform = tf;
      pin.lastTransform = tf;
    }
    const zStr = String(item.zIndex);
    if (pin.lastZIndex !== zStr) {
      pin.el.style.zIndex = zStr;
      pin.lastZIndex = zStr;
    }
    if (item.hasLeader) {
      const key = `${item.ax},${item.ay},${item.px},${item.py}`;
      if (pin.lastLeaderKey !== key) {
        pin.leaderEl.setAttribute('x1', String(item.ax));
        pin.leaderEl.setAttribute('y1', String(item.ay));
        pin.leaderEl.setAttribute('x2', String(item.px));
        pin.leaderEl.setAttribute('y2', String(item.py));
        if (pin.lastLeaderKey === 'none') pin.leaderEl.style.display = '';
        pin.lastLeaderKey = key;
      }
    } else if (pin.lastLeaderKey !== 'none') {
      pin.leaderEl.style.display = 'none';
      pin.lastLeaderKey = 'none';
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
