import regionsData from '@/lib/kma-regions.json';
import { KmaRegion } from '@/lib/kma-area';
import { cleanAddressQuery, KakaoAddressDoc, matchKakaoDocument } from '@/lib/kakao-area';

// 카카오 로컬 REST API로 도로명·법정동 주소를 행정동 기상 격자(nx, ny)로 변환한다.
// API 키(KAKAO_REST_API_KEY)는 서버에서만 사용하며 응답이나 오류 메시지에 절대 포함하지 않는다.
const KAKAO_ADDRESS_URL = 'https://dapi.kakao.com/v2/local/search/address.json';
const CACHE_SECONDS = 86400;
const REGIONS = regionsData.rows as KmaRegion[];

const reply = (body: object, status = 200): Response => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function searchKakaoAddress(query: string, key: string): Promise<KakaoAddressDoc[]> {
  const url = `${KAKAO_ADDRESS_URL}?query=${encodeURIComponent(query)}&size=5`;
  const response = await fetch(url, {
    headers: { Authorization: `KakaoAK ${key}` },
    next: { revalidate: CACHE_SECONDS },
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) {
    throw new Error(`카카오 주소 검색 서버가 응답하지 않습니다 (${response.status}).`);
  }
  const json = (await response.json()) as { documents?: KakaoAddressDoc[] };
  return Array.isArray(json.documents) ? json.documents : [];
}

export async function GET(request: Request): Promise<Response> {
  const rawQuery = new URL(request.url).searchParams.get('q')?.trim() ?? '';
  if (rawQuery.length < 2 || rawQuery.length > 200) {
    return reply({ error: '검색할 주소를 2자 이상 입력해주세요.' }, 400);
  }
  const key = process.env.KAKAO_REST_API_KEY?.trim();
  if (!key) {
    return reply({ error: '카카오 주소 검색 키가 아직 설정되지 않았습니다.', configured: false }, 503);
  }
  try {
    let docs = await searchKakaoAddress(rawQuery, key);
    if (!docs.length) {
      const cleaned = cleanAddressQuery(rawQuery);
      if (cleaned && cleaned !== rawQuery && cleaned.length >= 2) {
        docs = await searchKakaoAddress(cleaned, key);
      }
    }
    for (const doc of docs) {
      const area = matchKakaoDocument(doc, REGIONS);
      if (area) {
        return reply({ status: 'ok', area, addressName: doc.address_name ?? rawQuery });
      }
    }
    return reply({ status: 'none' });
  } catch (e) {
    const message = e instanceof Error && e.name !== 'TimeoutError'
      ? e.message
      : '주소 검색 서버에서 응답을 받지 못했습니다.';
    return reply({ error: message }, 502);
  }
}
