import { createClient } from '@supabase/supabase-js';
import { cloudStorageEnabled } from './cloud-storage';
import { dbError } from './db-error';
import { createNeonRpc, createTableQuery, DbTableName } from './neon-client';
import { READ_TIMEOUT_MESSAGE, timed } from './request-timeout';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://uibxoupqmjhotswsgcdn.supabase.co';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVpYnhvdXBxbWpob3Rzd3NnY2RuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU4NjQwMzIsImV4cCI6MjEwMTQ0MDAzMn0.8H_dn-EJ8cdTi558UWP6tPyZisJYEqk3heXj-xlidgc';

// Set in the launch process only; keep existing browser data and DB settings intact.
const localOnly = !cloudStorageEnabled();

// 사진 파일(site-photos Storage 버킷)과 저장 공간 조회(photo_storage_usage)는 1단계에서 Supabase Storage를 유지합니다.
const storageSupabase = createClient(supabaseUrl, supabaseAnonKey, localOnly ? {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: async () => { throw new Error('로컬 전용 실행에서는 Supabase 요청을 보내지 않습니다.'); } },
} : undefined);

// DB 테이블 5개와 update_site_photo_metadata는 서버 API(/api/db/*)를 거쳐 Neon PostgreSQL에 저장합니다.
export const supabase = {
  from: <K extends DbTableName>(table: K) => createTableQuery(table, localOnly),
  rpc: (name: string, args?: Record<string, unknown>) =>
    name === 'photo_storage_usage' ? storageSupabase.rpc(name, args) : createNeonRpc(name, args, localOnly),
  storage: storageSupabase.storage,
};

export const checkSupabaseHealth = async (): Promise<boolean> => {
  if (localOnly) return false;
  try {
    const { error } = await timed(signal => supabase.from('sites').select('id').abortSignal(signal).limit(1), READ_TIMEOUT_MESSAGE);
    if (error) throw error;
    return true;
  } catch (e) {
    throw dbError('서버 연결을 확인하지 못했습니다. 로컬 자료로 전환하지 않고 입력을 중지했습니다. 연결 상태를 확인한 뒤 새로고침해주세요.', e);
  }
};
