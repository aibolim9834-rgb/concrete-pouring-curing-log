import crypto from 'node:crypto';
import { getNeonSql, noStoreJson } from '@/lib/neon';
import { downloadSitePhotoObject, removeSitePhotoObjects } from '@/lib/storage-admin';

export const dynamic = 'force-dynamic';

const isText = (value: unknown, max = 600): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

const sha256Hex = (data: ArrayBuffer): string =>
  crypto.createHash('sha256').update(Buffer.from(data)).digest('hex');

async function removeOriginalAndClearPending(id: string, originalPath: string): Promise<boolean> {
  const { failed } = await removeSitePhotoObjects([originalPath]);
  if (failed.length > 0) return false;
  const sql = getNeonSql();
  const cleared = await sql.query(
    `UPDATE public.site_photos
        SET original_removal_pending = NULL
      WHERE id = $1 AND original_removal_pending = $2
      RETURNING id`,
    [id, originalPath],
  );
  return cleared.length > 0;
}

async function handleRetryRemovals(): Promise<Response> {
  const sql = getNeonSql();
  const rows = await sql.query(
    `SELECT id, original_removal_pending
       FROM public.site_photos
      WHERE original_removal_pending IS NOT NULL
      LIMIT 200`,
  );
  let removed = 0;
  for (const row of rows) {
    const id = String(row.id);
    const pendingPath = String(row.original_removal_pending);
    if (await removeOriginalAndClearPending(id, pendingPath)) removed++;
  }
  return noStoreJson({ pending: rows.length, removed });
}

async function handleArchive(body: Record<string, unknown>): Promise<Response> {
  const { id, original_path, original_hash, reduced_path, reduced_hash, archive_name } = body;
  if (![id, original_path, original_hash, reduced_path, reduced_hash].every(v => isText(v)) || !isText(archive_name, 1000)) {
    return noStoreJson({ error: 'missing fields' }, 400);
  }
  const sql = getNeonSql();
  const found = await sql.query(
    `SELECT id, site_id, metadata, original_path, original_hash, archived_at, reduced_hash
       FROM public.site_photos WHERE id = $1`,
    [id],
  );
  const row = found[0] as Record<string, unknown> | undefined;
  if (!row) return noStoreJson({ error: 'not found' }, 404);
  if (row.archived_at) return noStoreJson({ error: 'already archived' }, 409);
  if (row.original_path !== original_path || row.original_hash !== original_hash) {
    return noStoreJson({ error: 'photo changed' }, 409);
  }
  const meta = row.metadata as Record<string, unknown> | null;
  if (typeof meta?.deletedAt === 'number') return noStoreJson({ error: 'photo deleted' }, 409);
  if (reduced_path !== `${String(row.site_id)}/${String(row.id)}/reduced-2048-${String(reduced_hash)}`) {
    return noStoreJson({ error: 'unexpected reduced path' }, 400);
  }
  const reducedBuf = await downloadSitePhotoObject(String(reduced_path));
  if (!reducedBuf) return noStoreJson({ error: 'reduced copy missing' }, 400);
  if (reducedBuf.byteLength === 0 || sha256Hex(reducedBuf) !== reduced_hash) {
    return noStoreJson({ error: 'reduced copy does not match' }, 400);
  }
  const prevReducedHash = typeof row.reduced_hash === 'string' && /^[0-9a-f]{64}$/i.test(row.reduced_hash)
    ? row.reduced_hash
    : null;
  const switched = await sql.query(
    `UPDATE public.site_photos
        SET original_path = $2, reduced_hash = $3, archived_at = NOW(),
            archive_name = $4, original_removal_pending = $5
      WHERE id = $1 AND archived_at IS NULL AND original_path = $5
      RETURNING id`,
    [row.id, reduced_path, reduced_hash, archive_name, row.original_path],
  );
  if (!switched.length) return noStoreJson({ error: 'photo changed' }, 409);
  const removed = await removeOriginalAndClearPending(String(row.id), String(row.original_path));
  // 업로드 시 생성해 둔 기존 2048px 사본이 다른 해시의 사본으로 교체된 경우 구 사본도 함께 정리합니다.
  if (prevReducedHash && prevReducedHash !== reduced_hash) {
    const staleReducedPath = `${String(row.site_id)}/${String(row.id)}/reduced-2048-${prevReducedHash}`;
    if (staleReducedPath !== String(row.original_path) && staleReducedPath !== String(reduced_path)) {
      await removeSitePhotoObjects([staleReducedPath]).catch(() => {});
    }
  }
  return noStoreJson({ archived: true, removed });
}

export async function POST(request: Request): Promise<Response> {
  try {
    const secret = request.headers.get('x-archive-secret') ?? '';
    const sql = getNeonSql();
    const allowed = await sql.query('SELECT public.photo_archive_secret_matches($1) AS ok', [secret]);
    if (allowed[0]?.ok !== true) return noStoreJson({ error: 'forbidden' }, 403);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (body?.action === 'retry_removals') return handleRetryRemovals();
    if (body?.action === 'archive') return handleArchive(body);
    return noStoreJson({ error: 'unknown action' }, 400);
  } catch (error) {
    return noStoreJson({ error: error instanceof Error ? error.message : '원본 보관 처리에 실패했습니다.' }, 500);
  }
}
