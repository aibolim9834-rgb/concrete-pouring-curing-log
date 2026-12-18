import * as local from './site-photos';
import { normalizePhotoBuilding, normalizePhotoFloor } from './floor';
import { supabase } from './supabase';
import { blobHash, canonical, cloudStorageEnabled } from './cloud-storage';
import { READ_FIRST_TIMEOUT_MS, READ_RETRY_TIMEOUT_MS, READ_TIMEOUT_MESSAGE, retryRead, timed, WRITE_TIMEOUT_MESSAGE } from './request-timeout';
import { dbError } from './db-error';
import { md5Hex } from './md5';
import type { SitePhoto } from './site-photos';
export type { SitePhoto } from './site-photos';
export { makePhotoThumbnail, makePhotoUploads, latestDeletedBatch } from './site-photos';
// purge-deleted-photos runs at the top of every hour and removes photos deleted more than two days earlier,
// so a photo is gone at the first hour mark once two days have passed.
export function photoPurgeTime(deletedAt:number){const hour=3600000;return new Date(Math.ceil((deletedAt+2*86400000)/hour)*hour);}
export function photoPurgeLabel(deletedAt:number){const d=photoPurgeTime(deletedAt);return `${d.getMonth()+1}.${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:00`;}

// 저장 공간: every site's photos share the one site-photos bucket, and the Neon Free plan allows 5GB of object storage.
// Change both values if the plan changes.
const PHOTO_STORAGE_LIMIT=5*1024**3, PHOTO_STORAGE_LIMIT_LABEL='5GB';
const USAGE_CACHE_KEY='cp_photo_usage_cache_v1';
const USAGE_CACHE_TTL_MS=5*60*1000;
export type StorageUsage={bytes:number;files:number};
let usageMemCache:{value:StorageUsage;at:number}|null=null;
let usageInFlight:Promise<StorageUsage|null>|null=null;
function readCachedUsage(now=Date.now()):StorageUsage|null{
 if(usageMemCache && now-usageMemCache.at<=USAGE_CACHE_TTL_MS)return usageMemCache.value;
 if(typeof window==='undefined'||!window.localStorage)return null;
 try{
  const raw=window.localStorage.getItem(USAGE_CACHE_KEY);
  if(!raw)return null;
  const parsed=JSON.parse(raw) as {value?:StorageUsage;at?:number};
  if(parsed?.value && typeof parsed.value.bytes==='number' && typeof parsed.value.files==='number' && typeof parsed.at==='number' && now-parsed.at<=USAGE_CACHE_TTL_MS){
   usageMemCache={value:parsed.value,at:parsed.at};
   return parsed.value;
  }
 }catch{
  // 저장소 읽기 실패 시 서버에서 직접 조회한다.
 }
 return null;
}
function writeCachedUsage(value:StorageUsage,at=Date.now()):void{
 usageMemCache={value,at};
 if(typeof window==='undefined'||!window.localStorage)return;
 try{window.localStorage.setItem(USAGE_CACHE_KEY,JSON.stringify({value,at}));}
 catch{
  // 시크릿 모드·저장 공간 제한 시 메모리 캐시만 유지한다.
 }
}
/** 사진 업로드·삭제 후 다음 조회에서 최신 버킷 용량을 다시 계산하도록 캐시를 비웁니다. */
export function invalidatePhotoStorageUsageCache():void{
 usageMemCache=null;
 if(typeof window==='undefined'||!window.localStorage)return;
 try{window.localStorage.removeItem(USAGE_CACHE_KEY);}catch{/* 무시 */}
}
// Bucket total from the photo_storage_usage() DB function; null when photos stay in this browser.
export async function photoStorageUsage(force=false):Promise<StorageUsage|null>{
 if(!cloudStorageEnabled())return null;
 if(!force){
  const cached=readCachedUsage();
  if(cached)return cached;
  if(usageInFlight)return usageInFlight;
 }
 const run=(async():Promise<StorageUsage|null>=>{
  const {data,error}=await timed(signal=>supabase.rpc('photo_storage_usage').abortSignal(signal),READ_TIMEOUT_MESSAGE);
  if(error)throw Error('저장 공간을 불러오지 못했습니다. '+error.message);
  const row=(Array.isArray(data)?data[0]:data) as {bytes?:number|string;files?:number|string}|null;
  const result:StorageUsage={bytes:Number(row?.bytes??0),files:Number(row?.files??0)};
  writeCachedUsage(result);
  return result;
 })();
 usageInFlight=run;
 try{return await run;}finally{if(usageInFlight===run)usageInFlight=null;}
}
// "저장 공간 103MB / 1GB", the share used, and when to warn (80%) or alarm (95%).
export function storageUsageLabel(bytes:number,limit=PHOTO_STORAGE_LIMIT,limitLabel=PHOTO_STORAGE_LIMIT_LABEL){
 const mb=bytes/1048576,used=mb>=1000?`${(mb/1024).toFixed(2)}GB`:`${mb<10?mb.toFixed(1):Math.round(mb)}MB`;
 const percent=Math.min(100,Math.round(bytes/limit*100));
 return {text:`저장 공간 ${used} / ${limitLabel}`,percent,level:percent>=95?'full':percent>=80?'warn':'ok'} as const;
}

