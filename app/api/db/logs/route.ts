import { dbErrorResponse, getNeonSql, normalizeLogRow, noStoreJson } from '@/lib/neon';
import { normalizeProtection } from '@/lib/watering';

export const dynamic = 'force-dynamic';

const LOG_SELECT = `id, site_id, category, date::text AS date, building, floor, member_type,
  min_temp, max_temp, weather, remicon_company, strength, volume,
  curing_watering, curing_protection, remarks, created_at`;

export async function GET(request: Request): Promise<Response> {
  try {
    const sql = getNeonSql();
    const params = new URL(request.url).searchParams;
    const id = params.get('id');
    if (id) {
      const rows = await sql.query(`SELECT ${LOG_SELECT} FROM public.pouring_logs WHERE id = $1`, [id]);
      const data = rows[0] ? normalizeLogRow(rows[0] as Record<string, unknown>) : null;
      return noStoreJson({ data, error: null });
    }
    const fromParam = params.get('from');
    const toParam = params.get('to');
    if (fromParam !== null && toParam !== null) {
      const offset = Math.max(0, Number(fromParam) || 0);
      const limit = Math.max(1, Math.min(1000, (Number(toParam) || 499) - offset + 1));
      const rows = await sql.query(
        `SELECT ${LOG_SELECT} FROM public.pouring_logs ORDER BY date DESC, id ASC LIMIT $1 OFFSET $2`,
        [limit, offset],
      );
      return noStoreJson({ data: rows.map(row => normalizeLogRow(row as Record<string, unknown>)), error: null });
    }
    const rows = await sql.query(`SELECT ${LOG_SELECT} FROM public.pouring_logs ORDER BY date DESC, id ASC`);
    return noStoreJson({ data: rows.map(row => normalizeLogRow(row as Record<string, unknown>)), error: null });
  } catch (error) {
    return dbErrorResponse(error, '일지 조회에 실패했습니다.');
  }
}

function logValues(body: Record<string, unknown>): unknown[] {
  return [
    body.site_id,
    body.category ?? '1',
    body.date,
    body.building,
    body.floor,
    body.member_type,
    body.min_temp ?? null,
    body.max_temp ?? null,
    body.weather ?? '',
    body.remicon_company ?? '',
    body.strength ?? null,
    body.volume === '' || body.volume === undefined ? null : body.volume,
    body.curing_watering ?? '',
    normalizeProtection(body.curing_protection == null ? '' : String(body.curing_protection)),
    body.remarks ?? null,
  ];
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const sql = getNeonSql();
    const rows = await sql.query(
      `INSERT INTO public.pouring_logs (
         id, site_id, category, date, building, floor, member_type,
         min_temp, max_temp, weather, remicon_company, strength, volume,
         curing_watering, curing_protection, remarks
       ) VALUES (
         COALESCE($1::uuid, gen_random_uuid()), $2::uuid, $3, $4::date, $5, $6, $7,
         $8, $9, $10, $11, $12, $13, $14, $15, $16
       )
       RETURNING ${LOG_SELECT}`,
      [body.id ?? null, ...logValues(body)],
    );
    const data = rows[0] ? normalizeLogRow(rows[0] as Record<string, unknown>) : null;
    return noStoreJson({ data, error: null });
  } catch (error) {
    return dbErrorResponse(error, '일지 추가에 실패했습니다.');
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as { id?: string; site_id?: string; input?: Record<string, unknown> };
    if (!body.id || !body.site_id || !body.input) {
      return noStoreJson({ data: null, error: { code: '22P02', message: '수정할 일지 정보가 올바르지 않습니다.' } }, 400);
    }
    const sql = getNeonSql();
    const input = body.input;
    const rows = await sql.query(
      `UPDATE public.pouring_logs
          SET category = $3, date = $4::date, building = $5, floor = $6, member_type = $7,
              min_temp = $8, max_temp = $9, weather = $10, remicon_company = $11,
              strength = $12, volume = $13, curing_watering = $14, curing_protection = $15, remarks = $16
        WHERE id = $1::uuid AND site_id = $2::uuid
        RETURNING ${LOG_SELECT}`,
      [
        body.id,
        body.site_id,
        input.category ?? '1',
        input.date,
        input.building,
        input.floor,
        input.member_type,
        input.min_temp ?? null,
        input.max_temp ?? null,
        input.weather ?? '',
        input.remicon_company ?? '',
        input.strength ?? null,
        input.volume === '' || input.volume === undefined ? null : input.volume,
        input.curing_watering ?? '',
        normalizeProtection(input.curing_protection == null ? '' : String(input.curing_protection)),
        input.remarks ?? null,
      ],
    );
    const data = rows[0] ? normalizeLogRow(rows[0] as Record<string, unknown>) : null;
    return noStoreJson({ data, error: null });
  } catch (error) {
    return dbErrorResponse(error, '일지 수정에 실패했습니다.');
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    const id = params.get('id');
    const siteId = params.get('site_id');
    if (!id || !siteId) {
      return noStoreJson({ data: null, error: { code: '22P02', message: '삭제할 일지 ID가 없습니다.' } }, 400);
    }
    const sql = getNeonSql();
    const rows = await sql.query(
      'DELETE FROM public.pouring_logs WHERE id = $1::uuid AND site_id = $2::uuid RETURNING id',
      [id, siteId],
    );
    return noStoreJson({ data: rows[0] ?? null, error: null });
  } catch (error) {
    return dbErrorResponse(error, '일지 삭제에 실패했습니다.');
  }
}
