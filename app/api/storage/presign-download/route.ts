import { dbErrorResponse, noStoreJson } from '@/lib/neon';
import { isValidPhotoPath, presignNeonDownload } from '@/lib/neon-storage';

export const dynamic = 'force-dynamic';
const MAX_BATCH_PATHS = 50;

export async function GET(request: Request): Promise<Response> {
  try {
    const objectPath = new URL(request.url).searchParams.get('path') ?? '';
    if (!isValidPhotoPath(objectPath)) {
      return noStoreJson({ error: { code: '400', message: '올바르지 않은 사진 경로입니다.' } }, 400);
    }
    const url = await presignNeonDownload(objectPath);
    return noStoreJson({ url });
  } catch (error) {
    return dbErrorResponse(error, '사진 다운로드 주소를 발급하지 못했습니다.');
  }
}

/** 썸네일 여러 장의 Presigned 다운로드 URL을 1회 요청(최대 50건)으로 일괄 발급합니다. */
export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json().catch(() => null)) as { paths?: unknown } | null;
    if (!body || !Array.isArray(body.paths)) {
      return noStoreJson({ error: { code: '400', message: '사진 경로 목록 형식이 올바르지 않습니다.' } }, 400);
    }
    const unique = Array.from(new Set(body.paths.filter((p): p is string => typeof p === 'string' && p.length > 0)));
    if (!unique.length || unique.length > MAX_BATCH_PATHS) {
      return noStoreJson({ error: { code: '400', message: `사진 경로는 1~${MAX_BATCH_PATHS}건까지 일괄 요청할 수 있습니다.` } }, 400);
    }
    if (unique.some(p => !isValidPhotoPath(p))) {
      return noStoreJson({ error: { code: '400', message: '올바르지 않은 사진 경로가 포함되어 있습니다.' } }, 400);
    }
    const entries = await Promise.all(unique.map(async p => [p, await presignNeonDownload(p)] as const));
    return noStoreJson({ urls: Object.fromEntries(entries) });
  } catch (error) {
    return dbErrorResponse(error, '사진 다운로드 주소를 일괄 발급하지 못했습니다.');
  }
}
