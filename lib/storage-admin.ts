import { downloadNeonPhotoObject, removeNeonPhotoObjects } from './neon-storage';

/** Neon Object Storage site-photos 버킷에서 파일을 내려받습니다. */
export async function downloadSitePhotoObject(objectPath: string): Promise<ArrayBuffer | null> {
  return downloadNeonPhotoObject(objectPath);
}

/** Neon Object Storage site-photos 버킷의 파일을 안전하게 삭제합니다. */
export async function removeSitePhotoObjects(paths: string[]): Promise<{ removed: number; failed: string[] }> {
  return removeNeonPhotoObjects(paths);
}