const bucket = () => supabase.storage.from('site-photos');
// archived_at/archive_name: set once the office PC (tools/photo-archive) has moved the original to its own drive;
// original_path then holds the 2048px copy and original_hash still describes the original.
// reduced_hash: SHA-256 of the 2048px copy; may also be populated at upload time for fast viewer loading.
type PhotoRow = {id:string;site_id:string;metadata:SitePhoto;original_path:string;thumbnail_path:string;original_hash:string;archived_at?:string|null;archive_name?:string|null;reduced_hash?:string|null};
const REDUCED_HASH_PATTERN = /^[0-9a-f]{64}$/i;

function viewerPathOf(row: PhotoRow): string {
 if (row.archived_at) return row.original_path;
 if (row.reduced_hash && REDUCED_HASH_PATTERN.test(row.reduced_hash)) {
  return `${row.site_id}/${row.id}/reduced-2048-${row.reduced_hash}`;
 }
 return row.original_path;
}
const rows = new Map<string,PhotoRow>();
const migrating = new Map<string,Promise<void>>();
const PHOTO_LIST_CACHE_TTL_MS = 10 * 60 * 1000;
const photoListCache = new Map<string, { photos: SitePhoto[]; at: number }>();

/** 브라우저 세션 내 탭 전환 시 직전 현장 사진 목록을 즉시 복원하기 위한 메모리 캐시를 읽습니다. */
export function readCachedPhotoList(site: string, now = Date.now()): SitePhoto[] | null {
 if (typeof window === 'undefined' || !site || !cloudStorageEnabled()) return null;
 const entry = photoListCache.get(site);
 if (!entry) return null;
 if (now - entry.at > PHOTO_LIST_CACHE_TTL_MS) {
  photoListCache.delete(site);
  return null;
 }
 return entry.photos;
}

function writeCachedPhotoList(site: string, photos: SitePhoto[], at = Date.now()): void {
 if (typeof window === 'undefined' || !site) return;
 photoListCache.set(site, { photos, at });
}

export function clearCachedPhotoList(site?: string): void {
 if (site) photoListCache.delete(site);
 else photoListCache.clear();
}
async function serverRows(site:string, shouldCancel?: () => boolean):Promise<PhotoRow[]> {
 const loadAll=supabase.loadSitePhotos;
 if(typeof loadAll==='function'){
  const data = await retryRead(
   async attempt => {
    const timeoutMs = attempt === 0 ? READ_FIRST_TIMEOUT_MS : READ_RETRY_TIMEOUT_MS;
    const {data: loaded, error} = await timed(signal => loadAll(site, signal), READ_TIMEOUT_MESSAGE, timeoutMs);
    if(error || !loaded) throw dbError('사진 정보를 서버에서 불러오지 못했습니다.', error);
    return loaded;
   },
   { shouldCancel },
  );
  const result:PhotoRow[]=[],ids=new Set<string>();
  for(const row of data){if(typeof row.id!=='string'||ids.has(row.id))throw Error('조회 중 서버 사진이 변경되었습니다. 새로고침해주세요.');ids.add(row.id);result.push(row);}
  result.forEach(row=>rows.set(row.id,row));return result;
 }
 const result:PhotoRow[]=[],ids=new Set<string>();
 for(let start=0;;){
  const {data,error}=await timed(signal=>supabase.from('site_photos').select('*').eq('site_id',site).order('id').abortSignal(signal).range(start,start+499),READ_TIMEOUT_MESSAGE);
  if(error||!data)throw Error('사진 정보를 서버에서 불러오지 못했습니다. '+(error?.message||''));
  if(!data.length)break;
  for(const row of data){if(typeof row.id!=='string'||ids.has(row.id))throw Error('조회 중 서버 사진이 변경되었습니다. 새로고침해주세요.');ids.add(row.id);result.push(row);}
  start+=data.length;
 }
 result.forEach(row=>rows.set(row.id,row));return result;
}
const blobCache = new Map<string,Blob>();
const BLOB_CACHE_MAX = 120;
const RECENT_ORIGINAL_MAX_ITEMS = 12;
const RECENT_ORIGINAL_MAX_BYTES = 40 * 1024 * 1024;
const RECENT_ORIGINAL_TTL_MS = 10 * 60 * 1000;
const recentOriginalCache = new Map<string, { blob: Blob; size: number; at: number }>();
let recentOriginalBytes = 0;
const PRELOADED_URL_MAX = 30;
const preloadedImageUrls = new Set<string>();
const UPLOAD_TIMEOUT_MS = 60_000;
const THUMB_DISK_CACHE = 'cp-site-photo-thumbs-v1';
const THUMB_DISK_CACHE_MAX = 300;
const VIEWER_DISK_CACHE = 'cp-site-photo-viewer-v1';
const VIEWER_DISK_CACHE_MAX = 40;
const inFlightDownloads = new Map<string, Promise<Blob>>();
const pendingThumbPrefetch = new Map<string, Promise<void>>();
const inFlightViewerCacheWrites = new Set<string>();

