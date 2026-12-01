// Supabase Storage(site-photos) -> Neon Object Storage(site-photos) 무손실 복사·증분 동기화·전수 검증 스크립트
// 사용법:
//   node scripts/migrate-photos-to-neon.cjs          -> 누락 파일 복사 + 전수 검증 (멱등/증분)
//   node scripts/migrate-photos-to-neon.cjs --verify -> 복사 없이 전수 존재·크기 검증만 실행
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { neon } = require('@neondatabase/serverless');
const { S3Client, ListObjectsV2Command, PutObjectCommand } = require('@aws-sdk/client-s3');

const verifyOnly = process.argv.includes('--verify');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '../.env.local'), 'utf8')
    .split(/\r?\n/)
    .map(l => l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/))
    .filter(Boolean)
    .map(m => [m[1], m[2].replace(/^['"]|['"]$/g, '').trim()]),
);

const required = ['DATABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'NEON_S3_ENDPOINT', 'NEON_S3_REGION', 'NEON_S3_BUCKET', 'NEON_S3_ACCESS_KEY_ID', 'NEON_S3_SECRET_ACCESS_KEY'];
for (const k of required) {
  if (!env[k]) throw new Error(`.env.local에 ${k}가 필요합니다.`);
}

const sql = neon(env.DATABASE_URL);
const s3 = new S3Client({
  region: env.NEON_S3_REGION,
  endpoint: env.NEON_S3_ENDPOINT,
  forcePathStyle: true,
  requestChecksumCalculation: 'WHEN_REQUIRED',
  credentials: { accessKeyId: env.NEON_S3_ACCESS_KEY_ID, secretAccessKey: env.NEON_S3_SECRET_ACCESS_KEY },
});
const bucket = env.NEON_S3_BUCKET;

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const md5 = buf => crypto.createHash('md5').update(buf).digest('hex');

async function listAllNeonObjects() {
  const map = new Map();
  let token;
  do {
    const res = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token, MaxKeys: 1000 }));
    for (const item of res.Contents ?? []) {
      if (item.Key) map.set(item.Key, { size: item.Size ?? 0, etag: (item.ETag ?? '').replace(/^"|"$/g, '').toLowerCase() });
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (token);
  return map;
}

async function downloadFromSupabase(objectPath) {
  const encoded = objectPath.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/site-photos/${encoded}`, {
    headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, Authorization: `Bearer ${env.NEXT_PUBLIC_SUPABASE_ANON_KEY}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Supabase 다운로드 실패 (${res.status}): ${objectPath}`);
  const contentType = res.headers.get('content-type') || 'image/jpeg';
  const buf = Buffer.from(await res.arrayBuffer());
  return { buf, contentType };
}

(async () => {
  const started = Date.now();
  const rows = await sql.query('SELECT id, original_path, thumbnail_path, original_hash, reduced_hash, archived_at FROM public.site_photos ORDER BY id ASC');
  const tasks = [];
  for (const r of rows) {
    const expectedOrigSha = r.archived_at ? (r.reduced_hash || null) : r.original_hash;
    tasks.push({ key: r.original_path, expectedSha: expectedOrigSha });
    tasks.push({ key: r.thumbnail_path, expectedSha: null });
  }

  let existing = await listAllNeonObjects();
  const missing = tasks.filter(t => !existing.has(t.key));
  console.log(`DB 사진 ${rows.length}장 (파일 ${tasks.length}개) · Neon 기존 ${existing.size}개 · 복사 대상 ${missing.length}개`);

  if (!verifyOnly && missing.length > 0) {
    let idx = 0, copied = 0, bytes = 0;
    const concurrency = 8;
    async function worker() {
      while (true) {
        const current = idx++;
        if (current >= missing.length) return;
        const item = missing[current];
        const { buf, contentType } = await downloadFromSupabase(item.key);
        if (item.expectedSha && sha256(buf) !== item.expectedSha) {
          throw new Error(`SHA-256 불일치: ${item.key}`);
        }
        const expectedMd5 = md5(buf);
        const put = await s3.send(new PutObjectCommand({
          Bucket: bucket,
          Key: item.key,
          Body: buf,
          ContentType: contentType,
          CacheControl: 'public, max-age=31536000, immutable',
        }));
        const etag = (put.ETag ?? '').replace(/^"|"$/g, '').toLowerCase();
        if (etag && etag !== expectedMd5) {
          throw new Error(`Neon 업로드 ETag 불일치: ${item.key} (${etag} !== ${expectedMd5})`);
        }
        copied++;
        bytes += buf.length;
        if (copied % 100 === 0 || copied === missing.length) {
          console.log(`진행: ${copied}/${missing.length} (${(bytes / 1048576).toFixed(1)} MB)`);
        }
      }
    }
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    existing = await listAllNeonObjects();
  }

  // 전수 검증
  const stillMissing = tasks.filter(t => !existing.has(t.key));
  const emptyFiles = tasks.filter(t => (existing.get(t.key)?.size ?? 0) <= 0);
  let totalBytes = 0;
  for (const t of tasks) totalBytes += existing.get(t.key)?.size ?? 0;
  if (stillMissing.length || emptyFiles.length) {
    throw new Error(`검증 실패: 누락 ${stillMissing.length}개, 빈 파일 ${emptyFiles.length}개`);
  }
  console.log('PHOTOS_VERIFIED_OK:', JSON.stringify({
    photos: rows.length,
    files: tasks.length,
    neonObjects: existing.size,
    totalMB: Number((totalBytes / 1048576).toFixed(2)),
    elapsedMs: Date.now() - started,
  }));
})().catch(e => { console.error(e.message || e); process.exit(1); });
