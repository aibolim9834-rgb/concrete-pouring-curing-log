import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const PHOTO_PATH_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[A-Za-z0-9_-]{1,80}\/(original|thumbnail|reduced-2048)-[0-9a-f]{64}$/i;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const PRESIGN_UPLOAD_EXPIRES_SECONDS = 300;
const PRESIGN_DOWNLOAD_EXPIRES_SECONDS = 3600;
const DOWNLOAD_CACHE_CONTROL = 'private, max-age=3600, immutable';
const BUCKET_USAGE_TTL_MS = 60_000;

let cachedClient: S3Client | null = null;
let cachedKey = '';
let cachedBucketUsage: { data: { bytes: number; files: number }; expiresAt: number } | null = null;
let inflightBucketUsage: Promise<{ bytes: number; files: number }> | null = null;

/** 버킷 용량 집계 메모리 캐시를 비웁니다(업로드·삭제 시 호출). */
export function invalidateNeonBucketUsageCache(): void {
  cachedBucketUsage = null;
}

/** 서버 전용 Neon Object Storage(S3 호환) 클라이언트를 반환합니다. */
export function getNeonS3(): { client: S3Client; bucket: string } {
  const endpoint = process.env.NEON_S3_ENDPOINT?.trim();
  const region = process.env.NEON_S3_REGION?.trim() || 'ap-southeast-1';
  const bucket = process.env.NEON_S3_BUCKET?.trim() || 'site-photos';
  const accessKeyId = process.env.NEON_S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.NEON_S3_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !accessKeyId || !secretAccessKey) {
    throw new Error('Neon Object Storage 환경변수(NEON_S3_ENDPOINT/KEY)가 설정되지 않았습니다.');
  }
  const cacheKey = `${endpoint}|${region}|${accessKeyId}`;
  if (!cachedClient || cachedKey !== cacheKey) {
    cachedClient = new S3Client({
      region,
      endpoint,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      credentials: { accessKeyId, secretAccessKey },
    });
    cachedKey = cacheKey;
  }
  return { client: cachedClient, bucket };
}

export function isValidPhotoPath(objectPath: string): boolean {
  return typeof objectPath === 'string' && PHOTO_PATH_PATTERN.test(objectPath);
}

export function isAllowedPhotoMime(contentType: string): boolean {
  return ALLOWED_MIME_TYPES.has(contentType);
}

export function isAllowedPhotoSize(size: unknown): boolean {
  return size == null || (typeof size === 'number' && Number.isFinite(size) && size > 0 && size <= MAX_UPLOAD_BYTES);
}

/** 객체 존재 여부와 ETag/크기를 조회합니다. */
export async function headNeonPhotoObject(
  objectPath: string,
): Promise<{ exists: boolean; size?: number; etag?: string }> {
  const { client, bucket } = getNeonS3();
  try {
    const res = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: objectPath }));
    const etag = res.ETag ? res.ETag.replace(/^"|"$/g, '').toLowerCase() : undefined;
    return { exists: true, size: res.ContentLength, etag };
  } catch (error) {
    const meta = (error as { $metadata?: { httpStatusCode?: number }; name?: string }) ?? {};
    if (meta.$metadata?.httpStatusCode === 404 || meta.name === 'NotFound') {
      return { exists: false };
    }
    throw error;
  }
}

/** 브라우저/아카이브 PC 직접 업로드용 Presigned PUT URL을 발급합니다. */
export async function presignNeonUpload(objectPath: string, contentType: string): Promise<string> {
  invalidateNeonBucketUsageCache();
  const { client, bucket } = getNeonS3();
  const cmd = new PutObjectCommand({ Bucket: bucket, Key: objectPath, ContentType: contentType });
  return getSignedUrl(client, cmd, { expiresIn: PRESIGN_UPLOAD_EXPIRES_SECONDS });
}

/** 브라우저/아카이브 PC 직접 다운로드용 Presigned GET URL을 발급합니다. */
export async function presignNeonDownload(objectPath: string): Promise<string> {
  const { client, bucket } = getNeonS3();
  const cmd = new GetObjectCommand({
    Bucket: bucket,
    Key: objectPath,
    ResponseCacheControl: DOWNLOAD_CACHE_CONTROL,
  });
  return getSignedUrl(client, cmd, { expiresIn: PRESIGN_DOWNLOAD_EXPIRES_SECONDS });
}

/** 서버에서 Neon Object Storage 파일을 직접 읽어옵니다(아카이브 검증용). */
export async function downloadNeonPhotoObject(objectPath: string): Promise<ArrayBuffer | null> {
  const { client, bucket } = getNeonS3();
  try {
    const res = await client.send(new GetObjectCommand({ Bucket: bucket, Key: objectPath }));
    if (!res.Body) return null;
    const bytes = await res.Body.transformToByteArray();
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  } catch (error) {
    const meta = (error as { $metadata?: { httpStatusCode?: number }; name?: string }) ?? {};
    if (meta.$metadata?.httpStatusCode === 404 || meta.name === 'NoSuchKey') return null;
    throw error;
  }
}

/** Neon Object Storage에서 파일 목록을 일괄 삭제합니다. */
export async function removeNeonPhotoObjects(paths: string[]): Promise<{ removed: number; failed: string[] }> {
  if (!paths.length) return { removed: 0, failed: [] };
  invalidateNeonBucketUsageCache();
  const { client, bucket } = getNeonS3();
  const failed: string[] = [];
  let removed = 0;
  for (let i = 0; i < paths.length; i += 500) {
    const batch = paths.slice(i, i + 500);
    try {
      const res = await client.send(new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: batch.map(Key => ({ Key })), Quiet: false },
      }));
      const errKeys = new Set((res.Errors ?? []).map(e => e.Key).filter((k): k is string => Boolean(k)));
      for (const k of Array.from(errKeys)) failed.push(k);
      removed += batch.length - errKeys.size;
    } catch {
      failed.push(...batch);
    }
  }
  return { removed, failed };
}

/** site-photos 버킷의 전체 용량(바이트)과 파일 수를 집계합니다(60초 인메모리 캐시·동시 요청 병합). */
export async function getNeonBucketUsage(): Promise<{ bytes: number; files: number }> {
  const now = Date.now();
  if (cachedBucketUsage && now < cachedBucketUsage.expiresAt) {
    return cachedBucketUsage.data;
  }
  if (inflightBucketUsage) {
    return inflightBucketUsage;
  }
  const run = (async (): Promise<{ bytes: number; files: number }> => {
    const { client, bucket } = getNeonS3();
    let bytes = 0;
    let files = 0;
    let token: string | undefined;
    do {
      const res = await client.send(new ListObjectsV2Command({
        Bucket: bucket,
        ContinuationToken: token,
        MaxKeys: 1000,
      }));
      for (const item of res.Contents ?? []) {
        bytes += item.Size ?? 0;
        files += 1;
      }
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);
    const data = { bytes, files };
    cachedBucketUsage = { data, expiresAt: Date.now() + BUCKET_USAGE_TTL_MS };
    return data;
  })();
  inflightBucketUsage = run;
  try {
    return await run;
  } finally {
    if (inflightBucketUsage === run) inflightBucketUsage = null;
  }
}