const isThumbPath = (path: string): boolean => path.includes('/thumbnail-');
const isViewerCopyPath = (path: string): boolean => path.includes('/reduced-2048-');
const thumbCacheKey = (path: string): string => `https://photo-thumb.local/${encodeURIComponent(path)}`;
const viewerCacheKey = (path: string): string => `https://photo-viewer.local/${encodeURIComponent(path)}`;

function setMemBlob(path: string, blob: Blob): void {
 blobCache.set(path, blob);
 if (blobCache.size > BLOB_CACHE_MAX) {
  const oldest = blobCache.keys().next().value;
  if (oldest) blobCache.delete(oldest);
 }
}

/** 방금 업로드한 원본 파일만 단기 메모리 캐시에 보관해 업로드 직후 재다운로드를 막습니다. */
function setRecentOriginalBlob(path: string, blob: Blob, now = Date.now()): void {
 const size = typeof blob.size === 'number' && blob.size > 0 ? blob.size : 0;
 if (size > RECENT_ORIGINAL_MAX_BYTES) return;
 const prev = recentOriginalCache.get(path);
 if (prev) {
  recentOriginalBytes = Math.max(0, recentOriginalBytes - prev.size);
  recentOriginalCache.delete(path);
 }
 recentOriginalCache.set(path, { blob, size, at: now });
 recentOriginalBytes += size;
 while (recentOriginalCache.size > RECENT_ORIGINAL_MAX_ITEMS || recentOriginalBytes > RECENT_ORIGINAL_MAX_BYTES) {
  const oldestKey = recentOriginalCache.keys().next().value;
  if (!oldestKey) break;
  const oldest = recentOriginalCache.get(oldestKey);
  recentOriginalCache.delete(oldestKey);
  if (oldest) recentOriginalBytes = Math.max(0, recentOriginalBytes - oldest.size);
 }
}

function getRecentOriginalBlob(path: string, now = Date.now()): Blob | null {
 const entry = recentOriginalCache.get(path);
 if (!entry) return null;
 if (now - entry.at > RECENT_ORIGINAL_TTL_MS) {
  recentOriginalCache.delete(path);
  recentOriginalBytes = Math.max(0, recentOriginalBytes - entry.size);
  return null;
 }
 return entry.blob;
}

/** 뷰어 선표시용으로 메모리에 이미 적재된 썸네일 Blob을 동기 조회합니다. */
export function readCachedPhotoThumbnailBlob(photo: Pick<SitePhoto, 'id'>): Blob | null {
 if (!cloudStorageEnabled()) return null;
 const thumbPath = rows.get(photo.id)?.thumbnail_path;
 return thumbPath ? (blobCache.get(thumbPath) ?? null) : null;
}

async function readDiskThumb(path: string): Promise<Blob | null> {
 if (!isThumbPath(path) || typeof window === 'undefined' || !('caches' in window) || !window.caches) return null;
 try {
  const cache = await window.caches.open(THUMB_DISK_CACHE);
  const res = await cache.match(thumbCacheKey(path));
  return res ? await res.blob() : null;
 } catch {
  return null;
 }
}

async function writeDiskThumb(path: string, blob: Blob): Promise<void> {
 if (!isThumbPath(path) || typeof window === 'undefined' || !('caches' in window) || !window.caches || typeof Response === 'undefined') return;
 try {
  const cache = await window.caches.open(THUMB_DISK_CACHE);
  await cache.put(thumbCacheKey(path), new Response(blob, { headers: { 'Content-Type': blob.type || 'image/jpeg' } }));
  const keys = await cache.keys();
  if (keys.length > THUMB_DISK_CACHE_MAX) {
   const excess = keys.slice(0, keys.length - THUMB_DISK_CACHE_MAX);
   await Promise.all(excess.map(k => cache.delete(k)));
  }
 } catch (error) {
  // 저장 공간 한도 초과 시 썸네일 캐시만 비워 정상 동작을 유지한다.
  if (error instanceof Error && error.name === 'QuotaExceededError') {
   try { await window.caches.delete(THUMB_DISK_CACHE); } catch { /* 무시 */ }
  }
 }
}

async function readDiskViewer(path: string): Promise<Blob | null> {
 if (!isViewerCopyPath(path) || typeof window === 'undefined' || !('caches' in window) || !window.caches) return null;
 try {
  const cache = await window.caches.open(VIEWER_DISK_CACHE);
  const res = await cache.match(viewerCacheKey(path));
  return res ? await res.blob() : null;
 } catch {
  return null;
 }
}

async function writeDiskViewer(path: string, blob: Blob): Promise<void> {
 if (!isViewerCopyPath(path) || typeof window === 'undefined' || !('caches' in window) || !window.caches || typeof Response === 'undefined') return;
 try {
  const cache = await window.caches.open(VIEWER_DISK_CACHE);
  await cache.put(viewerCacheKey(path), new Response(blob, { headers: { 'Content-Type': blob.type || 'image/jpeg' } }));
  const keys = await cache.keys();
  if (keys.length > VIEWER_DISK_CACHE_MAX) {
   const excess = keys.slice(0, keys.length - VIEWER_DISK_CACHE_MAX);
   await Promise.all(excess.map(k => cache.delete(k)));
  }
 } catch (error) {
  // 저장 공간 한도 초과 시 2048px 표시용 캐시만 비워 정상 동작을 유지한다.
  if (error instanceof Error && error.name === 'QuotaExceededError') {
   try { await window.caches.delete(VIEWER_DISK_CACHE); } catch { /* 무시 */ }
  }
 }
}

