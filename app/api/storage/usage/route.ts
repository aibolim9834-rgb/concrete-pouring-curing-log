import { dbErrorResponse, noStoreJson } from '@/lib/neon';
import { getNeonBucketUsage } from '@/lib/neon-storage';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    const usage = await getNeonBucketUsage();
    return noStoreJson({ data: usage, error: null });
  } catch (error) {
    return dbErrorResponse(error, '사진 저장 공간 정보를 불러오지 못했습니다.');
  }
}
