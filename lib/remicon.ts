// One ready-mix truck carries 6 m³; a part load still counts as a truck, so 7 m³ is 2대.
const REMICON_TRUCK_M3 = 6;
const HIGH_VOLUME_WARN_M3 = 1000;
export const remiconTrucks = (volume: number) => volume > 0 ? Math.ceil(volume / REMICON_TRUCK_M3) : 0;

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
