function parts(value: string): number[] | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [y,m,d]=value.split('-').map(Number), leap=y%4===0 && (y%100!==0 || y%400===0);
  return y>=1 && m>=1 && m<=12 && d>=1 && d<=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][m-1] ? [y,m,d] : null;
}
function ordinal(value: string) {
  const [rawYear, m, d] = parts(value)!;
  const y = rawYear - Number(m <= 2), era = Math.floor(y / 400), yo = y - era * 400;
  return era*146097+yo*365+Math.floor(yo/4)-Math.floor(yo/100)+Math.floor((153*(m+(m>2?-3:9))+2)/5)+d-1;
}
export function difference(from: string,to: string): number | null {
  if (!parts(from) || !parts(to)) return null;
  const T=(globalThis as unknown as {Temporal?: {PlainDate:{from(s:string):{until(other:unknown,options:{largestUnit:string}):{days:number}}}}}).Temporal;
  return T?.PlainDate ? T.PlainDate.from(from).until(T.PlainDate.from(to),{largestUnit:'day'}).days : ordinal(to)-ordinal(from);
}
export const days=(n:number|null)=>n===null?'미입력':`${n}일${n<0?' · 날짜 확인':''}`;
export const gap=(n:number|null)=>n===null?'미입력':n===0?'동일':n>0?`${n}일 늦음`:`${-n}일 빠름`;

