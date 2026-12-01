import { dbErrorResponse, getNeonSql, normalizeLogRow, normalizeSiteRow, noStoreJson, toIsoStringOrNull } from '@/lib/neon';

export const dynamic = 'force-dynamic';

/** 사무실 PC 백업(tools/photo-archive/site-backup.mjs)용 전체 테이블 스냅샷을 반환합니다. */
export async function GET(request: Request): Promise<Response> {
  try {
    const secret = request.headers.get('x-archive-secret') ?? '';
    const sql = getNeonSql();
    const authRows = await sql.query('SELECT public.photo_archive_secret_matches($1) AS ok', [secret]);
    if (authRows[0]?.ok !== true) {
      return noStoreJson({ error: 'forbidden' }, 403);
    }
    const [sites, logs, progress, photos] = await Promise.all([
      sql.query(
        `SELECT id, name, code, address, created_at, status, closed_at::text AS closed_at, report_options, weather_area
           FROM public.sites ORDER BY id ASC`,
      ),
      sql.query(
        `SELECT id, site_id, category, date::text AS date, building, floor, member_type,
                min_temp, max_temp, weather, remicon_company, strength, volume,
                curing_watering, curing_protection, remarks, created_at
           FROM public.pouring_logs ORDER BY id ASC`,
      ),
      sql.query('SELECT site_id, document, revision FROM public.pouring_progress ORDER BY site_id ASC'),
      sql.query('SELECT * FROM public.site_photos ORDER BY id ASC'),
    ]);
    return noStoreJson({
      tables: {
        sites: sites.map(r => normalizeSiteRow(r as Record<string, unknown>)),
        pouring_logs: logs.map(r => normalizeLogRow(r as Record<string, unknown>)),
        pouring_progress: progress,
        site_photos: photos.map(r => {
          const row = r as Record<string, unknown>;
          return { ...row, archived_at: toIsoStringOrNull(row.archived_at) };
        }),
      },
    });
  } catch (error) {
    return dbErrorResponse(error, '현장 백업 자료 조회에 실패했습니다.');
  }
}
