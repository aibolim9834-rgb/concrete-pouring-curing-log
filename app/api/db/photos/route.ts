import { dbErrorResponse, getNeonSql, noStoreJson, toIsoStringOrNull } from '@/lib/neon';
import { invalidateNeonBucketUsageCache } from '@/lib/neon-storage';

export const dynamic = 'force-dynamic';

function normalizePhotoRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    id: String(row.id),
    site_id: String(row.site_id),
    metadata: row.metadata,
    original_path: String(row.original_path),
    thumbnail_path: String(row.thumbnail_path),
    original_hash: String(row.original_hash),
    archived_at: toIsoStringOrNull(row.archived_at),
    archive_name: row.archive_name == null ? null : String(row.archive_name),
    reduced_hash: row.reduced_hash == null ? null : String(row.reduced_hash),
    original_removal_pending: row.original_removal_pending == null ? null : String(row.original_removal_pending),
  };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const mode = params.get('mode');
    const id = params.get('id');
    const siteId = params.get('siteId');
    const sql = getNeonSql();

    if (mode === 'pending-archive') {
      if (params.get('summary') === '1') {
        const rows = await sql.query(
          `SELECT COUNT(*)::int AS count,
                  COALESCE(MIN(FLOOR((metadata->>'createdAt')::numeric)::bigint), 0)::bigint AS oldest
             FROM public.site_photos
            WHERE archived_at IS NULL
              AND jsonb_typeof(metadata->'deletedAt') IS DISTINCT FROM 'number'
              AND jsonb_typeof(metadata->'createdAt') = 'number'`,
        );
        const row = (rows[0] as Record<string, unknown> | undefined) ?? {};
        return noStoreJson({
          data: { count: Number(row.count ?? 0), oldest: Number(row.oldest ?? 0) },
          error: null,
        });
      }
      const rows = await sql.query(
        `SELECT metadata->'createdAt' AS created, metadata->'deletedAt' AS deleted
           FROM public.site_photos
          WHERE archived_at IS NULL
          LIMIT 10000`,
      );
      return noStoreJson({ data: rows, error: null });
    }
    if (mode === 'unarchived') {
      const rows = await sql.query(
        `SELECT id, site_id, metadata, original_path, thumbnail_path, original_hash,
                archived_at, archive_name, reduced_hash, original_removal_pending
           FROM public.site_photos
          WHERE archived_at IS NULL
          ORDER BY id ASC`,
      );
      return noStoreJson({ data: rows.map(r => normalizePhotoRow(r as Record<string, unknown>)), error: null });
    }
    if (id && siteId) {
      const rows = await sql.query(
        `SELECT * FROM public.site_photos WHERE id = $1 AND site_id = $2::uuid`,
        [id, siteId],
      );
      const data = rows[0] ? normalizePhotoRow(rows[0] as Record<string, unknown>) : null;
      return noStoreJson({ data, error: null });
    }
    if (id) {
      const rows = await sql.query('SELECT * FROM public.site_photos WHERE id = $1', [id]);
      const data = rows[0] ? normalizePhotoRow(rows[0] as Record<string, unknown>) : null;
      return noStoreJson({ data, error: null });
    }
    if (!siteId) {
      return noStoreJson({ data: null, error: { code: '22P02', message: '현장 ID가 필요합니다.' } }, 400);
    }
    const fromParam = params.get('from');
    const toParam = params.get('to');
    if (fromParam !== null && toParam !== null) {
      const offset = Math.max(0, Number(fromParam) || 0);
      const limit = Math.max(1, Math.min(1000, (Number(toParam) || 499) - offset + 1));
      const rows = await sql.query(
        'SELECT * FROM public.site_photos WHERE site_id = $1::uuid ORDER BY id ASC LIMIT $2 OFFSET $3',
        [siteId, limit, offset],
      );
      return noStoreJson({ data: rows.map(r => normalizePhotoRow(r as Record<string, unknown>)), error: null });
    }
    const rows = await sql.query(
      'SELECT * FROM public.site_photos WHERE site_id = $1::uuid ORDER BY id ASC',
      [siteId],
    );
    return noStoreJson({ data: rows.map(r => normalizePhotoRow(r as Record<string, unknown>)), error: null });
  } catch (error) {
    return dbErrorResponse(error, '사진 정보를 불러오지 못했습니다.');
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const reducedHash = typeof body.reduced_hash === 'string' && /^[0-9a-f]{64}$/i.test(body.reduced_hash)
      ? body.reduced_hash.toLowerCase()
      : null;
    const sql = getNeonSql();
    await sql.query(
      `INSERT INTO public.site_photos (id, site_id, metadata, original_path, thumbnail_path, original_hash, reduced_hash)
       VALUES ($1, $2::uuid, $3::jsonb, $4, $5, $6, $7)`,
      [body.id, body.site_id, JSON.stringify(body.metadata), body.original_path, body.thumbnail_path, body.original_hash, reducedHash],
    );
    invalidateNeonBucketUsageCache();
    return noStoreJson({ data: { id: body.id }, error: null });
  } catch (error) {
    return dbErrorResponse(error, '사진 정보 저장에 실패했습니다.');
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as { changes?: unknown };
    const sql = getNeonSql();
    await sql.query('SELECT public.update_site_photo_metadata($1::jsonb)', [JSON.stringify(body.changes ?? [])]);
    return noStoreJson({ data: { ok: true }, error: null });
  } catch (error) {
    return dbErrorResponse(error, '사진 정보 수정에 실패했습니다.');
  }
}
