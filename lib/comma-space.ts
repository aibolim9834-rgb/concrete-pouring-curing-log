// Saved log text always reads "a, b": spaces before a comma are dropped and exactly one space follows it.
// A comma at the very end is kept without a trailing space.
export function spaceAfterComma(value: string): string {
  return value.replace(/\s*,\s*/g, ', ').trimEnd();
}

// 건설 현장의 단일 영문자 약어(T/C, E/V, D/A 등)는 슬래시 앞뒤를 띄우지 않고 보존합니다.
const SLASH_ABBR = /(^|[^A-Za-z0-9가-힣])([A-Za-z])\/([A-Za-z])(?=$|[^A-Za-z0-9])/g;
const ABBR_PLACEHOLDER = '\u0000';

/**
 * 타설일지 자유 텍스트 저장 시 문장부호 띄어쓰기를 통일합니다.
 * - 쉼표: 앞 공백 제거, 뒤 한 칸 공백 (spaceAfterComma)
 * - 여는 괄호 `(`: 글자와 글자 사이에 있으면 앞을 한 칸 띄움 (예: `실시(열풍기)` -> `실시 (열풍기)`)
 * - 슬래시 `/`: T/C·E/V·D/A 같은 단일 영문 약어를 제외하고 앞뒤 한 칸씩 띄움 (예: `A/B` -> `A / B`)
 */
export function normalizeLogPunctuation(value: string): string {
  const withComma = spaceAfterComma(value);
  const protectedText = withComma.replace(
    SLASH_ABBR,
    (_m, prefix: string, left: string, right: string) => `${prefix}${left}${ABBR_PLACEHOLDER}${right}`,
  );
  const withSlash = protectedText.replace(/\s*\/\s*/g, ' / ');
  const withParen = withSlash.replace(/([^\s(\[/])\s*\(/g, '$1 (');
  return withParen.replaceAll(ABBR_PLACEHOLDER, '/').trim();
}
