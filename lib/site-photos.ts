import { normalizePhotoBuilding, normalizePhotoFloor } from './floor';
import type { PhotoCategory } from './photo-vaults';

// A photo with logId is a 타설 사진 attached to that 타설일지 row; one without it belongs to a 현장 사진 vault (default: alform).
export interface SitePhoto {
  id: string; siteId: string; logId?: string; date: string; building: string; floor: string;
  category?: PhotoCategory; detail?: string;
  name: string; size: number; createdAt: number; deletedAt?: number; deletionBatchId?: string;
}
const request = <T>(r: IDBRequest<T>) => new Promise<T>((resolve,reject) => { r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
let connection: Promise<IDBDatabase> | undefined;
function database() {
  if (!connection) connection=new Promise<IDBDatabase>((resolve,reject)=>{
    const r=indexedDB.open('con1-site-photos-v1',1);
    r.onupgradeneeded=()=>{
      r.result.createObjectStore('metadata',{keyPath:'id'}).createIndex('siteId','siteId');
      r.result.createObjectStore('originals',{keyPath:'id'});
      r.result.createObjectStore('thumbnails',{keyPath:'id'});
    };
    r.onsuccess=()=>{r.result.onversionchange=()=>{r.result.close();connection=undefined;};resolve(r.result);};
    r.onerror=()=>{connection=undefined;reject(r.error);};
  });
  return connection;
}
export async function listPhotos(siteId: string) {
  const db=await database();
  return request<SitePhoto[]>(db.transaction('metadata').objectStore('metadata').index('siteId').getAll(siteId));
}
async function write(stores: string[], action: (tx: IDBTransaction)=>void) {
  const db=await database();
  await new Promise<void>((resolve,reject)=>{const tx=db.transaction(stores,'readwrite');tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);action(tx);});
}
export async function savePhoto(photo: SitePhoto, original: Blob, thumbnail: Blob) {
  if (!photo.siteId || !photo.id) throw Error('현장을 다시 선택해주세요.');
  await write(['metadata','originals','thumbnails'],tx=>{
    tx.objectStore('metadata').add(photo);
    tx.objectStore('originals').add({id:photo.id,siteId:photo.siteId,blob:original});
    tx.objectStore('thumbnails').add({id:photo.id,siteId:photo.siteId,blob:thumbnail});
  });
}
export async function photoBlob(photo: SitePhoto, original=false): Promise<Blob> {
  const db=await database(), store=original?'originals':'thumbnails';
  const row=await request(db.transaction(store).objectStore(store).get(photo.id));
  if (!row || row.siteId!==photo.siteId) throw Error('사진을 찾을 수 없습니다.');
  return row.blob;
}
export async function markPhotosDeleted(photos: SitePhoto[], deleted: boolean) {
  if(!photos.length||photos.some(p=>p.siteId!==photos[0].siteId))throw Error('같은 현장의 사진을 선택해주세요.');
  const deletionBatchId=crypto.randomUUID(),deletedAt=Date.now();
  await write(['metadata'],tx=>{
    const store=tx.objectStore('metadata');
    for(const photo of photos){const r=store.get(photo.id);
      r.onsuccess=()=>{
        const current:SitePhoto=r.result;
        if(!current||current.siteId!==photo.siteId||(deleted?!!current.deletedAt:!current.deletedAt||current.deletedAt!==photo.deletedAt||current.deletionBatchId!==photo.deletionBatchId)){tx.abort();return;}
        const next={...current};
        if(deleted){next.deletedAt=deletedAt;next.deletionBatchId=deletionBatchId;}
        else{delete next.deletedAt;delete next.deletionBatchId;}
        store.put(next);
      };
    }
  });
}
export function latestDeletedBatch(photos: SitePhoto[]) {
  const latest=photos.filter(p=>p.deletedAt).sort((a,b)=>b.deletedAt!-a.deletedAt!)[0];
  if(!latest)return [];
  return latest.deletionBatchId?photos.filter(p=>p.deletedAt&&p.siteId===latest.siteId&&p.deletionBatchId===latest.deletionBatchId):[latest];
}
export async function updatePhotoLocations(photos: SitePhoto[], building: string, floor: string, detail?: string) {
  building=normalizePhotoBuilding(building);floor=normalizePhotoFloor(floor);
  if(!building||!floor)throw Error('동·구역과 층을 모두 입력해주세요.');
  if(!photos.length||photos.some(p=>p.siteId!==photos[0].siteId))throw Error('같은 현장의 사진을 선택해주세요.');
  const trimmedDetail = detail === undefined ? undefined : detail.trim();
  await write(['metadata'],tx=>{
    const store=tx.objectStore('metadata');
    for(const photo of photos){const r=store.get(photo.id);
      r.onsuccess=()=>{const current=r.result;if(!current||current.siteId!==photo.siteId||current.deletedAt){tx.abort();return;}
        const next: SitePhoto = {...current,building,floor};
        if(trimmedDetail!==undefined){if(trimmedDetail)next.detail=trimmedDetail;else delete next.detail;}
        store.put(next);};
    }
  });
}
const THUMB_MAX_SIDE = 640;
const THUMB_JPEG_QUALITY = 0.78;
const VIEWER_MAX_SIDE = 2048;
const VIEWER_JPEG_QUALITY = 0.85;
const VIEWER_MIN_SOURCE_BYTES = 500 * 1024;

function renderBitmapJpeg(bitmap: ImageBitmap, maxSide: number, quality: number, errorMessage: string): Promise<Blob> {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      canvas.width = 0;
      canvas.height = 0;
      if (blob) resolve(blob);
      else reject(Error(errorMessage));
    }, 'image/jpeg', quality);
  });
}

function assertUploadImage(file: File): void {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) {
    throw Error('JPG·PNG·WebP, 한 장당 20MB 이하만 첨부할 수 있습니다.');
  }
}

export async function makePhotoThumbnail(file: File): Promise<Blob> {
  assertUploadImage(file);
  const bitmap = await createImageBitmap(file);
  try {
    return await renderBitmapJpeg(bitmap, THUMB_MAX_SIDE, THUMB_JPEG_QUALITY, '미리보기 생성 실패');
  } finally {
    bitmap.close();
  }
}

/** 원본 1회 디코딩으로 640px 썸네일과 (대용량·고해상도 사진에 한해) 2048px 뷰어용 사본을 함께 생성합니다. */
export async function makePhotoUploads(file: File): Promise<{ thumbnail: Blob; viewer?: Blob }> {
  assertUploadImage(file);
  const bitmap = await createImageBitmap(file);
  try {
    const thumbnail = await renderBitmapJpeg(bitmap, THUMB_MAX_SIDE, THUMB_JPEG_QUALITY, '미리보기 생성 실패');
    const needsViewer = Math.max(bitmap.width, bitmap.height) > VIEWER_MAX_SIDE || file.size > VIEWER_MIN_SOURCE_BYTES;
    if (!needsViewer) return { thumbnail };
    try {
      const candidate = await renderBitmapJpeg(bitmap, VIEWER_MAX_SIDE, VIEWER_JPEG_QUALITY, '표시용 사본 생성 실패');
      // 2048px 사본이 원본보다 충분히 작을 때만 별도 저장해 불필요한 중복 업로드를 피합니다.
      return candidate.size < file.size * 0.85 ? { thumbnail, viewer: candidate } : { thumbnail };
    } catch {
      return { thumbnail };
    }
  } finally {
    bitmap.close();
  }
}
