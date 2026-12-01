import { dbErrorResponse, getNeonSql, normalizeSiteRow, noStoreJson } from '@/lib/neon';

export const dynamic = 'force-dynamic';

const SITE_SELECT = `id, name, code, address, created_at, status, closed_at::text AS closed_at, report_options, weather_area`;

export async function GET(request: Request): Promise<Response> {
  try {
    const sql = getNeonSql();
    const params = new URL(request.url).searchParams;
    const id = params.get('id');
    if (id) {
      const rows = await sql.query(`SELECT ${SITE_SELECT} FROM public.sites WHERE id = $1`, [id]);
      const data = rows[0] ? normalizeSiteRow(rows[0] as Record<string, unknown>) : null;
      return noStoreJson({ data, error: null });
    }
    const fromParam = params.get('from');
    const toParam = params.get('to');
    if (fromParam !== null && toParam !== null) {
      const offset = Math.max(0, Number(fromParam) || 0);
      const limit = Math.max(1, Math.min(1000, (Number(toParam) || 499) - offset + 1));
      const rows = await sql.query(
        `SELECT ${SITE_SELECT} FROM public.sites ORDER BY name ASC, id ASC LIMIT $1 OFFSET $2`,
        [limit, offset],
      );
      return noStoreJson({ data: rows.map(row => normalizeSiteRow(row as Record<string, unknown>)), error: null });
    }
    const rows = await sql.query(`SELECT ${SITE_SELECT} FROM public.sites ORDER BY name ASC, id ASC`);
    return noStoreJson({ data: rows.map(row => normalizeSiteRow(row as Record<string, unknown>)), error: null });
  } catch (error) {
    return dbErrorResponse(error, '현장 목록을 불러오지 못했습니다.');
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const sql = getNeonSql();
    const rows = await sql.query(
      `INSERT INTO public.sites (id, name, code, address, weather_area)
       VALUES (COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5::jsonb)
       RETURNING ${SITE_SELECT}`,
      [
        body.id ?? null,
        body.name,
        body.code ?? null,
        body.address ?? null,
        body.weather_area == null ? null : JSON.stringify(body.weather_area),
      ],
    );
    const data = rows[0] ? normalizeSiteRow(rows[0] as Record<string, unknown>) : null;
    return noStoreJson({ data, error: null });
  } catch (error) {
    return dbErrorResponse(error, '현장 등록에 실패했습니다.');
  }
}

const UPDATABLE_SITE_FIELDS = new Set(['name', 'code', 'address', 'weather_area', 'status', 'closed_at', 'report_options']);

export async function PATCH(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as { id?: string; change?: Record<string, unknown> };
    if (!body.id || !body.change || typeof body.change !== 'object') {
      return noStoreJson({ data: null, error: { code: '22P02', message: '수정할 현장 정보가 올바르지 않습니다.' } }, 400);
    }
    const entries = Object.entries(body.change).filter(([key]) => UPDATABLE_SITE_FIELDS.has(key));
    if (!entries.length) {
      return noStoreJson({ data: null, error: { code: '22P02', message: '수정할 항목이 없습니다.' } }, 400);
    }
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const [key, value] of entries) {
      params.push(key === 'weather_area' || key === 'report_options' ? (value == null ? null : JSON.stringify(value)) : value ?? null);
      const cast = key === 'weather_area' || key === 'report_options' ? '::jsonb' : key === 'closed_at' ? '::date' : '';
      sets.push(`${key} = $${params.length}${cast}`);
    }
    params.push(body.id);
    const sql = getNeonSql();
    const rows = await sql.query(
      `UPDATE public.sites SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING id`,
      params,
    );
    return noStoreJson({ data: rows[0] ?? null, error: null });
  } catch (error) {
    return dbErrorResponse(error, '현장 정보 수정에 실패했습니다.');
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const id = new URL(request.url).searchParams.get('id');
    if (!id) {
      return noStoreJson({ data: null, error: { code: '22P02', message: '삭제할 현장 ID가 없습니다.' } }, 400);
    }
    const sql = getNeonSql();
    await sql.query('DELETE FROM public.sites WHERE id = $1', [id]);
    return noStoreJson({ data: { id }, error: null });
  } catch (error) {
    return dbErrorResponse(error, '현장 삭제에 실패했습니다.');
  }
}
