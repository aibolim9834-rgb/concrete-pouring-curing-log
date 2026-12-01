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
  const rows = await sql.query('SELECT id, original_path, thumbnail_path FROM public.purge_deleted_site_photos($1)', [dryRun]);
  if (dryRun) {
    return noStoreJson({ dry_run: true, photos: rows.map(r => String(r.id)) });
  }
  const paths = rows.flatMap(r => [String(r.original_path), String(r.thumbnail_path)]);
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
