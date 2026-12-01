import { neon, NeonQueryFunction } from '@neondatabase/serverless';
import type { PouringLog, Site } from './types';

let cachedSql: NeonQueryFunction<false, false> | null = null;
let cachedUrl = '';

/** 서버 전용 Neon SQL 클라이언트를 반환합니다. */
export function getNeonSql(): NeonQueryFunction<false, false> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error('DATABASE_URL 환경변수가 설정되지 않았습니다.');
  }
  if (!cachedSql || cachedUrl !== url) {
    cachedSql = neon(url);
    cachedUrl = url;
  }
  return cachedSql;
}

export interface ApiDbErrorPayload {
  code?: string;
  message: string;
  details?: string;
  hint?: string;
}

/** Cache-Control: no-store가 포함된 JSON 응답을 생성합니다. */
export function noStoreJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** PostgreSQL/Neon 오류를 기존 dbError()가 인식하는 형식으로 변환합니다. */
export function toApiDbError(error: unknown, fallbackMessage: string): ApiDbErrorPayload {
  if (error && typeof error === 'object') {
    const rec = error as Record<string, unknown>;
    const str = (key: string): string | undefined =>
      typeof rec[key] === 'string' && rec[key] ? (rec[key] as string) : undefined;
    const code = str('code');
    const message = str('message') ?? fallbackMessage;
    const details = str('detail') ?? str('details');
    const hint = str('hint');
    return { ...(code ? { code } : {}), message, ...(details ? { details } : {}), ...(hint ? { hint } : {}) };
  }
  return { message: typeof error === 'string' ? error : fallbackMessage };
}

/** DB 오류에 맞는 HTTP 상태 코드와 페이로드를 반환합니다. */
export function dbErrorResponse(error: unknown, fallbackMessage: string): Response {
  const payload = toApiDbError(error, fallbackMessage);
  const status = payload.code === '23505' ? 409
    : payload.code === '23503' || payload.code === '23001' || payload.code === '22P02' || payload.code === '23514' ? 400
    : 500;
  return noStoreJson({ data: null, error: payload }, status);
}

/** DATE/TIMESTAMPTZ 값을 문자열로 안전하게 정규화합니다. */
export function toIsoStringOrNull(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

/** DATE 값을 YYYY-MM-DD 문자열로 정규화합니다. */
export function toDateOnlyString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return String(value ?? '').slice(0, 10);
}

/** NUMERIC 값을 숫자 또는 null로 정규화합니다. */
export function toNumberOrNull(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Neon sites 행을 앱의 Site 타입 형식으로 맞춥니다. */
export function normalizeSiteRow(row: Record<string, unknown>): Site {
  return {
    id: String(row.id),
    name: String(row.name),
    code: row.code == null ? undefined : String(row.code),
    address: row.address == null ? undefined : String(row.address),
    created_at: toIsoStringOrNull(row.created_at) ?? undefined,
    status: row.status === 'closed' ? 'closed' : 'active',
    closed_at: row.closed_at == null ? null : toDateOnlyString(row.closed_at),
    report_options: (row.report_options as Site['report_options']) ?? null,
    weather_area: (row.weather_area as Site['weather_area']) ?? null,
  };
}

/** Neon pouring_logs 행을 앱의 PouringLog 타입 형식으로 맞춥니다. */
export function normalizeLogRow(row: Record<string, unknown>): PouringLog {
  return {
    id: String(row.id),
    site_id: String(row.site_id),
    category: row.category == null ? '1' : String(row.category),
    date: toDateOnlyString(row.date),
    building: String(row.building ?? ''),
    floor: String(row.floor ?? ''),
    member_type: String(row.member_type ?? ''),
    min_temp: toNumberOrNull(row.min_temp),
    max_temp: toNumberOrNull(row.max_temp),
    weather: row.weather == null ? '' : String(row.weather),
    remicon_company: row.remicon_company == null ? '' : String(row.remicon_company),
    strength: row.strength == null ? undefined : String(row.strength),
    volume: toNumberOrNull(row.volume),
    curing_watering: row.curing_watering == null ? '' : String(row.curing_watering),
    curing_protection: row.curing_protection == null ? '' : String(row.curing_protection),
    remarks: row.remarks == null ? undefined : String(row.remarks),
    created_at: toIsoStringOrNull(row.created_at) ?? undefined,
  };
}