/** 날짜 그룹을 펼칠 때 디스크 캐시를 먼저 채우고 미적중 썸네일의 Presigned URL을 1회 배치 요청으로 준비합니다. */
export async function prefetchPhotoThumbnails(photos: SitePhoto[]): Promise<void> {
 if (!cloudStorageEnabled() || !photos.length) return;
 const paths = Array.from(new Set(
  photos.map(p => rows.get(p.id)?.thumbnail_path).filter((p): p is string => Boolean(p) && !blobCache.has(p!)),
 ));
 if (!paths.length) return;
 const task = (async (): Promise<void> => {
  try {
   const missing: string[] = [];
   await Promise.all(paths.map(async path => {
    const disk = await readDiskThumb(path);
    if (disk) setMemBlob(path, disk);
    else missing.push(path);
   }));
   if (!missing.length) return;
   const storageBucket = bucket() as { presignDownloads?: (p: string[], opts?: { signal?: AbortSignal }) => Promise<{ data: Record<string, string> | null; error: unknown }> };
   if (typeof storageBucket.presignDownloads === 'function') {
    await timed(signal => storageBucket.presignDownloads!(missing, { signal }), READ_TIMEOUT_MESSAGE);
   }
  } catch {
   // 배치 프리페치 실패 시 개별 사진 다운로드 경로로 자연스럽게 폴백한다.
  }
 })();
 for (const path of paths) pendingThumbPrefetch.set(path, task);
 try { await task; } finally {
  for (const path of paths) if (pendingThumbPrefetch.get(path) === task) pendingThumbPrefetch.delete(path);
 }
}

 /** ZIP 일괄 내려받기 전에 원본 Presigned URL을 배치로 미리 발급받아 순차 요청을 줄입니다. */
export async function prefetchPhotoOriginals(photos: SitePhoto[]): Promise<void> {
 if (!cloudStorageEnabled() || !photos.length) return;
 const paths = Array.from(new Set(
  photos.map(p => rows.get(p.id)?.original_path).filter((p): p is string => Boolean(p)),
 ));
 if (!paths.length) return;
 try {
  const storageBucket = bucket() as { presignDownloads?: (p: string[], opts?: { signal?: AbortSignal }) => Promise<{ data: Record<string, string> | null; error: unknown }> };
  if (typeof storageBucket.presignDownloads === 'function') {
   await timed(signal => storageBucket.presignDownloads!(paths, { signal }), READ_TIMEOUT_MESSAGE);
  }
 } catch {
  // 배치 프리페치 실패 시 개별 사진 다운로드 경로로 자연스럽게 폴백한다.
 }
}

/** 날짜 그룹을 펼칠 때 디스크에 없는 뷰어 표시 경로(2048px 사본 우선, 없으면 원본)의 Presigned URL만 배치 선발급합니다. */
export async function prefetchPhotoViewerUrls(photos: SitePhoto[]): Promise<void> {
 if (!cloudStorageEnabled() || !photos.length) return;
 const paths = Array.from(new Set(
  photos
   .map(p => {
    const row = rows.get(p.id);
    return row ? viewerPathOf(row) : undefined;
   })
   .filter((p): p is string => Boolean(p)),
 ));
 if (!paths.length) return;
 try {
  const missing: string[] = [];
  await Promise.all(paths.map(async path => {
   const disk = await readDiskViewer(path);
   if (!disk) missing.push(path);
  }));
  if (!missing.length) return;
  const storageBucket = bucket() as { presignDownloads?: (p: string[], opts?: { signal?: AbortSignal }) => Promise<{ data: Record<string, string> | null; error: unknown }> };
  if (typeof storageBucket.presignDownloads === 'function') {
   await timed(signal => storageBucket.presignDownloads!(missing, { signal }), READ_TIMEOUT_MESSAGE);
  }
 } catch {
  // 배치 프리페치 실패 시 뷰어 진입 시점의 단건 발급으로 폴백한다.
 }
}

