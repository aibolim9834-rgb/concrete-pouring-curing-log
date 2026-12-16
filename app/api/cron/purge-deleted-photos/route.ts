import { getNeonSql, noStoreJson } from '@/lib/neon';
import { removeSitePhotoObjects } from '@/lib/storage-admin';

export const dynamic = 'force-dynamic';

function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return request.headers.get('authorization') === `Bearer ${secret}`;
}

async function runPurge(dryRun: boolean): Promise<Response> {
  const sql = getNeonSql();
  const extraReducedById = new Map<string, string>();
  if (!dryRun) {
    // 보관 전 삭제된 사진의 2048px 표시용 사본도 함께 정리할 수 있도록 삭제 전에 reduced_hash를 조회합니다.
    const candidates = await sql.query(
      `SELECT id, site_id, reduced_hash
         FROM public.site_photos
        WHERE jsonb_typeof(metadata->'deletedAt') = 'number'
          AND (metadata->>'deletedAt')::bigint < (extract(epoch from now() - interval '2 days') * 1000)::bigint
          AND reduced_hash IS NOT NULL`,
    );
    for (const c of candidates) {
      const hash = typeof c.reduced_hash === 'string' ? c.reduced_hash : '';
      if (/^[0-9a-f]{64}$/i.test(hash)) {
        extraReducedById.set(String(c.id), `${String(c.site_id)}/${String(c.id)}/reduced-2048-${hash}`);
      }
    }
  }
  const rows = await sql.query('SELECT id, original_path, thumbnail_path FROM public.purge_deleted_site_photos($1)', [dryRun]);
  if (dryRun) {
    return noStoreJson({ dry_run: true, photos: rows.map(r => String(r.id)) });
  }
  const paths = Array.from(new Set(rows.flatMap(r => {
    const id = String(r.id);
    const list = [String(r.original_path), String(r.thumbnail_path)];
    const extra = extraReducedById.get(id);
    if (extra) list.push(extra);
    return list;
  })));
  const { removed, failed } = await removeSitePhotoObjects(paths);
  return noStoreJson({ purgedPhotos: rows.length, removedFiles: removed, failedFiles: failed });
}

export async function GET(request: Request): Promise<Response> {
  try {
    if (!isAuthorizedCron(request)) return noStoreJson({ error: 'unauthorized' }, 401);
    const dryRun = new URL(request.url).searchParams.get('dry_run') === 'true';
    return await runPurge(dryRun);
  } catch (error) {
    return noStoreJson({ error: error instanceof Error ? error.message : '삭제 사진 정리에 실패했습니다.' }, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    if (!isAuthorizedCron(request)) return noStoreJson({ error: 'unauthorized' }, 401);
    const body = (await request.json().catch(() => ({}))) as { dry_run?: boolean };
    return await runPurge(body.dry_run === true);
  } catch (error) {
    return noStoreJson({ error: error instanceof Error ? error.message : '삭제 사진 정리에 실패했습니다.' }, 500);
  }
}
