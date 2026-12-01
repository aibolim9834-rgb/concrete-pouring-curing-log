const DEFAULT_SUPABASE_URL = 'https://uibxoupqmjhotswsgcdn.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVpYnhvdXBxbWpob3Rzd3NnY2RuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU4NjQwMzIsImV4cCI6MjEwMTQ0MDAzMn0.8H_dn-EJ8cdTi558UWP6tPyZisJYEqk3heXj-xlidgc';

export function supabaseStorageConfig(): { url: string; anonKey: string } {
  return {
    url: (process.env.NEXT_PUBLIC_SUPABASE_URL || DEFAULT_SUPABASE_URL).trim(),
    anonKey: (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY).trim(),
  };
}

/** Supabase Storage site-photos 버킷에서 파일을 내려받습니다. */
export async function downloadSitePhotoObject(objectPath: string): Promise<ArrayBuffer | null> {
  const { url, anonKey } = supabaseStorageConfig();
  const encoded = objectPath.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(`${url}/storage/v1/object/site-photos/${encoded}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  return res.arrayBuffer();
}

/** Supabase storage-admin Edge Function을 통해 site-photos 버킷의 파일을 안전하게 삭제합니다. */
export async function removeSitePhotoObjects(paths: string[]): Promise<{ removed: number; failed: string[] }> {
  if (!paths.length) return { removed: 0, failed: [] };
  const secret = process.env.STORAGE_ADMIN_SECRET?.trim();
  if (!secret) {
    throw new Error('STORAGE_ADMIN_SECRET 환경변수가 설정되지 않았습니다.');
  }
  const { url, anonKey } = supabaseStorageConfig();
  const failed: string[] = [];
  let removed = 0;
  for (let i = 0; i < paths.length; i += 500) {
    const batch = paths.slice(i, i + 500);
    const res = await fetch(`${url}/functions/v1/storage-admin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        'x-storage-admin-secret': secret,
      },
      body: JSON.stringify({ action: 'remove', paths: batch }),
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      failed.push(...batch);
      continue;
    }
    removed += batch.length;
  }
  return { removed, failed };
}
