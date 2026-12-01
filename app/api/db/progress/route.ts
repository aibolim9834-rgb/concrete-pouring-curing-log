import { dbErrorResponse, getNeonSql, noStoreJson } from '@/lib/neon';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  try {
    const siteId = new URL(request.url).searchParams.get('siteId');
    if (!siteId) {
      return noStoreJson({ data: null, error: { code: '22P02', message: '현장 ID가 필요합니다.' } }, 400);
    }
    const sql = getNeonSql();
    const rows = await sql.query(
      'SELECT document, revision FROM public.pouring_progress WHERE site_id = $1::uuid',
      [siteId],
    );
    return noStoreJson({ data: rows[0] ?? null, error: null });
  } catch (error) {
    return dbErrorResponse(error, '타설현황을 불러오지 못했습니다.');
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as { site_id?: string; document?: unknown; revision?: number };
    const sql = getNeonSql();
    const rows = await sql.query(
      `INSERT INTO public.pouring_progress (site_id, document, revision)
       VALUES ($1::uuid, $2::jsonb, $3)
       RETURNING document, revision`,
      [body.site_id, JSON.stringify(body.document), body.revision],
    );
    return noStoreJson({ data: rows[0] ?? null, error: null });
  } catch (error) {
    return dbErrorResponse(error, '타설현황을 저장하지 못했습니다.');
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as {
      site_id?: string;
      document?: unknown;
      revision?: number;
      expected_revision?: number;
    };
    const sql = getNeonSql();
    const rows = await sql.query(
      `UPDATE public.pouring_progress
          SET document = $2::jsonb, revision = $3
        WHERE site_id = $1::uuid AND revision = $4
        RETURNING revision`,
      [body.site_id, JSON.stringify(body.document), body.revision, body.expected_revision],
    );
    return noStoreJson({ data: rows[0] ?? null, error: null });
  } catch (error) {
    return dbErrorResponse(error, '타설현황 수정에 실패했습니다.');
  }
}
