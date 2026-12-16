// 현장사진 순차 내려받기, ZIP 일괄 생성(6-워커 풀), 모바일 Web Share 파일 준비 유틸.
import type { SitePhoto } from './site-photos';
import {
  buildPhotoShareFilenames,
  buildPhotoZipFilename,
  buildStoredZipBlob,
  PhotoZipEntry,
  PhotoZipNamingMode,
  uniqueZipTreePaths,
} from './photo-zip';
import { downloadBlobFile } from './browser-files';
import { sortPhotosForZip, toZipTreeInput } from './photo-viewer';

const PHOTO_ZIP_CONCURRENCY = 6;

export interface PhotoTransferDeps {
  photoBlob: (photo: SitePhoto, original?: boolean) => Promise<Blob>;
  prefetchPhotoOriginals?: (photos: SitePhoto[]) => Promise<void>;
}

/** 사진을 원본 파일명 그대로 순차 다운로드하고, 실패한 파일명 목록을 반환한다. */
export async function downloadPhotoFiles(
  targets: SitePhoto[],
  onProgress: (index: number) => void,
  deps: PhotoTransferDeps,
): Promise<string[]> {
  const failed: string[] = [];
  for (let i = 0; i < targets.length; i++) {
    onProgress(i);
    try {
      downloadBlobFile(await deps.photoBlob(targets[i], true), targets[i].name, 1000);
    } catch {
      failed.push(targets[i].name);
    }
    if (i < targets.length - 1) {
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  }
  return failed;
}

/** 모바일 Web Share용 File 배열을 최대 6개 동시 워커로 준비한다. */
export async function prepareShareFiles(
  targets: SitePhoto[],
  naming: PhotoZipNamingMode,
  onProgress: (done: number, total: number) => void,
  deps: PhotoTransferDeps,
): Promise<{ files: File[]; failed: string[] }> {
  const ordered = sortPhotosForZip(targets);
  if (typeof deps.prefetchPhotoOriginals === 'function') {
    await deps.prefetchPhotoOriginals(ordered);
  }
  const names = buildPhotoShareFilenames(ordered.map(toZipTreeInput), naming);
  const results: (File | null)[] = new Array(ordered.length).fill(null);
  const failedNames: (string | null)[] = new Array(ordered.length).fill(null);
  let nextIndex = 0;
  let finished = 0;
  onProgress(0, ordered.length);
  const workerCount = Math.min(PHOTO_ZIP_CONCURRENCY, ordered.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < ordered.length) {
        const idx = nextIndex++;
        const photo = ordered[idx];
        try {
          const blob = await deps.photoBlob(photo, true);
          results[idx] = new File([blob], names[idx], {
            type: blob.type || 'image/jpeg',
            lastModified: photo.createdAt,
          });
        } catch {
          failedNames[idx] = photo.name;
        }
        finished++;
        onProgress(finished, ordered.length);
      }
    }),
  );
  return {
    files: results.filter((f): f is File => f !== null),
    failed: failedNames.filter((n): n is string => n !== null),
  };
}

/** 5장 이상 선택 또는 일괄 ZIP 내려받기 시 사진함/날짜/동·층 폴더 트리로 무압축 ZIP 1개를 생성한다. */
export async function downloadPhotoZip(
  targets: SitePhoto[],
  siteName: string,
  vaultTitle: string,
  onProgress: (count: number, phase: 'fetch' | 'zip') => void,
  deps: PhotoTransferDeps,
  options?: { month?: string; naming?: PhotoZipNamingMode },
): Promise<{ downloaded: number; failed: string[] }> {
  const ordered = sortPhotosForZip(targets);
  if (typeof deps.prefetchPhotoOriginals === 'function') {
    await deps.prefetchPhotoOriginals(ordered);
  }
  const results: ({ photo: SitePhoto; data: Uint8Array<ArrayBuffer> } | null)[] = new Array(ordered.length).fill(null);
  const failedNames: (string | null)[] = new Array(ordered.length).fill(null);
  let nextIndex = 0;
  let finished = 0;
  onProgress(0, 'fetch');
  const workerCount = Math.min(PHOTO_ZIP_CONCURRENCY, ordered.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < ordered.length) {
        const idx = nextIndex++;
        const photo = ordered[idx];
        try {
          const blob = await deps.photoBlob(photo, true);
          const data = new Uint8Array(await blob.arrayBuffer());
          results[idx] = { photo, data };
        } catch {
          failedNames[idx] = photo.name;
        }
        finished++;
        onProgress(finished, 'fetch');
      }
    }),
  );
  const loaded = results.filter((item): item is { photo: SitePhoto; data: Uint8Array<ArrayBuffer> } => item !== null);
  const failed = failedNames.filter((name): name is string => name !== null);
  if (!loaded.length) return { downloaded: 0, failed };
  onProgress(loaded.length, 'zip');
  const paths = uniqueZipTreePaths(loaded.map(item => toZipTreeInput(item.photo)), options?.naming);
  const entries: PhotoZipEntry[] = loaded.map((item, idx) => ({
    name: paths[idx],
    data: item.data,
    modifiedAt: item.photo.createdAt,
  }));
  const zipBlob = buildStoredZipBlob(entries);
  downloadBlobFile(zipBlob, buildPhotoZipFilename(siteName, vaultTitle, loaded.map(item => item.photo), options), 10000);
  return { downloaded: loaded.length, failed };
}
