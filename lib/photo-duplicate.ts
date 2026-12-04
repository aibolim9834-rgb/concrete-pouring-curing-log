// 현장 사진 업로드 전 중복 파일(기존 서버 SHA-256 해시 + 선택 묶음 내 중복)을 사전 판별한다.
import type { SitePhoto } from './site-photos';

export interface DuplicatePhotoMatch {
  file: File;
  kind: 'existing' | 'batch';
  existingPhoto?: SitePhoto;
}

export interface PhotoDuplicatePlan {
  totalCount: number;
  freshFiles: File[];
  duplicates: DuplicatePhotoMatch[];
  usedHash: boolean;
}

export interface DuplicateCheckOptions {
  getHash?: (photo: SitePhoto) => string | undefined;
  hashFile?: (file: Blob) => Promise<string>;
}

export function fileMetaKey(name: string, size: number): string {
  return `${name.trim().toLowerCase()}\0${size}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

function buildExistingIndex(
  existingPhotos: ReadonlyArray<SitePhoto>,
  getHash?: (photo: SitePhoto) => string | undefined,
): { byHash: Map<string, SitePhoto>; byMeta: Map<string, SitePhoto> } {
  const byHash = new Map<string, SitePhoto>();
  const byMeta = new Map<string, SitePhoto>();
  for (const photo of existingPhotos) {
    // 삭제 대기(deletedAt) 사진과 타설일지 첨부(logId) 사진은 중복 비교에서 제외한다.
    if (photo.deletedAt || photo.logId) continue;
    const hash = getHash?.(photo);
    if (hash && !byHash.has(hash)) byHash.set(hash, photo);
    const meta = fileMetaKey(photo.name, photo.size);
    if (!byMeta.has(meta)) byMeta.set(meta, photo);
  }
  return { byHash, byMeta };
}

export async function findDuplicatePhotos(
  files: ReadonlyArray<File>,
  existingPhotos: ReadonlyArray<SitePhoto>,
  options: DuplicateCheckOptions = {},
): Promise<PhotoDuplicatePlan> {
  const { byHash, byMeta } = buildExistingIndex(existingPhotos, options.getHash);
  const canHash = typeof options.hashFile === 'function';
  const compareByHash = canHash && byHash.size > 0;
  const freshFiles: File[] = [];
  const duplicates: DuplicatePhotoMatch[] = [];
  const seenBatchHashes = new Set<string>();
  const seenBatchMeta = new Set<string>();

  for (const file of files) {
    let hash = '';
    if (canHash) {
      try {
        hash = await options.hashFile!(file);
      } catch {
        hash = '';
      }
    }
    const meta = fileMetaKey(file.name, file.size);
    const matchedExisting = compareByHash
      ? (hash ? byHash.get(hash) : undefined)
      : byMeta.get(meta);
    if (matchedExisting) {
      duplicates.push({ file, kind: 'existing', existingPhoto: matchedExisting });
      continue;
    }
    const batchDup = hash ? seenBatchHashes.has(hash) : seenBatchMeta.has(meta);
    if (batchDup) {
      duplicates.push({ file, kind: 'batch' });
      continue;
    }
    if (hash) seenBatchHashes.add(hash);
    seenBatchMeta.add(meta);
    freshFiles.push(file);
  }

  return {
    totalCount: files.length,
    freshFiles,
    duplicates,
    usedHash: compareByHash,
  };
}