// Two-digit years are explicitly 2000-2099; stored dates remain YYYY-MM-DD.
export function normalizeShortDate(raw:string):string|null {
  const value=raw.trim(); if(!value)return '';
  if(/^\d{4}-\d{2}-\d{2}$/.test(value))return parts(value)?value:null;
  const match=value.match(/^(\d{2})[-./](\d{1,2})[-./](\d{1,2})$/) || value.match(/^(\d{2})(\d{2})(\d{2})$/);
  if(!match)return null;
  const iso=`20${match[1]}-${match[2].padStart(2,'0')}-${match[3].padStart(2,'0')}`;
  return parts(iso)?iso:null;
}
// Digits typed in order get their separators filled in: 260 → 26-0, 260820 → 26-08-20, 20260820 → 2026-08-20
// (or 26.08.20 with separator '.'). A middle pair above 12 can only be a four-digit year's tail.
// Other separators and a typed YYYY + separator are left alone.
export function hyphenateShortDate(raw:string,separator:'-'|'.'='-'):string {
  const sep=separator==='.'?'\\.':'-';
  if(!new RegExp(`^[\\d${sep}]*$`).test(raw) || new RegExp(`^\\d{4}${sep}`).test(raw))return raw;
  const digits=raw.replaceAll(separator,''),year=digits.length>=4 && Number(digits.slice(2,4))>12?4:2;
  if(digits.length>year+4)return raw;
  const out=[digits.slice(0,year),digits.slice(year,year+2),digits.slice(year+2)].filter(Boolean).join(separator);
  return raw.endsWith(separator) && (digits.length===year || digits.length===year+2)?out+separator:out;
}
// 로컬 시간대 기준 오늘 날짜(YYYY-MM-DD)를 반환한다.
export function localToday(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function shortDate(value:string,separator='-'):string {
  return parts(value)?value.slice(2).replaceAll('-',separator):value;
}
// 26.11.05(목): the PC log table, the phone log cards and the report date picker.
export function shortDateDay(value:string):string {
  const p=parts(value);
  return p?`${shortDate(value,'.')}(${'일월화수목금토'[new Date(Date.UTC(p[0],p[1]-1,p[2])).getUTCDay()]})`:value;
}

export interface MaskedDateEdit {
  text: string;
  selectionStart: number;
  selectionEnd: number;
  completedLastSegment: boolean;
}

const SLOT_POS = [0, 1, 3, 4, 6, 7] as const;
const SEGMENTS: readonly [number, number][] = [[0, 2], [3, 5], [6, 8]];

export function dateSegmentBounds(pos: number): [number, number] {
  if (pos <= 2) return SEGMENTS[0];
  if (pos <= 5) return SEGMENTS[1];
  return SEGMENTS[2];
}

function posToSlot(pos: number): number {
  const found = SLOT_POS.findIndex(index => index >= pos);
  return found === -1 ? 6 : found;
}

function toMaskSlots(text: string, separator: '-' | '.'): string[] {
  if (text.length === 8 && text[2] === separator && text[5] === separator) {
    return SLOT_POS.map(i => (/\d/.test(text[i]) ? text[i] : '_'));
  }
  const digits = text.replace(/\D/g, '').slice(0, 6);
  return Array.from({ length: 6 }, (_, i) => digits[i] ?? '_');
}

function formatMaskSlots(slots: readonly string[], separator: '-' | '.'): string {
  if (slots.every(ch => ch === '_')) return '';
  return `${slots[0]}${slots[1]}${separator}${slots[2]}${slots[3]}${separator}${slots[4]}${slots[5]}`;
}

function firstEmptyPos(slots: readonly string[]): number {
  const idx = slots.indexOf('_');
  return idx === -1 ? 8 : SLOT_POS[idx];
}

function nextAfterSlot(slots: readonly string[], slot: number): [number, number] {
  if (slot === 1) {
    return slots[2] !== '_' || slots[3] !== '_' ? SEGMENTS[1] : [3, 3];
  }
  if (slot === 3) {
    return slots[4] !== '_' || slots[5] !== '_' ? SEGMENTS[2] : [6, 6];
  }
  if (slot === 5) return [8, 8];
  const nextPos = SLOT_POS[slot + 1];
  return [nextPos, nextPos];
}

function applyDigitKey(
  slots: string[],
  text: string,
  selStart: number,
  selEnd: number,
  digit: string,
  separator: '-' | '.',
): MaskedDateEdit {
  if (!text || (selStart === 0 && selEnd >= text.length)) {
    const fresh = [digit, '_', '_', '_', '_', '_'];
    return { text: formatMaskSlots(fresh, separator), selectionStart: 1, selectionEnd: 1, completedLastSegment: false };
  }
  const exactSeg = SEGMENTS.findIndex(([s, e]) => selStart === s && selEnd === e);
  if (exactSeg !== -1) {
    const segSlot = exactSeg * 2;
    slots[segSlot] = digit;
    slots[segSlot + 1] = '_';
    const nextPos = SLOT_POS[segSlot + 1];
    return { text: formatMaskSlots(slots, separator), selectionStart: nextPos, selectionEnd: nextPos, completedLastSegment: false };
  }
  if (selEnd > selStart) {
    let firstCleared = -1;
    SLOT_POS.forEach((p, idx) => {
      if (p >= selStart && p < selEnd) {
        slots[idx] = '_';
        if (firstCleared === -1) firstCleared = idx;
      }
    });
    const target = firstCleared === -1 ? posToSlot(selStart) : firstCleared;
    if (target >= 6) return { text, selectionStart: 8, selectionEnd: 8, completedLastSegment: false };
    slots[target] = digit;
    const [s, e] = nextAfterSlot(slots, target);
    return { text: formatMaskSlots(slots, separator), selectionStart: s, selectionEnd: e, completedLastSegment: target === 5 };
  }
  const slot = posToSlot(selStart);
  if (slot >= 6) return { text, selectionStart: 8, selectionEnd: 8, completedLastSegment: false };
  slots[slot] = digit;
  const [s, e] = nextAfterSlot(slots, slot);
  return { text: formatMaskSlots(slots, separator), selectionStart: s, selectionEnd: e, completedLastSegment: slot === 5 };
}

function applyDeleteKey(
  slots: string[],
  text: string,
  selStart: number,
  selEnd: number,
  key: 'Backspace' | 'Delete',
  separator: '-' | '.',
): MaskedDateEdit {
  if (!text) return { text: '', selectionStart: 0, selectionEnd: 0, completedLastSegment: false };
  if (selEnd > selStart) {
    let firstCleared = -1;
    SLOT_POS.forEach((p, idx) => {
      if (p >= selStart && p < selEnd) {
        slots[idx] = '_';
        if (firstCleared === -1) firstCleared = idx;
      }
    });
    const nextText = formatMaskSlots(slots, separator);
    const caret = !nextText ? 0 : firstCleared === -1 ? selStart : SLOT_POS[firstCleared];
    return { text: nextText, selectionStart: caret, selectionEnd: caret, completedLastSegment: false };
  }
  let target = -1;
  if (key === 'Backspace') {
    for (let i = SLOT_POS.length - 1; i >= 0; i -= 1) {
      if (SLOT_POS[i] < selStart) { target = i; break; }
    }
    if (target === -1) return { text, selectionStart: 0, selectionEnd: 0, completedLastSegment: false };
  } else {
    target = SLOT_POS.findIndex(p => p >= selStart);
    if (target === -1) return { text, selectionStart: 8, selectionEnd: 8, completedLastSegment: false };
  }
  slots[target] = '_';
  const nextText = formatMaskSlots(slots, separator);
  const caret = !nextText ? 0 : SLOT_POS[target];
  return { text: nextText, selectionStart: caret, selectionEnd: caret, completedLastSegment: false };
}

// YY.MM.DD / YY-MM-DD 고정 마스크에서 키보드 입력(숫자 덮어쓰기·구간 이동·구분자 건너뛰기)을 처리한다.
export function applyMaskedDateKey(
  text: string,
  selStart: number,
  selEnd: number,
  key: string,
  separator: '-' | '.' = '.',
): MaskedDateEdit | null {
  const slots = toMaskSlots(text, separator);
  if (/^\d$/.test(key)) return applyDigitKey(slots, text, selStart, selEnd, key, separator);
  if (key === 'Backspace' || key === 'Delete') return applyDeleteKey(slots, text, selStart, selEnd, key, separator);
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    if (text.length !== 8) return null;
    if (key === 'ArrowLeft' && selStart >= 8 && selEnd >= 8) {
      return { text, selectionStart: 6, selectionEnd: 8, completedLastSegment: false };
    }
    const cur = selStart <= 2 ? 0 : selStart <= 5 ? 1 : 2;
    const nextSeg = key === 'ArrowLeft' ? Math.max(0, cur - 1) : Math.min(2, cur + 1);
    const [s, e] = SEGMENTS[nextSeg];
    return { text, selectionStart: s, selectionEnd: e, completedLastSegment: false };
  }
  if (key === '.' || key === '-' || key === '/') {
    if (!text) return { text: '', selectionStart: 0, selectionEnd: 0, completedLastSegment: false };
    const cur = selStart <= 2 ? 0 : selStart <= 5 ? 1 : 2;
    const first = cur * 2;
    if (slots[first] !== '_' && slots[first + 1] === '_') {
      slots[first + 1] = slots[first];
      slots[first] = '0';
    }
    const nextText = formatMaskSlots(slots, separator);
    if (cur === 2) {
      return { text: nextText, selectionStart: 8, selectionEnd: 8, completedLastSegment: slots[4] !== '_' && slots[5] !== '_' };
    }
    const nextSeg = cur + 1;
    const [s, e] = slots[nextSeg * 2] !== '_' || slots[nextSeg * 2 + 1] !== '_' ? SEGMENTS[nextSeg] : [SEGMENTS[nextSeg][0], SEGMENTS[nextSeg][0]];
    return { text: nextText, selectionStart: s, selectionEnd: e, completedLastSegment: false };
  }
  if (key.length === 1) return { text, selectionStart: selStart, selectionEnd: selEnd, completedLastSegment: false };
  return null;
}

