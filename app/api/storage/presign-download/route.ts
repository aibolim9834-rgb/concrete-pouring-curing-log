import { dbErrorResponse, noStoreJson } from '@/lib/neon';
import { isValidPhotoPath, presignNeonDownload } from '@/lib/neon-storage';

export const dynamic = 'force-dynamic';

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
