// Log floors are stored the way the progress sheet names them: 지하 2층 → B2F, 21층 → 21F.
// Anything else (PH2, 옥상, notes in brackets) is kept as typed.
export function normalizeFloor(value?: string | null): string {
  return (value ?? '')
    .replace(/지하\s*(\d+)\s*(?:층|[fF])?/g, 'B$1F')
    .replace(/(\d+)\s*층/g, '$1F')
    // "1F층" carries both marks; keep the F.
    .replace(/(\d+F)\s*층/g, '$1');
}

// 알폼핀 사진 floors follow the same rule, and a bare floor (35, 3f, b2) is a floor there too: the photo page always showed "35" as 35층.
export function normalizePhotoFloor(value?: string | null): string {
  const floor = normalizeFloor((value ?? '').trim());
  const bare = /^([bB]?)(\d+)[fF]?$/.exec(floor);
  return bare ? `${bare[1].toUpperCase()}${bare[2]}F` : floor;
}

// 알폼핀 사진 buildings: a bare number is a 동 (101 → 101동), as the photo page has always shown it; anything else is kept, upper-cased.
export function normalizePhotoBuilding(value?: string | null): string {
  const building = (value ?? '').trim().toUpperCase();
  return /^\d+$/.test(building) ? `${building}동` : building;
}

/**
 * 단일 층 표기(14F, B2F, B1F, B2F 수평 등)를 다음 타설 층(+1층)으로 계산합니다.
 * 범위(1~3F), 복수 층(3F, 5F), 숫자 없는 표기(PIT·기초·옥상)는 그대로 두고 incremented=false를 반환합니다.
 */
export function nextFloorLabel(value?: string | null): { value: string; incremented: boolean } {
  const normalized = normalizeFloor((value ?? '').trim()).trim();
  if (!normalized) return { value: '', incremented: false };
  const below = /^([bB])(\d+)[fF]?(\s+(?:수평|수직))?$/.exec(normalized);
  if (below) {
    const level = Number(below[2]);
    const suffix = below[3] ?? '';
    return { value: level > 1 ? `B${level - 1}F${suffix}` : `1F${suffix}`, incremented: true };
  }
  const above = /^(\d+)[fF]?(\s+(?:수평|수직))?$/.exec(normalized);
  if (above) {
    const suffix = above[2] ?? '';
    return { value: `${Number(above[1]) + 1}F${suffix}`, incremented: true };
  }
  return { value: normalized, incremented: false };
}

/** '27MPa (기둥 40MPa 18M3)'·'24F (옥상 파라펫)'처럼 끝 괄호 부가정보가 있으면 본문과 괄호로 분리합니다. */
export function splitParenNote(value: string): { main: string; sub: string } | null {
  const trimmed = value.trim();
  const match = /^([^(]+?)\s*(\([^()]+\))$/.exec(trimmed);
  if (!match) return null;
  return { main: match[1].trim(), sub: match[2].trim() };
}
