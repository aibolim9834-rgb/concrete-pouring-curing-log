import { KmaRegion, matchAddress, toArea, WeatherArea } from './kma-area';

export interface KakaoAddressDetail {
  address_name?: string;
  region_1depth_name?: string;
  region_2depth_name?: string;
  region_3depth_name?: string;
  region_3depth_h_name?: string;
  h_code?: string;
  b_code?: string;
}

export interface KakaoRoadAddressDetail {
  address_name?: string;
  region_1depth_name?: string;
  region_2depth_name?: string;
  region_3depth_name?: string;
}

export interface KakaoAddressDoc {
  address_name?: string;
  x?: string;
  y?: string;
  address?: KakaoAddressDetail | null;
  road_address?: KakaoRoadAddressDetail | null;
}

// 기상청 단기예보 공식 Lambert Conformal Conic(LCC DFS) 위경도 → 격자(nx, ny) 변환.
export function latLonToKmaGrid(lat: number, lon: number): { nx: number; ny: number } {
  const DEGRAD = Math.PI / 180.0;
  const re = 6371.00877 / 5.0;
  const slat1 = 30.0 * DEGRAD;
  const slat2 = 60.0 * DEGRAD;
  const olon = 126.0 * DEGRAD;
  const olat = 38.0 * DEGRAD;
  const sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(Math.tan(Math.PI * 0.25 + slat2 * 0.5) / Math.tan(Math.PI * 0.25 + slat1 * 0.5));
  const sf = (Math.pow(Math.tan(Math.PI * 0.25 + slat1 * 0.5), sn) * Math.cos(slat1)) / sn;
  const ro = (re * sf) / Math.pow(Math.tan(Math.PI * 0.25 + olat * 0.5), sn);
  const ra = (re * sf) / Math.pow(Math.tan(Math.PI * 0.25 + lat * DEGRAD * 0.5), sn);
  let theta = lon * DEGRAD - olon;
  if (theta > Math.PI) theta -= 2.0 * Math.PI;
  if (theta < -Math.PI) theta += 2.0 * Math.PI;
  theta *= sn;
  return {
    nx: Math.floor(ra * Math.sin(theta) + 43 + 0.5),
    ny: Math.floor(ro - ra * Math.cos(theta) + 136 + 0.5),
  };
}

// 괄호 메모나 '일원·일대' 같은 현장 주소 부가 문구를 걷어 내 재검색용 질의를 만든다.
export function cleanAddressQuery(address: string): string {
  return address
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+(일원|일대|번지\s*일원|번지\s*일대)$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchByText(parts: Array<string | undefined>, regions: KmaRegion[]): WeatherArea | null {
  const text = parts.map(p => (p ?? '').trim()).filter(Boolean).join(' ');
  if (!text) return null;
  const found = matchAddress(text, regions);
  return found.status === 'ok' ? found.area : null;
}

// 카카오 주소 검색 결과 1건에서 행정동 코드(h_code) → 행정동명 → 좌표 격자 순으로 기상 기준 위치를 확정한다.
export function matchKakaoDocument(doc: KakaoAddressDoc, regions: KmaRegion[]): WeatherArea | null {
  const addr = doc.address;
  const road = doc.road_address;
  const hCode = addr?.h_code?.trim() ?? '';
  if (/^\d{10}$/.test(hCode)) {
    const exact = regions.find(r => r[0] === hCode);
    if (exact) return toArea(exact);
  }
  const byAdminName = matchByText([addr?.region_1depth_name, addr?.region_2depth_name, addr?.region_3depth_h_name], regions);
  if (byAdminName) return byAdminName;
  const byRoadName = matchByText([road?.region_1depth_name, road?.region_2depth_name, road?.region_3depth_name], regions);
  if (byRoadName) return byRoadName;

  const lon = Number(doc.x);
  const lat = Number(doc.y);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 32 || lat > 40 || lon < 124 || lon > 133) {
    return null;
  }
  const { nx, ny } = latLonToKmaGrid(lat, lon);
  if (nx < 1 || nx > 149 || ny < 1 || ny > 253) return null;
  const sggFallback = matchAddress(
    [addr?.region_1depth_name ?? road?.region_1depth_name, addr?.region_2depth_name ?? road?.region_2depth_name]
      .filter(Boolean)
      .join(' '),
    regions,
  );
  if (sggFallback.status === 'sgg') {
    const sameGrid = sggFallback.choices.find(r => r[4] === nx && r[5] === ny);
    if (sameGrid) return toArea(sameGrid);
  }
  const label = [
    addr?.region_1depth_name ?? road?.region_1depth_name,
    addr?.region_2depth_name ?? road?.region_2depth_name,
    addr?.region_3depth_h_name ?? addr?.region_3depth_name ?? road?.region_3depth_name,
  ]
    .map(v => (v ?? '').trim())
    .filter(Boolean)
    .join(' ');
  if (!label) return null;
  const code = /^\d{10}$/.test(hCode) ? hCode : sggFallback.status === 'sgg' ? sggFallback.area.code : '0000000000';
  return { code, label, nx, ny };
}

// 클라이언트에서 /api/address-area를 호출해 법정동·도로명 주소의 행정동 기상 위치를 조회한다.
export async function fetchAddressArea(address: string, signal?: AbortSignal): Promise<WeatherArea | null> {
  const trimmed = address.trim();
  if (trimmed.length < 3 || typeof fetch !== 'function') return null;
  try {
    const res = await fetch(`/api/address-area?q=${encodeURIComponent(trimmed)}`, {
      cache: 'no-store',
      signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { status?: string; area?: WeatherArea };
    if (body.status === 'ok' && body.area && typeof body.area.label === 'string' && Number.isInteger(body.area.nx) && Number.isInteger(body.area.ny)) {
      return body.area;
    }
    return null;
  } catch {
    return null;
  }
}
