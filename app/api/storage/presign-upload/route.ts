import { dbErrorResponse, getNeonSql, noStoreJson } from '@/lib/neon';
import {
  headNeonPhotoObject,
  isAllowedPhotoMime,
  isAllowedPhotoSize,
  isValidPhotoPath,
  presignNeonUpload,
} from '@/lib/neon-storage';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json().catch(() => null)) as {
      path?: string;
      contentType?: string;
      size?: number;
    } | null;
    const objectPath = body?.path ?? '';
    const contentType = body?.contentType || 'image/jpeg';
    if (!isValidPhotoPath(objectPath)) {
      return noStoreJson({ error: { code: '400', message: '올바르지 않은 사진 저장 경로입니다.' } }, 400);
    }
    if (!isAllowedPhotoMime(contentType)) {
      return noStoreJson({ error: { code: '400', message: 'JPG, PNG, WebP 이미지만 업로드할 수 있습니다.' } }, 400);
    }
    if (!isAllowedPhotoSize(body?.size)) {
      return noStoreJson({ error: { code: '400', message: '한 장당 20MB 이하의 사진만 업로드할 수 있습니다.' } }, 400);
    }
    const siteId = objectPath.split('/')[0];
    const sql = getNeonSql();
    const siteRows = await sql.query('SELECT id FROM public.sites WHERE id = $1::uuid LIMIT 1', [siteId]);
    if (!siteRows.length) {
      return noStoreJson({ error: { code: '403', message: '등록된 현장에만 사진을 업로드할 수 있습니다.' } }, 403);
    }
    const existing = await headNeonPhotoObject(objectPath);
    if (existing.exists) {
      return noStoreJson({ exists: true, etag: existing.etag ?? null, size: existing.size ?? null, url: null });
    }
    const url = await presignNeonUpload(objectPath, contentType);
    return noStoreJson({ exists: false, etag: null, size: null, url });
  } catch (error) {
    return dbErrorResponse(error, '사진 업로드 주소를 발급하지 못했습니다.');
  }
}
