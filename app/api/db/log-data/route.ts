import { dbErrorResponse, getNeonSql, normalizeLogRow, normalizeSiteRow, noStoreJson } from '@/lib/neon';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    const sql = getNeonSql();
    const [siteRows, logRows] = await Promise.all([
      sql.query(
        `SELECT id, name, code, address, created_at, status, closed_at::text AS closed_at, report_options, weather_area
           FROM public.sites
          ORDER BY name ASC, id ASC`,
      ),
      sql.query(
        `SELECT id, site_id, category, date::text AS date, building, floor, member_type,
                min_temp, max_temp, weather, remicon_company, strength, volume,
                curing_watering, curing_protection, remarks, created_at
           FROM public.pouring_logs
          ORDER BY date DESC, id ASC`,
      ),
    ]);
    return noStoreJson({
      sites: siteRows.map(row => normalizeSiteRow(row as Record<string, unknown>)),
      logs: logRows.map(row => normalizeLogRow(row as Record<string, unknown>)),
    });
  } catch (error) {
    return dbErrorResponse(error, 'DB 자료를 불러오지 못했습니다.');
  }
}
