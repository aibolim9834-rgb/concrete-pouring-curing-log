import { dbErrorResponse, getNeonSql, noStoreJson } from '@/lib/neon';

export const dynamic = 'force-dynamic';

interface ClientEventInput {
  happened_at?: string | null;
  device: string;
  site_id?: string | null;
  page: string;
  action: string;
  outcome: string;
  target?: string | null;
  message?: string | null;
  code?: string | null;
  detail?: string | null;
  duration_ms?: number | null;
  online?: boolean | null;
  app_version?: string | null;
  client?: string | null;
  trail?: unknown;
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as { rows?: ClientEventInput[] };
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 50) : [];
    if (!rows.length) {
      return noStoreJson({ data: { inserted: 0 }, error: null });
    }
    const sql = getNeonSql();
    const values: unknown[] = [];
    const tuples: string[] = [];
    for (const row of rows) {
      const base = values.length;
      values.push(
        row.happened_at ?? null,
        row.device,
        row.site_id ?? null,
        row.page,
        row.action,
        row.outcome,
        row.target ?? null,
        row.message ?? null,
        row.code ?? null,
        row.detail ?? null,
        row.duration_ms ?? null,
        row.online ?? null,
        row.app_version ?? null,
        row.client ?? null,
        row.trail == null ? null : JSON.stringify(row.trail),
      );
      tuples.push(
        `($${base + 1}::timestamptz, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12}, $${base + 13}, $${base + 14}, $${base + 15}::jsonb)`,
      );
    }
    await sql.query(
      `INSERT INTO public.client_events (
         happened_at, device, site_id, page, action, outcome,
         target, message, code, detail, duration_ms, online, app_version, client, trail
       ) VALUES ${tuples.join(', ')}`,
      values,
    );
    return noStoreJson({ data: { inserted: rows.length }, error: null });
  } catch (error) {
    return dbErrorResponse(error, '작업 기록 저장에 실패했습니다.');
  }
}