async function download(path:string){
 const cached=blobCache.get(path) ?? getRecentOriginalBlob(path);
 if(cached)return cached;
 const wait=pendingThumbPrefetch.get(path);
 if(wait){
  await wait;
  const warmed=blobCache.get(path);
  if(warmed)return warmed;
 }
 const existing=inFlightDownloads.get(path);
 if(existing)return existing;
 const run=(async():Promise<Blob>=>{
  const disk=await readDiskThumb(path);
  if(disk){setMemBlob(path,disk);return disk;}
  const {data,error}=await timed(signal=>bucket().download(path,undefined,{signal}),READ_TIMEOUT_MESSAGE);
  if(error||!data)throw dbError('서버 사진을 불러오지 못했습니다.',error);
  // 대용량 원본(최대 20MB)은 메모리 누적 방지를 위해 썸네일만 메모리·디스크에 캐시한다.
  if(isThumbPath(path)){
   setMemBlob(path,data);
   void writeDiskThumb(path,data);
  }
  return data;
 })();
 inFlightDownloads.set(path,run);
 try{return await run;}finally{if(inFlightDownloads.get(path)===run)inFlightDownloads.delete(path);}
}
async function uploadVerified(path:string,blob:Blob,hash:string){
 const {data,error}=await timed(
  signal=>bucket().upload(path,blob,{upsert:false,contentType:blob.type,signal}),
  WRITE_TIMEOUT_MESSAGE,
  UPLOAD_TIMEOUT_MS,
 );
 if(error && String(error.statusCode)!=='409')throw dbError('사진 업로드에 실패했습니다.',error,{path,size:blob.size,type:blob.type});
 const etag=data && 'etag' in data && typeof data.etag==='string'?data.etag.replace(/^"|"$/g,'').toLowerCase():'';
 // S3 단일 PUT ETag(32자리 MD5)가 있으면 재다운로드 없이 바이트 무결성을 검증해 트래픽(Egress)을 절감합니다.
 if(/^[0-9a-f]{32}$/.test(etag)){
  if(md5Hex(new Uint8Array(await blob.arrayBuffer()))!==etag)throw Error('서버 사진과 원본이 일치하지 않습니다. 원본을 유지했습니다.');
  return;
 }
 // ETag가 없거나 특수 형식이면 기존처럼 내려받아 SHA-256으로 이중 검증합니다.
 if(await blobHash(await download(path))!==hash)throw Error('서버 사진과 원본이 일치하지 않습니다. 원본을 유지했습니다.');
}
async function cloudSave(photo:SitePhoto,original:Blob,thumbnail:Blob,viewer?:Blob):Promise<void>{
 const hash=await blobHash(original),thumbHash=await blobHash(thumbnail);
 const viewerHash=viewer?await blobHash(viewer):null;
 const {data:existing,error:readError}=await timed(signal=>supabase.from('site_photos').select('*').eq('id',photo.id).abortSignal(signal).maybeSingle(),WRITE_TIMEOUT_MESSAGE);
 if(readError)throw dbError('서버의 사진 정보를 확인하지 못했습니다.',readError);
 if(existing){
  if(existing.site_id!==photo.siteId || existing.original_hash!==hash || canonical(existing.metadata)!==canonical(photo))throw Error('같은 사진 ID의 서버 정보가 다릅니다. 덮어쓰지 않았습니다.');
  // An archived photo's server file is the 2048px copy, so only an unarchived one can be compared byte for byte.
  if(!existing.archived_at && await blobHash(await download(existing.original_path))!==hash)throw Error('서버 원본 검증에 실패했습니다.');
  rows.set(photo.id,existing);return;
 }
 const path=`${photo.siteId}/${photo.id}`;
 const viewerPath=viewerHash?`${path}/reduced-2048-${viewerHash}`:null;
 const row:PhotoRow={id:photo.id,site_id:photo.siteId,metadata:photo,original_path:`${path}/original-${hash}`,thumbnail_path:`${path}/thumbnail-${thumbHash}`,original_hash:hash,...(viewerHash?{reduced_hash:viewerHash}:{})};
 const uploads: Promise<void>[] = [
  uploadVerified(row.original_path,original,hash),
  uploadVerified(row.thumbnail_path,thumbnail,thumbHash),
 ];
 if(viewer && viewerHash && viewerPath){
  uploads.push(uploadVerified(viewerPath,viewer,viewerHash));
 }
 await Promise.all(uploads);
 const {error}=await timed(signal=>supabase.from('site_photos').insert(row).abortSignal(signal),WRITE_TIMEOUT_MESSAGE);
 if(error){if(error.code==='23505')return cloudSave(photo,original,thumbnail,viewer);throw dbError('사진 정보 저장에 실패했습니다.',error,row);}
 rows.set(photo.id,row);
 setMemBlob(row.thumbnail_path,thumbnail);
 void writeDiskThumb(row.thumbnail_path,thumbnail);
 setRecentOriginalBlob(row.original_path,original);
 if(viewer && viewerPath){
  setRecentOriginalBlob(viewerPath,viewer);
  void writeDiskViewer(viewerPath,viewer);
 }
 clearCachedPhotoList(photo.siteId);
 invalidatePhotoStorageUsageCache();
 invalidatePendingArchiveCache();
}
async function migrate(site:string, shouldCancel?: () => boolean):Promise<PhotoRow[]|null>{
 const source=await local.listPhotos(site);
 // 로컬 브라우저에 이전할 사진이 없으면 불필요한 서버 선조회 없이 즉시 종료한다.
 if(!source.length)return null;
 const server=await serverRows(site, shouldCancel),byId=new Map(server.map(r=>[r.id,r]));
 let uploaded=false;
 for(const photo of source){
  const key=`cp_photo_cloud_import:${photo.id}`,signature=canonical(photo),marker=localStorage.getItem(key),existing=byId.get(photo.id);
  if(marker && marker!==signature)throw Error('서버 이전 후 브라우저 사진 정보가 변경되었습니다. 양쪽 자료를 보존했습니다.');
  if(marker && existing)continue;
  await cloudSave(photo,await local.photoBlob(photo,true),await local.photoBlob(photo));
  localStorage.setItem(key,signature);
  uploaded=true;
 }
 return uploaded?null:server;
}
export async function listPhotos(site:string, options?: { shouldCancel?: () => boolean }){
 if(!cloudStorageEnabled())return local.listPhotos(site);
 let pending=migrating.get(site);
 let prefetched:PhotoRow[]|null=null;
 if(!pending){
  const run=migrate(site, options?.shouldCancel);
  pending=run.then(()=>undefined);
  migrating.set(site,pending);
  pending.catch(()=>migrating.delete(site));
  prefetched=await run;
 }else{
  await pending;
 }
 const list=(prefetched??await serverRows(site, options?.shouldCancel)).map(r=>r.metadata);
 writeCachedPhotoList(site,list);
 return list;
}
export async function savePhoto(photo:SitePhoto,original:Blob,thumbnail:Blob,viewer?:Blob){
 if(!cloudStorageEnabled())return local.savePhoto(photo,original,thumbnail);
 await cloudSave(photo,original,thumbnail,viewer);
}
export async function photoBlob(photo:SitePhoto,original=false){
 if(!cloudStorageEnabled())return local.photoBlob(photo,original);
 let row=rows.get(photo.id);
 if(!row){const {data,error}=await timed(signal=>supabase.from('site_photos').select('*').eq('id',photo.id).eq('site_id',photo.siteId).abortSignal(signal).single(),READ_TIMEOUT_MESSAGE);if(error)throw dbError('서버의 사진 정보를 확인하지 못했습니다.',error);row=data as PhotoRow;rows.set(photo.id,row);}
 if(row.site_id!==photo.siteId)throw Error('사진 현장 정보가 일치하지 않습니다.');
 try{return await download(original?row.original_path:row.thumbnail_path);}
 catch(e){
  // The archive PC may have swapped the original for its 2048px copy since this page loaded: read the row again once.
  if(!original)throw e;
  const {data,error}=await timed(signal=>supabase.from('site_photos').select('*').eq('id',photo.id).eq('site_id',photo.siteId).abortSignal(signal).single(),READ_TIMEOUT_MESSAGE);
  if(error||!data||data.original_path===row.original_path)throw e;
  rows.set(photo.id,data as PhotoRow);return download((data as PhotoRow).original_path);
 }
}

