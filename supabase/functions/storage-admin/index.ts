// site-photos 버킷 파일 삭제 전용 Edge Function (Neon DB 전환 후 서버 전용 삭제 경로).
// Next.js 서버가 x-storage-admin-secret 헤더로 인증(SHA-256 해시 비교)한 뒤 삭제할 경로만 전달합니다.
import { createClient } from 'npm:@supabase/supabase-js@2';

const secretKeys = Deno.env.get('SUPABASE_SECRET_KEYS');
const admin = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? JSON.parse(secretKeys!).default,
  { auth: { persistSession: false } },
);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async req => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const candidate = req.headers.get('x-storage-admin-secret') ?? '';
  const allowed = await admin.rpc('storage_admin_secret_matches', { candidate });
  if (allowed.error) return json({ error: allowed.error.message }, 500);
  if (allowed.data !== true) return json({ error: 'forbidden' }, 403);

  const body = (await req.json().catch(() => null)) as { action?: string; paths?: unknown } | null;
  if (body?.action !== 'remove' || !Array.isArray(body.paths)) {
    return json({ error: 'invalid request' }, 400);
  }
  const paths = body.paths.filter((p): p is string => typeof p === 'string' && p.length > 0 && p.length <= 600);
  if (!paths.length || paths.length > 500) {
    return json({ error: 'paths must contain 1..500 strings' }, 400);
  }
  const { error } = await admin.storage.from('site-photos').remove(paths);
  if (error) return json({ error: error.message }, 500);
  return json({ removed: paths.length });
});