// 붙여넣기 및 모바일 가상 키보드 입력을 YY.MM.DD / YY-MM-DD 고정 마스크로 정규화한다.
export function applyMaskedDateInput(raw: string, separator: '-' | '.' = '.'): MaskedDateEdit {
  const trimmed = raw.trim();
  if (!trimmed) return { text: '', selectionStart: 0, selectionEnd: 0, completedLastSegment: false };
  const fullYear = trimmed.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (fullYear) {
    const fullIso = normalizeShortDate(`${fullYear[1]}-${fullYear[2].padStart(2, '0')}-${fullYear[3].padStart(2, '0')}`);
    if (fullIso) {
      return { text: shortDate(fullIso, separator), selectionStart: 8, selectionEnd: 8, completedLastSegment: true };
    }
  }
  const split = trimmed.split(separator);
  if (split.length === 3 && split[0].replace(/\D/g, '').length <= 2) {
    const slots = split.flatMap(part => {
      const d = part.replace(/\D/g, '').slice(0, 2);
      return [d[0] ?? '_', d[1] ?? '_'];
    });
    const text = formatMaskSlots(slots, separator);
    const caret = !text ? 0 : firstEmptyPos(slots);
    return { text, selectionStart: caret, selectionEnd: caret, completedLastSegment: !slots.includes('_') };
  }
  const iso = normalizeShortDate(trimmed);
  if (iso) {
    return { text: shortDate(iso, separator), selectionStart: 8, selectionEnd: 8, completedLastSegment: true };
  }
  const rawDigits = trimmed.replace(/\D/g, '');
  if (!rawDigits) return { text: '', selectionStart: 0, selectionEnd: 0, completedLastSegment: false };
  const digits = rawDigits.length === 8 && /^(19|20)/.test(rawDigits) ? rawDigits.slice(2, 8) : rawDigits.slice(0, 6);
  const slots = Array.from({ length: 6 }, (_, i) => digits[i] ?? '_');
  const text = formatMaskSlots(slots, separator);
  const caret = !text ? 0 : firstEmptyPos(slots);
  return { text, selectionStart: caret, selectionEnd: caret, completedLastSegment: digits.length >= 6 };
}
