import { dbErrorResponse, getNeonSql, noStoreJson } from '@/lib/neon';

export const dynamic = 'force-dynamic';

type EventOutcome = 'ok' | 'warn' | 'error';

interface SanitizedClientEvent {
  happened_at: string | null;
  device: string;
  site_id: string | null;
  page: string;
  action: string;
  outcome: EventOutcome;
  target: string | null;
  message: string | null;
  code: string | null;
  detail: string | null;
  duration_ms: number | null;
  online: boolean | null;
  app_version: string | null;
  client: string | null;
  trail: string | null;
}

const VALID_OUTCOMES = new Set<EventOutcome>(['ok', 'warn', 'error']);
const MAX_BATCH_ROWS = 50;
const MAX_TRAIL_ITEMS = 10;
const MAX_TRAIL_BYTES = 1800;

function cutOptionalText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function sanitizeTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || !Number.isFinite(Date.parse(trimmed))) return null;
  return trimmed;
}

function sanitizeDuration(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(600000, Math.round(value)));
}

// client_events_trail_check (배열 <= 10개, pg_column_size <= 2000)에 맞춰 trail JSONB를 정제한다.
function sanitizeTrail(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const items: { a: string; t: string }[] = [];
  for (const entry of value.slice(-MAX_TRAIL_ITEMS)) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const a = typeof rec.a === 'string' ? rec.a.trim().slice(0, 40) : '';
    const t = typeof rec.t === 'string' ? rec.t.trim().slice(0, 20) : '';
    if (a) items.push({ a, t });
  }
  while (items.length > 0 && Buffer.byteLength(JSON.stringify(items), 'utf8') > MAX_TRAIL_BYTES) {
    items.shift();
  }
  return items.length > 0 ? JSON.stringify(items) : null;
}

// DB CHECK 제약을 위반할 수 있는 항목은 안전하게 절단하고, 복구 불가능한 행만 제외한다.
function sanitizeClientEventRow(raw: unknown): SanitizedClientEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const device = typeof row.device === 'string' ? row.device.trim().slice(0, 40) : '';
  const action = typeof row.action === 'string' ? row.action.trim().slice(0, 60) : '';
  const outcome = typeof row.outcome === 'string' && VALID_OUTCOMES.has(row.outcome as EventOutcome)
    ? (row.outcome as EventOutcome)
    : null;
  if (device.length < 8 || !action || !outcome) return null;
  const pageRaw = typeof row.page === 'string' ? row.page.trim().slice(0, 20) : '';
  return {
    happened_at: sanitizeTimestamp(row.happened_at),
    device,
    site_id: cutOptionalText(row.site_id, 80),
    page: pageRaw || '앱',
    action,
    outcome,
    target: cutOptionalText(row.target, 200),
    message: cutOptionalText(row.message, 500),
    code: cutOptionalText(row.code, 40),
    detail: cutOptionalText(row.detail, 1000),
    duration_ms: sanitizeDuration(row.duration_ms),
    online: typeof row.online === 'boolean' ? row.online : null,
    app_version: cutOptionalText(row.app_version, 40),
    client: cutOptionalText(row.client, 160),
    trail: sanitizeTrail(row.trail),
  };
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json().catch(() => null)) as { rows?: unknown } | null;
    const rawRows = Array.isArray(body?.rows) ? body.rows.slice(0, MAX_BATCH_ROWS) : [];
    const rows: SanitizedClientEvent[] = [];
    let dropped = 0;
    for (const raw of rawRows) {
      const sanitized = sanitizeClientEventRow(raw);
      if (sanitized) rows.push(sanitized);
      else dropped++;
    }
    if (!rows.length) {
      return noStoreJson({ data: { inserted: 0, dropped }, error: null });
    }
    const sql = getNeonSql();
    const values: unknown[] = [];
    const tuples: string[] = [];
    for (const row of rows) {
      const base = values.length;
      values.push(
        row.happened_at, row.device, row.site_id, row.page, row.action, row.outcome,
        row.target, row.message, row.code, row.detail, row.duration_ms,
        row.online, row.app_version, row.client, row.trail,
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
    return noStoreJson({ data: { inserted: rows.length, dropped }, error: null });
  } catch (error) {
    return dbErrorResponse(error, '작업 기록 저장에 실패했습니다.');
  }
}
