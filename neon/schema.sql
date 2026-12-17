-- Neon (PostgreSQL 18) 콘크리트 타설 및 양생 관리 일지 DB 스키마
-- 운영 Supabase(uibxoupqmjhotswsgcdn) 실스키마 기준으로 동일하게 구성

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- 1. 현장 (sites)
CREATE TABLE IF NOT EXISTS public.sites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  code TEXT,
  address TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'active' CONSTRAINT sites_status_check CHECK (status IN ('active', 'closed')),
  closed_at DATE,
  report_options JSONB,
  weather_area JSONB,
  CONSTRAINT sites_closed_at_check CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CONSTRAINT sites_report_options_check CHECK (
    report_options IS NULL OR (
      jsonb_typeof(report_options) = 'object'
      AND report_options->>'format' IN ('A', 'B')
      AND jsonb_typeof(report_options->'items') = 'object'
    )
  ),
  CONSTRAINT sites_weather_area_object CHECK (
    weather_area IS NULL OR jsonb_typeof(weather_area) = 'object'
  )
);

-- 2. 콘크리트 타설 및 양생 일지 (pouring_logs)
CREATE TABLE IF NOT EXISTS public.pouring_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  category TEXT DEFAULT '1',
  date DATE NOT NULL,
  building TEXT NOT NULL,
  floor TEXT NOT NULL,
  member_type TEXT NOT NULL,
  min_temp NUMERIC(4, 1),
  max_temp NUMERIC(4, 1),
  weather TEXT DEFAULT '맑음',
  remicon_company TEXT,
  strength TEXT,
  volume NUMERIC(10, 2),
  curing_watering TEXT,
  curing_protection TEXT,
  remarks TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pouring_logs_site_id ON public.pouring_logs(site_id);
CREATE INDEX IF NOT EXISTS idx_pouring_logs_date ON public.pouring_logs(date);

-- 3. 타설 현황 (pouring_progress)
CREATE TABLE IF NOT EXISTS public.pouring_progress (
  site_id UUID PRIMARY KEY REFERENCES public.sites(id) ON DELETE RESTRICT,
  document JSONB NOT NULL CONSTRAINT pouring_progress_document_check CHECK (jsonb_typeof(document) = 'object'),
  revision INTEGER NOT NULL CONSTRAINT pouring_progress_revision_check CHECK (revision > 0)
);

-- 4. 현장 사진 메타데이터 (site_photos)
CREATE TABLE IF NOT EXISTS public.site_photos (
  id TEXT PRIMARY KEY,
  site_id UUID NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
  metadata JSONB NOT NULL CONSTRAINT site_photos_check CHECK (
    jsonb_typeof(metadata) = 'object'
    AND metadata->>'id' = id
    AND metadata->>'siteId' = site_id::text
  ),
  original_path TEXT NOT NULL UNIQUE,
  thumbnail_path TEXT NOT NULL UNIQUE,
  original_hash TEXT NOT NULL CONSTRAINT site_photos_original_hash_check CHECK (length(original_hash) = 64),
  archived_at TIMESTAMPTZ,
  archive_name TEXT,
  reduced_hash TEXT,
  original_removal_pending TEXT
);

CREATE INDEX IF NOT EXISTS site_photos_site_id_idx ON public.site_photos(site_id);

-- 5. 작업·오류 기록 (client_events)
CREATE TABLE IF NOT EXISTS public.client_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  happened_at TIMESTAMPTZ,
  device TEXT NOT NULL CONSTRAINT client_events_device_check CHECK (char_length(device) BETWEEN 8 AND 40),
  site_id TEXT CONSTRAINT client_events_site_id_check CHECK (char_length(site_id) <= 80),
  page TEXT NOT NULL CONSTRAINT client_events_page_check CHECK (char_length(page) BETWEEN 1 AND 20),
  action TEXT NOT NULL CONSTRAINT client_events_action_check CHECK (char_length(action) BETWEEN 1 AND 60),
  outcome TEXT NOT NULL CONSTRAINT client_events_outcome_check CHECK (outcome IN ('ok', 'warn', 'error')),
  target TEXT CONSTRAINT client_events_target_check CHECK (char_length(target) <= 200),
  message TEXT CONSTRAINT client_events_message_check CHECK (char_length(message) <= 500),
  code TEXT CONSTRAINT client_events_code_check CHECK (char_length(code) <= 40),
  detail TEXT CONSTRAINT client_events_detail_check CHECK (char_length(detail) <= 1000),
  duration_ms INTEGER CONSTRAINT client_events_duration_ms_check CHECK (duration_ms BETWEEN 0 AND 600000),
  online BOOLEAN,
  app_version TEXT CONSTRAINT client_events_app_version_check CHECK (char_length(app_version) <= 40),
  client TEXT CONSTRAINT client_events_client_check CHECK (char_length(client) <= 160),
  trail JSONB CONSTRAINT client_events_trail_check CHECK (
    trail IS NULL OR (
      jsonb_typeof(trail) = 'array'
      AND jsonb_array_length(trail) <= 10
      AND pg_column_size(trail) <= 2000
    )
  )
);

CREATE INDEX IF NOT EXISTS client_events_at_idx ON public.client_events (at DESC);
CREATE INDEX IF NOT EXISTS client_events_site_at_idx ON public.client_events (site_id, at DESC);

-- 사진 메타데이터 일괄 갱신 (원자적 충돌 검증)
CREATE OR REPLACE FUNCTION public.update_site_photo_metadata(changes JSONB)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  item JSONB;
  affected INTEGER;
BEGIN
  IF jsonb_typeof(changes) <> 'array' OR jsonb_array_length(changes) = 0 OR jsonb_array_length(changes) > 1000 THEN
    RAISE EXCEPTION 'Invalid batch';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(changes) ORDER BY value->>'id' LOOP
    UPDATE public.site_photos
       SET metadata = item->'next'
     WHERE id = item->>'id'
       AND site_id = (item->>'site_id')::uuid
       AND metadata = item->'expected';
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> 1 THEN
      RAISE EXCEPTION 'Photo changed elsewhere. Reload before editing.';
    END IF;
  END LOOP;
END;
$$;

-- 삭제 표시 후 2일 경과 사진 정리 대상 조회 및 삭제
CREATE OR REPLACE FUNCTION public.purge_deleted_site_photos(dry_run BOOLEAN DEFAULT FALSE)
RETURNS TABLE(id TEXT, original_path TEXT, thumbnail_path TEXT)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  cutoff BIGINT := (EXTRACT(EPOCH FROM NOW() - INTERVAL '2 days') * 1000)::BIGINT;
BEGIN
  IF dry_run THEN
    RETURN QUERY
      SELECT p.id, p.original_path, p.thumbnail_path
        FROM public.site_photos p
       WHERE jsonb_typeof(p.metadata->'deletedAt') = 'number'
         AND (p.metadata->>'deletedAt')::BIGINT < cutoff;
  ELSE
    RETURN QUERY
      DELETE FROM public.site_photos p
       WHERE jsonb_typeof(p.metadata->'deletedAt') = 'number'
         AND (p.metadata->>'deletedAt')::BIGINT < cutoff
      RETURNING p.id, p.original_path, p.thumbnail_path;
  END IF;
END;
$$;

-- 사무실 PC 원본 보관 비밀키 검증 (기존 SHA-256 해시 동일 유지)
CREATE OR REPLACE FUNCTION public.photo_archive_secret_matches(candidate TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT encode(public.digest(candidate, 'sha256'), 'hex') = '0979906437a0fc439c1f20cd7c942121ad38cdf31dc0004472e6dc5884e403a7';
$$;
