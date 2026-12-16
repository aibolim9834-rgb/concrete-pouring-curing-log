// 5장 이상 현장 사진 일괄 내려받기용 무압축(Stored) UTF-8 ZIP 생성기.
// JPEG·PNG 원본은 이미 압축된 포맷이므로 무압축으로 묶으면 화질 손실 없이 빠르게 생성된다.
import { buildStoredZip as buildStoredZipCore, buildStoredZipParts as buildStoredZipPartsCore } from './stored-zip';

export const PHOTO_ZIP_THRESHOLD = 5;
export const PHOTO_SHARE_MAX_FILES = 10;

export interface PhotoZipEntry {
  name: string;
  data: Uint8Array<ArrayBuffer>;
  modifiedAt?: number;
}

export interface PhotoZipMeta {
  date: string;
  building: string;
}

export type PhotoZipNamingMode = 'original' | 'structured';

export interface PhotoZipTreeInput {
  vaultTitle: string;
  date: string;
  building: string;
  floor: string;
  detail?: string;
  name: string;
}

export interface PhotoZipTreeLine {
  depth: number;
  type: 'dir' | 'file' | 'more';
  text: string;
}

export interface PhotoZipTreePreview {
  lines: PhotoZipTreeLine[];
  dirCount: number;
  totalCount: number;
}

const RESERVED_WIN_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function shouldZipPhotos(count: number): boolean {
  return count >= PHOTO_ZIP_THRESHOLD;
}

export function sanitizeZipSegment(value: string, fallback: string): string {
  const cleaned = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80);
  if (!cleaned || RESERVED_WIN_NAMES.test(cleaned)) return fallback;
  return cleaned;
}

// 원본 파일명을 유지하되 경로 구분자·금지 문자만 안전하게 치환하고, 대소문자 구분 없이 중복 시 (2), (3)을 붙인다.
export function uniqueZipEntryNames(names: ReadonlyArray<string>): string[] {
  const used = new Set<string>();
  return names.map((raw, index) => {
    const base = sanitizeZipSegment(raw.split(/[\\/]/).pop() || '', `photo_${index + 1}.jpg`);
    const dot = base.lastIndexOf('.');
    const hasExt = dot > 0 && dot < base.length - 1;
    const stem = hasExt ? base.slice(0, dot) : base;
    const ext = hasExt ? base.slice(dot) : '';
    let candidate = base;
    let seq = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${stem} (${seq})${ext}`;
      seq++;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

function photoZipDateSegment(iso: string): string {
  const trimmed = iso.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : '날짜 미정';
}

export function photoZipLocationSegment(building: string, floor: string, detail?: string): string {
  const rawBuilding = building.trim();
  const rawFloor = floor.trim();
  const b = /^\d+$/.test(rawBuilding) ? `${rawBuilding}동` : rawBuilding;
  const f = /^\d+$/.test(rawFloor) ? `${rawFloor}층` : rawFloor;
  const loc = [b, f].filter(Boolean).join(' ') || '위치 미정';
  const det = (detail ?? '').trim();
  return sanitizeZipSegment(det ? `${loc}_${det}` : loc, '위치 미정');
}

function photoZipCompactDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  return m ? `${m[1].slice(2)}${m[2]}${m[3]}` : '';
}

function photoZipNameToken(value: string): string {
  return sanitizeZipSegment(value, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function photoZipExtension(rawName: string): string {
  const base = sanitizeZipSegment(rawName.split(/[\\/]/).pop() || '', '');
  const dot = base.lastIndexOf('.');
  if (dot > 0 && dot < base.length - 1) {
    const ext = base.slice(dot).toLowerCase();
    if (/^\.[a-z0-9]{1,8}$/.test(ext)) return ext;
  }
  return '.jpg';
}

function buildStructuredZipFilename(item: PhotoZipTreeInput, seq: number, padWidth: number): string {
  const rawBuilding = item.building.trim();
  const rawFloor = item.floor.trim();
  const building = photoZipNameToken(/^\d+$/.test(rawBuilding) ? `${rawBuilding}동` : rawBuilding);
  const floor = photoZipNameToken(/^\d+$/.test(rawFloor) ? `${rawFloor}층` : rawFloor);
  const detail = photoZipNameToken(item.detail ?? '');
  const tokens = [photoZipCompactDate(item.date), building, floor, detail].filter(Boolean);
  const prefix = (tokens.length ? tokens.join('_') : 'photo').slice(0, 100);
  const ext = photoZipExtension(item.name);
  return `${prefix}_${String(seq).padStart(padWidth, '0')}${ext}`;
}

// 사진함 / 날짜(YYYY-MM-DD) / 동·층 / 파일명 폴더 트리를 만들고 같은 폴더 안에서만 중복 파일명에 (2), (3)을 붙인다.
export function uniqueZipTreePaths(
  items: ReadonlyArray<PhotoZipTreeInput>,
  naming: PhotoZipNamingMode = 'original',
): string[] {
  const resolved = items.map(item => {
    const vaultDir = sanitizeZipSegment(item.vaultTitle, '현장사진');
    const dateDir = photoZipDateSegment(item.date);
    const locDir = photoZipLocationSegment(item.building, item.floor, item.detail);
    const dir = `${vaultDir}/${dateDir}/${locDir}`;
    return { item, dir, dirKey: dir.toLowerCase() };
  });

  const folderTotals = new Map<string, number>();
  if (naming === 'structured') {
    for (const entry of resolved) {
      folderTotals.set(entry.dirKey, (folderTotals.get(entry.dirKey) ?? 0) + 1);
    }
  }

  const folderSeq = new Map<string, number>();
  const usedByDir = new Map<string, Set<string>>();
  return resolved.map(({ item, dir, dirKey }, index) => {
    let used = usedByDir.get(dirKey);
    if (!used) {
      used = new Set<string>();
      usedByDir.set(dirKey, used);
    }
    let base: string;
    if (naming === 'structured') {
      const nextSeq = (folderSeq.get(dirKey) ?? 0) + 1;
      folderSeq.set(dirKey, nextSeq);
      const total = folderTotals.get(dirKey) ?? 1;
      const padWidth = total >= 100 ? String(total).length : 2;
      base = buildStructuredZipFilename(item, nextSeq, padWidth);
    } else {
      base = sanitizeZipSegment(item.name.split(/[\\/]/).pop() || '', `photo_${index + 1}.jpg`);
    }
    const dot = base.lastIndexOf('.');
    const hasExt = dot > 0 && dot < base.length - 1;
    const stem = hasExt ? base.slice(0, dot) : base;
    const ext = hasExt ? base.slice(dot) : '';
    let candidate = base;
    let seq = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${stem} (${seq})${ext}`;
      seq++;
    }
    used.add(candidate.toLowerCase());
    return `${dir}/${candidate}`;
  });
}

