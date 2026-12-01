// Read-only export of the cloud DB data: never inserts, updates or deletes server records.
// Usage: npm run backup:cloud                       -> Neon DB (if DATABASE_URL is set) or Supabase tables only
//        npm run backup:cloud -- --source=supabase  -> force reading from Supabase
//        npm run backup:cloud -- --photos           -> tables plus photo originals and thumbnails
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '../.env.local'), 'utf8')
    .split(/\r?\n/)
    .map(l => l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/))
    .filter(Boolean)
    .map(m => [m[1], m[2].replace(/^['"]|['"]$/g, '').trim()]),
);
const forceSupabase = process.argv.includes('--source=supabase');
const useNeon = !forceSupabase && Boolean(env.DATABASE_URL);
const withPhotos = process.argv.includes('--photos');
const tables = { sites: 'id', pouring_logs: 'id', pouring_progress: 'site_id', site_photos: 'id' };

async function readFromSupabase(client) {
  const data = {};
  for (const [name, key] of Object.entries(tables)) {
    const head = await client.from(name).select('*', { count: 'exact', head: true });
    if (head.error) throw head.error;
    const rows = [];
    for (let start = 0; ; start += 500) {
      const { data: chunk, error } = await client.from(name).select('*').order(key).range(start, start + 499);
      if (error) throw error;
      rows.push(...chunk);
      if (chunk.length < 500) break;
    }
    if (rows.length !== head.count) throw Error(`${name} 건수가 맞지 않습니다(서버 ${head.count}, 받은 ${rows.length}). 다시 실행해주세요.`);
    data[name] = rows;
  }
  return data;
}

async function readFromNeon(url) {
  const { neon } = require('@neondatabase/serverless');
  const sql = neon(url);
  const [sites, pouring_logs, pouring_progress, site_photos] = await Promise.all([
    sql.query('SELECT id, name, code, address, created_at, status, closed_at::text AS closed_at, report_options, weather_area FROM public.sites ORDER BY id ASC'),
    sql.query('SELECT id, site_id, category, date::text AS date, building, floor, member_type, min_temp, max_temp, weather, remicon_company, strength, volume, curing_watering, curing_protection, remarks, created_at FROM public.pouring_logs ORDER BY id ASC'),
    sql.query('SELECT site_id, document, revision FROM public.pouring_progress ORDER BY site_id ASC'),
    sql.query('SELECT * FROM public.site_photos ORDER BY id ASC'),
  ]);
  return { sites, pouring_logs, pouring_progress, site_photos };
}

(async () => {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const dir = path.join(__dirname, '../backups', `cloud-${stamp}`);
  const useNeonStorage = !forceSupabase && Boolean(env.NEON_S3_ENDPOINT && env.NEON_S3_ACCESS_KEY_ID && env.NEON_S3_SECRET_ACCESS_KEY);
  let sbClient = null;
  if (!useNeon || (withPhotos && !useNeonStorage)) {
    if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
      throw Error('.env.local에 NEXT_PUBLIC_SUPABASE_URL과 NEXT_PUBLIC_SUPABASE_ANON_KEY가 필요합니다.');
    }
    sbClient = require('@supabase/supabase-js').createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false } });
  }
  let neonS3 = null;
  if (withPhotos && useNeonStorage) {
    const { S3Client } = require('@aws-sdk/client-s3');
    neonS3 = new S3Client({
      region: env.NEON_S3_REGION || 'ap-southeast-1',
      endpoint: env.NEON_S3_ENDPOINT,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      credentials: { accessKeyId: env.NEON_S3_ACCESS_KEY_ID, secretAccessKey: env.NEON_S3_SECRET_ACCESS_KEY },
    });
  }
  const data = useNeon ? await readFromNeon(env.DATABASE_URL) : await readFromSupabase(sbClient);
  const projectHost = useNeon ? new URL(env.DATABASE_URL).host : new URL(env.NEXT_PUBLIC_SUPABASE_URL).host;
  let photos = 0;
  if (withPhotos) {
    const { GetObjectCommand } = neonS3 ? require('@aws-sdk/client-s3') : {};
    const bucket = env.NEON_S3_BUCKET || 'site-photos';
    for (const row of data.site_photos) {
      for (const [file, hash] of [[row.original_path, row.original_hash], [row.thumbnail_path, null]]) {
        let bytes;
        if (neonS3) {
          const res = await neonS3.send(new GetObjectCommand({ Bucket: bucket, Key: file }));
          bytes = Buffer.from(await res.Body.transformToByteArray());
        } else {
          const { data: blob, error } = await sbClient.storage.from('site-photos').download(file);
          if (error) throw error;
          bytes = Buffer.from(await blob.arrayBuffer());
        }
        if (hash && !row.archived_at && crypto.createHash('sha256').update(bytes).digest('hex') !== hash) {
          throw Error(`사진 원본 해시가 다릅니다: ${file}`);
        }
        const target = path.join(dir, 'photos', ...file.split('/'));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, bytes);
        photos++;
      }
    }
  }
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify({ format: 'con1-cloud-backup', version: 1, createdAt: new Date().toISOString(), project: projectHost, counts, photoFiles: photos, tables: data }, null, 2));
  console.log(`백업 완료 (${useNeon ? 'Neon' : 'Supabase'}): ${dir}`);
  console.log(Object.entries(counts).map(([k, v]) => `${k} ${v}건`).join(' · ') + (withPhotos ? ` · 사진 파일 ${photos}개` : ' · 사진 파일 제외(--photos로 포함)'));
})().catch(error => { console.error(error.message || error); process.exitCode = 1; });
