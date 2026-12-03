import { canonical } from './cloud-storage';
import {
  buildingLabel,
  ProgressBuilding,
  ProgressDocument,
  ProgressRecord,
  validateProgress,
} from './pouring-progress';
import { changeStage, floorName, sameNameRow } from './progress-structure';

/** 두 셀 기록이 내용상 완전히 동일한지 정규화 JSON으로 비교합니다. */
export function recordsEqual(
  a: ProgressRecord | undefined,
  b: ProgressRecord | undefined,
): boolean {
  return canonical(a ?? null) === canonical(b ?? null);
}

/**
 * 버전 충돌 시 대상 셀들의 동·층 이름과 기존 기록이 최신본에서도 그대로일 때만
 * 최신본 위에 변경을 다시 적용합니다. 겹치거나 삭제·개명되었으면 null을 반환합니다.
 */
export function rebaseCellChanges(
  base: ProgressDocument,
  latest: ProgressDocument,
  targets: string[],
  apply: (doc: ProgressDocument) => void,
): ProgressDocument | null {
  if (!targets.length) return null;
  for (const key of targets) {
    const [bid, sid] = key.split(':');
    const baseB = base.buildings.find(b => b.id === bid);
    const latestB = latest.buildings.find(b => b.id === bid);
    if (!baseB || !latestB || baseB.name.trim() !== latestB.name.trim()) return null;
    const baseS = baseB.stages.find(s => s.id === sid);
    const latestS = latestB.stages.find(s => s.id === sid);
    if (!baseS || !latestS || baseS.name.trim() !== latestS.name.trim()) return null;
    if (!recordsEqual(baseB.records[sid], latestB.records[sid])) return null;
  }
  const next = structuredClone(latest);
  apply(next);
  validateProgress(next);
  return next;
}

/** 버전 충돌 시 최신본에 중복 동 이름·ID가 없고 한도 내일 때만 새 동을 추가합니다. */
export function rebaseAddBuilding(
  latest: ProgressDocument,
  building: ProgressBuilding,
): ProgressDocument | null {
  const label = buildingLabel(building.name).trim();
  if (!label || latest.buildings.length >= 100) return null;
  if (latest.buildings.some(b => b.id === building.id || buildingLabel(b.name).trim() === label)) {
    return null;
  }
  const next: ProgressDocument = {
    ...structuredClone(latest),
    buildings: [...structuredClone(latest.buildings), structuredClone(building)],
  };
  validateProgress(next);
  return next;
}

/**
 * 버전 충돌 시 대상 동과 기준 위치 층이 최신본에서 개명·삭제되지 않았고
 * 중복 층명이 없을 때만 최신본 위에서 sameNameRow를 재계산해 새 층을 추가합니다.
 */
export function rebaseAddStage(
  base: ProgressDocument,
  latest: ProgressDocument,
  buildingId: string,
  fallbackId: string,
  name: string,
  above: string,
): { document: ProgressDocument; stageId: string } | null {
  const baseB = base.buildings.find(b => b.id === buildingId);
  const latestB = latest.buildings.find(b => b.id === buildingId);
  if (!baseB || !latestB || baseB.name.trim() !== latestB.name.trim()) return null;
  const normalized = floorName(name);
  if (!normalized || latestB.stages.some(s => s.name.trim() === normalized)) return null;
  const baseJoin = sameNameRow(base, buildingId, normalized);
  const join = sameNameRow(latest, buildingId, normalized);
  if (baseJoin && !join) return null;
  if (!join && above) {
    const baseRef = baseB.stages.find(s => s.id === above);
    const latestRef = latestB.stages.find(s => s.id === above);
    if (!baseRef || !latestRef || baseRef.name.trim() !== latestRef.name.trim()) return null;
  }
  const stageId = join?.id ?? fallbackId;
  try {
    const next = changeStage(latest, buildingId, 'add', stageId, normalized, join ? '' : above);
    return { document: next, stageId };
  } catch {
    return null;
  }
}