// 모바일 Web Share 파일 공유용 파일명 목록을 생성한다(ZIP 파일명 설정 연동 + 중복 충돌 방지).
export function buildPhotoShareFilenames(
  items: ReadonlyArray<PhotoZipTreeInput>,
  naming: PhotoZipNamingMode = 'original',
): string[] {
  const treePaths = uniqueZipTreePaths(items, naming);
  return uniqueZipEntryNames(treePaths.map(path => path.split('/').pop() || ''));
}

// ZIP 내려받기 팝업에서 실제 폴더 계층과 폴더 수를 미리보기로 보여 주기 위한 트리 라인 목록을 만든다.
export function buildPhotoZipTreePreview(paths: ReadonlyArray<string>, maxFiles = 12): PhotoZipTreePreview {
  type TreeNode = Map<string, TreeNode | string>;
  const root: TreeNode = new Map();
  const allDirs = new Set<string>();
  let shownFiles = 0;

  for (const fullPath of paths) {
    const segments = fullPath.split('/').filter(Boolean);
    if (!segments.length) continue;
    let dirAcc = '';
    for (let i = 0; i < segments.length - 1; i++) {
      dirAcc = dirAcc ? `${dirAcc}/${segments[i]}` : segments[i];
      allDirs.add(dirAcc);
    }
    if (shownFiles >= maxFiles) continue;
    let node: TreeNode = root;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i];
      let next = node.get(seg);
      if (!(next instanceof Map)) {
        next = new Map();
        node.set(seg, next);
      }
      node = next;
    }
    const file = segments[segments.length - 1];
    node.set(`\0file:${shownFiles}:${file}`, file);
    shownFiles++;
  }

  const lines: PhotoZipTreeLine[] = [];
  const walk = (map: TreeNode, depth: number): void => {
    for (const [key, value] of Array.from(map.entries())) {
      if (value instanceof Map) {
        lines.push({ depth, type: 'dir', text: `${key}/` });
        walk(value, depth + 1);
      } else {
        lines.push({ depth, type: 'file', text: value });
      }
    }
  };
  walk(root, 0);

  if (paths.length > shownFiles) {
    lines.push({ depth: 0, type: 'more', text: `… 외 ${paths.length - shownFiles}장 포함` });
  }
  return { lines, dirCount: allDirs.size, totalCount: paths.length };
}

function shortZipDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  return m ? `${m[1].slice(2)}.${m[2]}.${m[3]}` : '';
}

function shortZipMonth(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym.trim());
  return m ? `${m[1].slice(2)}.${m[2]}월` : '';
}

export function buildPhotoZipFilename(
  siteName: string,
  vaultTitle: string,
  photos: ReadonlyArray<PhotoZipMeta>,
  options?: { month?: string },
): string {
  const site = sanitizeZipSegment(siteName, '현장');
  const vault = sanitizeZipSegment(vaultTitle, '현장사진');
  const dates = Array.from(new Set(photos.map(p => shortZipDate(p.date)).filter(Boolean)));
  const buildings = Array.from(new Set(photos.map(p => sanitizeZipSegment(p.building, '')).filter(Boolean)));
  const parts = [site];
  if (dates.length === 1) {
    parts.push(dates[0]);
    if (buildings.length === 1) parts.push(buildings[0]);
  } else if (options?.month) {
    const monthLabel = shortZipMonth(options.month);
    if (monthLabel) parts.push(monthLabel);
  }
  parts.push(vault, `${photos.length}장`);
  return `${parts.join('_')}.zip`;
}

// 원본 사진 버퍼를 다시 복사하지 않고 헤더 조각과 결합해 대량 다운로드 시 메모리 사용량을 절반으로 줄인다.
export function buildStoredZipParts(entries: ReadonlyArray<PhotoZipEntry>): Uint8Array<ArrayBuffer>[] {
  return buildStoredZipPartsCore(entries, { utf8: true });
}

export function buildStoredZipBlob(entries: ReadonlyArray<PhotoZipEntry>): Blob {
  return new Blob(buildStoredZipParts(entries), { type: 'application/zip' });
}

export function buildStoredZip(entries: ReadonlyArray<PhotoZipEntry>): Uint8Array<ArrayBuffer> {
  return buildStoredZipCore(entries, { utf8: true });
}