export interface PhotoOriginalUrlResult {
 url: string;
 revoke: boolean;
}

async function resolvePhotoRow(photo: SitePhoto, refreshRow: boolean): Promise<PhotoRow> {
 const existing = rows.get(photo.id);
 if (existing && !refreshRow) {
  if (existing.site_id !== photo.siteId) throw Error('사진 현장 정보가 일치하지 않습니다.');
  return existing;
 }
 const { data, error } = await timed(
  signal => supabase.from('site_photos').select('*').eq('id', photo.id).eq('site_id', photo.siteId).abortSignal(signal).single(),
  READ_TIMEOUT_MESSAGE,
 );
 if (error || !data) throw dbError('서버의 사진 정보를 확인하지 못했습니다.', error);
 const row = data as PhotoRow;
 if (row.site_id !== photo.siteId) throw Error('사진 현장 정보가 일치하지 않습니다.');
 rows.set(photo.id, row);
 return row;
}

/** 뷰어 표시용 주소를 반환합니다. 2048px 표시용 사본이 있으면 우선 사용하고, 방금 업로드한 파일은 로컬 Blob URL로 즉시 반환합니다. */
export async function photoOriginalUrl(
 photo: SitePhoto,
 options?: { refreshRow?: boolean; forceOriginal?: boolean },
): Promise<PhotoOriginalUrlResult> {
 if (!cloudStorageEnabled()) {
  const blob = await local.photoBlob(photo, true);
  return { url: URL.createObjectURL(blob), revoke: true };
 }
 const row = await resolvePhotoRow(photo, Boolean(options?.refreshRow));
 const targetPath = options?.forceOriginal ? row.original_path : viewerPathOf(row);
 const recent = getRecentOriginalBlob(targetPath) ?? getRecentOriginalBlob(row.original_path);
 if (recent) {
  return { url: URL.createObjectURL(recent), revoke: true };
 }
 if (!options?.refreshRow && isViewerCopyPath(targetPath)) {
  const disk = await readDiskViewer(targetPath);
  if (disk) {
   return { url: URL.createObjectURL(disk), revoke: true };
  }
 }
 const storageBucket = bucket() as {
  presignDownload?: (path: string, opts?: { signal?: AbortSignal; force?: boolean }) => Promise<{ data: string | null; error: unknown }>;
 };
 if (typeof storageBucket.presignDownload === 'function') {
  const { data, error } = await timed(
   signal => storageBucket.presignDownload!(targetPath, { signal, force: Boolean(options?.refreshRow) }),
   READ_TIMEOUT_MESSAGE,
  );
  if (error || !data) throw dbError('서버 사진 주소를 불러오지 못했습니다.', error);
  return { url: data, revoke: false };
 }
 const blob = await photoBlob(photo, true);
 return { url: URL.createObjectURL(blob), revoke: true };
}

