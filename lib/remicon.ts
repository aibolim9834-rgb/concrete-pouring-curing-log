// One ready-mix truck carries 6 m³; a part load still counts as a truck, so 7 m³ is 2대.
const REMICON_TRUCK_M3 = 6;
const HIGH_VOLUME_WARN_M3 = 1000;
export const remiconTrucks = (volume: number): number => (volume > 0 ? Math.ceil(volume / REMICON_TRUCK_M3) : 0);

// 부동소수점 누적 오차를 막기 위해 물량을 소수 셋째 자리까지 정규화한다.
export const roundVolume = (value: number): number => Math.round(value * 1000) / 1000;

// 타설물량 값을 양수 숫자로 파싱하고, 빈값·비정상 문자열·0 이하는 0으로 반환한다.
export function parsePositiveVolume(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

// 타설일지 배열의 유효 물량을 부동소수점 오차 없이 합산한다.
export function sumLogVolumes(logs: ReadonlyArray<{ volume?: number | string | null }>): number {
  let total = 0;
  for (const log of logs) {
    total = roundVolume(total + parsePositiveVolume(log.volume));
  }
  return total;
}

export interface VolumeTruckPreview {
  trucks: number;
  label: string;
  high: boolean;
}

// 타설물량 입력 중 실시간 레미콘 대수 미리보기 (1,000m³ 이상은 오타 확인용 주의 표시).
export function volumeTruckPreview(value: number | string | null | undefined): VolumeTruckPreview | null {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  const trucks = remiconTrucks(parsed);
  return { trucks, label: `${trucks}대`, high: parsed >= HIGH_VOLUME_WARN_M3 };
}

// 레미콘사 is stored as the company name alone: 영빈레미콘 → 영빈, 국민 레미콘, 삼표레미콘 → 국민, 삼표.
// The word is dropped only after a name, so a cell that says just "레미콘" is kept as typed.
export function normalizeRemicon(value?: string | null): string {
  return (value ?? '').replace(/(\S)\s*레미콘(?=\s*(?:[,，]|$))/g, '$1');
}
