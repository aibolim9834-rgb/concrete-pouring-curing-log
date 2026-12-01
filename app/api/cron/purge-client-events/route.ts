import { getNeonSql, noStoreJson } from '@/lib/neon';

export const dynamic = 'force-dynamic';

function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return request.headers.get('authorization') === `Bearer ${secret}`;
}

export async function GET(request: Request): Promise<Response> {
  try {
    if (!isAuthorizedCron(request)) return noStoreJson({ error: 'unauthorized' }, 401);
    const sql = getNeonSql();
    const deleted = await sql.query(
      "DELETE FROM public.client_events WHERE at < NOW() - INTERVAL '90 days' RETURNING id",
    );
    return noStoreJson({ purgedEvents: deleted.length });
  } catch (error) {
    return noStoreJson({ error: error instanceof Error ? error.message : '작업 기록 정리에 실패했습니다.' }, 500);
  }
}