/** 뷰어에서 로드 완료된 2048px 사본을 브라우저 HTTP 캐시에서 읽어 Cache API 디스크 캐시에 보관합니다. */
export async function cachePhotoViewerFromUrl(photo: SitePhoto, signedUrl: string): Promise<void> {
 if (
  !cloudStorageEnabled() ||
  !signedUrl ||
  typeof window === 'undefined' ||
  !('caches' in window) ||
  !window.caches ||
  typeof fetch !== 'function'
 ) return;
 const row = rows.get(photo.id);
 const targetPath = row ? viewerPathOf(row) : '';
 if (!isViewerCopyPath(targetPath) || inFlightViewerCacheWrites.has(targetPath)) return;
 inFlightViewerCacheWrites.add(targetPath);
 try {
  if (await readDiskViewer(targetPath)) return;
  const res = await fetch(signedUrl, { method: 'GET' });
  if (res.ok) await writeDiskViewer(targetPath, await res.blob());
 } catch {
  // 디스크 캐시 저장은 보조 최적화이므로 실패 시 조용히 무시한다.
 } finally {
  inFlightViewerCacheWrites.delete(targetPath);
 }
}

/** 호버 또는 뷰어 인접 사진(최대 2장)의 표시용 이미지를 브라우저 HTTP 캐시에 미리 적재합니다. */
export async function preloadPhotoOriginals(photos: SitePhoto[]): Promise<void> {
 if (!cloudStorageEnabled() || !photos.length || typeof Image === 'undefined') return;
 const targets = photos.slice(0, 2);
 try {
  await prefetchPhotoViewerUrls(targets);
  await Promise.all(targets.map(async photo => {
   const row = rows.get(photo.id);
   if (!row) return;
   const targetPath = viewerPathOf(row);
   if (getRecentOriginalBlob(targetPath) || getRecentOriginalBlob(row.original_path)) return;
   const result = await photoOriginalUrl(photo);
   if (result.revoke) {
    URL.revokeObjectURL(result.url);
    return;
   }
   if (preloadedImageUrls.has(result.url)) return;
   preloadedImageUrls.add(result.url);
   if (preloadedImageUrls.size > PRELOADED_URL_MAX) {
    const oldest = preloadedImageUrls.values().next().value;
    if (oldest) preloadedImageUrls.delete(oldest);
   }
   const img = new Image();
   img.crossOrigin = 'anonymous';
   img.decoding = 'async';
   img.onload = () => { void cachePhotoViewerFromUrl(photo, result.url); };
   img.src = result.url;
  }));
 } catch {
  // 선행 로드는 보조 최적화이므로 실패 시 뷰어 진입 경로에서 정상 로드합니다.
 }
}
// 원본 보관 지연: photos of every site (not marked deleted) whose original still waits on the server for the office PC,
// and when the oldest of them was uploaded. null in browser-only mode, where nothing is archived.
export type PendingArchive={count:number;oldest:number};
const PENDING_ARCHIVE_CACHE_KEY='cp_photo_pending_archive_cache_v1';
const PENDING_ARCHIVE_CACHE_TTL_MS=5*60*1000;
let pendingArchiveMemCache:{value:PendingArchive;at:number}|null=null;
let pendingArchiveInFlight:Promise<PendingArchive|null>|null=null;

function readCachedPendingArchive(now=Date.now()):PendingArchive|null{
 if(pendingArchiveMemCache && now-pendingArchiveMemCache.at<=PENDING_ARCHIVE_CACHE_TTL_MS)return pendingArchiveMemCache.value;
 if(typeof window==='undefined'||!window.localStorage)return null;
 try{
  const raw=window.localStorage.getItem(PENDING_ARCHIVE_CACHE_KEY);
  if(!raw)return null;
  const parsed=JSON.parse(raw) as {value?:PendingArchive;at?:number};
  if(parsed?.value && typeof parsed.value.count==='number' && typeof parsed.value.oldest==='number' && typeof parsed.at==='number' && now-parsed.at<=PENDING_ARCHIVE_CACHE_TTL_MS){
   pendingArchiveMemCache={value:parsed.value,at:parsed.at};
   return parsed.value;
  }
 }catch{
  // 저장소 읽기 실패 시 서버에서 직접 조회한다.
 }
 return null;
}

function writeCachedPendingArchive(value:PendingArchive,at=Date.now()):void{
 pendingArchiveMemCache={value,at};
 if(typeof window==='undefined'||!window.localStorage)return;
 try{window.localStorage.setItem(PENDING_ARCHIVE_CACHE_KEY,JSON.stringify({value,at}));}
 catch{
  // 시크릿 모드·저장 공간 제한 시 메모리 캐시만 유지한다.
 }
}

/** 사진 업로드·삭제 후 다음 조회에서 최신 보관 대기 현황을 다시 계산하도록 캐시를 비웁니다. */
export function invalidatePendingArchiveCache():void{
 pendingArchiveMemCache=null;
 if(typeof window==='undefined'||!window.localStorage)return;
 try{window.localStorage.removeItem(PENDING_ARCHIVE_CACHE_KEY);}catch{/* 무시 */}
}

function parsePendingArchiveData(data:unknown):PendingArchive{
 if(data && !Array.isArray(data) && typeof data==='object' && 'count' in data){
  const obj=data as {count?:unknown;oldest?:unknown};
  const count=Math.max(0,Number(obj.count??0)||0);
  const oldest=count>0?(Number(obj.oldest??0)||0):0;
  return {count,oldest};
 }
 const waiting=((Array.isArray(data)?data:[]) as {created:unknown;deleted:unknown}[]).filter(r=>typeof r.deleted!=='number'&&typeof r.created==='number').map(r=>r.created as number);
 return {count:waiting.length,oldest:waiting.length?Math.min(...waiting):0};
}

