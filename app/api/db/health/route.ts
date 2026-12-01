import { dbErrorResponse, getNeonSql, noStoreJson } from '@/lib/neon';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    const sql = getNeonSql();
    await sql.query('SELECT id FROM public.sites LIMIT 1');
    return noStoreJson({ ok: true });
  } catch (error) {
    return dbErrorResponse(error, 'DB 연결 확인에 실패했습니다.');
  }
}
