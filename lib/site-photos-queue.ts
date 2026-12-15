import type { PhotoCategory } from './photo-vaults';

export const PHOTO_RETRY_DB_NAME = 'cp_photo_retry_queue_v1';
export const PHOTO_RETRY_STORE = 'pending';
export const PHOTO_RETRY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PHOTO_RETRY_MAX_PER_SITE = 30;

export interface QueuedPhotoMeta {
  iso: string;
  building: string;
  floor: string;
  detailValue: string;
  vault: PhotoCategory;
}

export interface QueuedPhotoItem {
  id: string;
  siteId: string;
  file: File;
  error: string;
  meta: QueuedPhotoMeta;
  failedAt: number;
}

export interface QueuedPhotoRecord {
  id: string;
  siteId: string;
  name: string;
  type: string;
  lastModified: number;
  blob: Blob;
  error: string;
  meta: QueuedPhotoMeta;
  failedAt: number;
}

/** 실패 큐 항목의 고유 키를 생성한다. */
export function createQueueItemId(now = Date.now(), rand = Math.random()): string {
  const suffix = Math.floor(rand * 1_000_000).toString(36).padStart(4, '0');
  return `q_${now.toString(36)}_${suffix}`;
}

/** 7일 보관 기한을 넘긴 실패 항목을 분리한다. */
export function pruneExpiredQueueItems<T extends { failedAt: number }>(
  items: T[],
  now = Date.now(),
  ttlMs = PHOTO_RETRY_TTL_MS,
): { active: T[]; expired: T[] } {
  const cutoff = now - ttlMs;
  const active: T[] = [];
  const expired: T[] = [];
  for (const item of items) {
    if (item.failedAt < cutoff) expired.push(item);
    else active.push(item);
  }
  return { active, expired };
}

/** 현장별 보관 상한을 넘기면 오래된 항목부터 정리하고 최신 항목을 유지한다. */
export function capQueueItems<T extends { failedAt: number }>(
  items: T[],
  max = PHOTO_RETRY_MAX_PER_SITE,
): { kept: T[]; dropped: T[] } {
  if (items.length <= max) return { kept: [...items], dropped: [] };
  const sorted = [...items].sort((a, b) => a.failedAt - b.failedAt);
  const dropCount = sorted.length - max;
  return { dropped: sorted.slice(0, dropCount), kept: sorted.slice(dropCount) };
}

/** IndexedDB 레코드를 업로드 가능한 File 객체로 복원한다. */
export function recordToQueuedItem(record: QueuedPhotoRecord): QueuedPhotoItem {
  const type = record.type || record.blob.type || 'image/jpeg';
  let file: File;
  if (typeof File === 'function') {
    file = new File([record.blob], record.name, { type, lastModified: record.lastModified || record.failedAt });
  } else {
    file = Object.assign(record.blob, {
      name: record.name,
      lastModified: record.lastModified || record.failedAt,
    }) as File;
  }
  return {
    id: record.id,
    siteId: record.siteId,
    file,
    error: record.error,
    meta: record.meta,
    failedAt: record.failedAt,
  };
}

/** 바이트 용량을 목록에 표시하기 쉬운 문자열로 바꾼다. */
export function formatQueueSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

function itemToRecord(item: QueuedPhotoItem): QueuedPhotoRecord {
  return {
    id: item.id,
    siteId: item.siteId,
    name: item.file.name || 'photo.jpg',
    type: item.file.type || 'image/jpeg',
    lastModified: item.file.lastModified || item.failedAt,
    blob: item.file,
    error: item.error,
    meta: item.meta,
    failedAt: item.failedAt,
  };
}

function openQueueDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(PHOTO_RETRY_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        const store = db.objectStoreNames.contains(PHOTO_RETRY_STORE)
          ? req.transaction?.objectStore(PHOTO_RETRY_STORE)
          : db.createObjectStore(PHOTO_RETRY_STORE, { keyPath: 'id' });
        if (store && !store.indexNames.contains('siteId')) {
          store.createIndex('siteId', 'siteId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readSiteRecords(db: IDBDatabase, siteId: string): Promise<QueuedPhotoRecord[]> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(PHOTO_RETRY_STORE, 'readonly');
      const idx = tx.objectStore(PHOTO_RETRY_STORE).index('siteId');
      const req = idx.getAll(siteId);
      req.onsuccess = () => resolve((req.result as QueuedPhotoRecord[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('임시 대기 사진 조회 실패'));
    } catch (error) {
      reject(error);
    }
  });
}

function runWriteTx(db: IDBDatabase, mutate: (store: IDBObjectStore) => void): Promise<boolean> {
  return new Promise(resolve => {
    try {
      const tx = db.transaction(PHOTO_RETRY_STORE, 'readwrite');
      mutate(tx.objectStore(PHOTO_RETRY_STORE));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/** 해당 현장에 남아 있는 미전송 사진 목록을 불러오고 만료 항목을 정리한다. */
export async function loadQueuedUploads(siteId: string, now = Date.now()): Promise<QueuedPhotoItem[]> {
  let db: IDBDatabase | null = null;
  try {
    db = await openQueueDb();
    if (!db) return [];
    const records = await readSiteRecords(db, siteId);
    const { active, expired } = pruneExpiredQueueItems(records, now);
    if (expired.length) {
      await runWriteTx(db, store => {
        for (const row of expired) store.delete(row.id);
      });
    }
    return active.sort((a, b) => a.failedAt - b.failedAt).map(recordToQueuedItem);
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

/** 실패한 사진을 현장별 대기열에 병합 저장하고 만료·상한 초과분을 정리한다. */
export async function saveQueuedUploads(
  siteId: string,
  items: QueuedPhotoItem[],
  now = Date.now(),
): Promise<boolean> {
  if (!items.length) return true;
  let db: IDBDatabase | null = null;
  try {
    db = await openQueueDb();
    if (!db) return false;
    const existing = await readSiteRecords(db, siteId);
    const merged = new Map<string, QueuedPhotoRecord>();
    for (const row of existing) merged.set(row.id, row);
    for (const item of items) merged.set(item.id, itemToRecord({ ...item, siteId }));
    const { active, expired } = pruneExpiredQueueItems(Array.from(merged.values()), now);
    const { kept, dropped } = capQueueItems(active);
    const toDelete = [...expired, ...dropped];
    return await runWriteTx(db, store => {
      for (const row of toDelete) store.delete(row.id);
      for (const row of kept) store.put(row);
    });
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

/** 전송에 성공하거나 사용자가 제외한 단일 항목을 대기열에서 제거한다. */
export async function removeQueuedUpload(id: string): Promise<boolean> {
  let db: IDBDatabase | null = null;
  try {
    db = await openQueueDb();
    if (!db) return false;
    return await runWriteTx(db, store => {
      store.delete(id);
    });
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

/** 해당 현장의 미전송 대기열을 모두 비운다. */
export async function clearQueuedUploads(siteId: string): Promise<boolean> {
  let db: IDBDatabase | null = null;
  try {
    db = await openQueueDb();
    if (!db) return false;
    const records = await readSiteRecords(db, siteId);
    if (!records.length) return true;
    return await runWriteTx(db, store => {
      for (const row of records) store.delete(row.id);
    });
  } catch {
    return false;
  } finally {
    db?.close();
  }
}