export async function pendingArchive(force=false):Promise<PendingArchive|null>{
 if(!cloudStorageEnabled())return null;
 if(!force){
  const cached=readCachedPendingArchive();
  if(cached)return cached;
  if(pendingArchiveInFlight)return pendingArchiveInFlight;
 }
 const run=(async():Promise<PendingArchive|null>=>{
  const {data,error}=await timed(signal=>supabase.from('site_photos').select('created:metadata->createdAt,deleted:metadata->deletedAt').is('archived_at',null).abortSignal(signal).limit(10000),READ_TIMEOUT_MESSAGE);
  if(error)throw Error('원본 보관 상태를 불러오지 못했습니다. '+error.message);
  const result=parsePendingArchiveData(data);
  writeCachedPendingArchive(result);
  return result;
 })();
 pendingArchiveInFlight=run;
 try{return await run;}finally{if(pendingArchiveInFlight===run)pendingArchiveInFlight=null;}
}
// The archive runs every evening at 19:00 and at sign-in, so a wait past 48 hours means the office PC or its SSD needs a look.
// days counts whole days waited (49h → 2, "2일째").
const ARCHIVE_LATE_MS=48*3600000;
export function archiveDelay(pending:PendingArchive|null,now:number):{days:number;count:number;oldest:number}|null{
 if(!pending?.count)return null;
 const waited=now-pending.oldest;
 return waited>ARCHIVE_LATE_MS?{days:Math.floor(waited/86400000),count:pending.count,oldest:pending.oldest}:null;
}
// Where the original is: null while it is still on the server, the archive PC's path once moved; undefined in browser-only mode.
export function photoArchive(photo:SitePhoto):{path:string}|null|undefined{
 if(!cloudStorageEnabled())return undefined;
 const row=rows.get(photo.id);
 return row?.archived_at?{path:row.archive_name||''}:null;
}
// 서버 DB에 이미 로드된 원본 SHA-256 해시를 조회해 업로드 전 중복 사진 판별에 사용한다.
export function photoHash(photo:Pick<SitePhoto,'id'>):string|undefined{
 if(!cloudStorageEnabled())return undefined;
 return rows.get(photo.id)?.original_hash;
}
async function changePhotos(photos:SitePhoto[],transform:(photo:SitePhoto)=>SitePhoto){
 if(!photos.length||photos.length>1000||photos.some(p=>p.siteId!==photos[0].siteId))throw Error('같은 현장 사진을 1~1000장 선택해주세요.');
 const changes=photos.map(photo=>({id:photo.id,site_id:photo.siteId,expected:photo,next:transform(photo)}));
 const {error}=await timed(signal=>supabase.rpc('update_site_photo_metadata',{changes}).abortSignal(signal),WRITE_TIMEOUT_MESSAGE);
 // The function stops the whole batch when a photo no longer matches what this page showed: a 막힘, not a fault.
 if(error&&/changed elsewhere/i.test(error.message))throw Error('사진 정보를 저장하지 못했습니다. 다른 화면에서 변경했는지 확인 후 새로고침해주세요.');
 if(error)throw dbError('사진 정보를 저장하지 못했습니다. 선택은 그대로입니다.',error,{changes});
 for(const c of changes){const row=rows.get(c.id);if(row)rows.set(c.id,{...row,metadata:c.next});}
 clearCachedPhotoList(photos[0]?.siteId);
}
export async function markPhotosDeleted(photos:SitePhoto[],deleted:boolean){
 if(!cloudStorageEnabled())return local.markPhotosDeleted(photos,deleted);
 const deletedAt=Date.now(),deletionBatchId=crypto.randomUUID();
 const result=await changePhotos(photos,p=>{if(deleted?!!p.deletedAt:!p.deletedAt)throw Error('삭제 상태가 바뀌었습니다. 새로고침해주세요.');const next={...p};if(deleted){next.deletedAt=deletedAt;next.deletionBatchId=deletionBatchId;}else{delete next.deletedAt;delete next.deletionBatchId;}return next;});
 invalidatePhotoStorageUsageCache();
 invalidatePendingArchiveCache();
 return result;
}
export async function updatePhotoLocations(photos:SitePhoto[],building:string,floor:string,detail?:string){
 if(!cloudStorageEnabled())return local.updatePhotoLocations(photos,building,floor,detail);
 building=normalizePhotoBuilding(building);floor=normalizePhotoFloor(floor);if(!building||!floor)throw Error('동·구역과 층을 모두 입력해주세요.');
 const trimmedDetail=detail===undefined?undefined:detail.trim();
 return changePhotos(photos,p=>{if(p.deletedAt)throw Error('삭제된 사진입니다.');const next:SitePhoto={...p,building,floor};if(trimmedDetail!==undefined){if(trimmedDetail)next.detail=trimmedDetail;else delete next.detail;}return next;});
}
export const updatePhotoLocation=(photo:SitePhoto,building:string,floor:string,detail?:string)=>updatePhotoLocations([photo],building,floor,detail);
