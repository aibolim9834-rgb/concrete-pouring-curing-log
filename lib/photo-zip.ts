// 5장 이상 현장 사진 일괄 내려받기용 무압축(Stored) UTF-8 ZIP 생성기.
// JPEG·PNG 원본은 이미 압축된 포맷이므로 무압축으로 묶으면 화질 손실 없이 빠르게 생성된다.
export const PHOTO_ZIP_THRESHOLD = 5;

export interface PhotoZipEntry {
  name: string;
  data: Uint8Array<ArrayBuffer>;
  modifiedAt?: number;
}

export interface PhotoZipMeta {
  date: string;
  building: string;
}

const UTF8_FLAG = 0x0800;
const RESERVED_WIN_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const encoder = new TextEncoder();

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function shouldZipPhotos(count: number): boolean {
  return count >= PHOTO_ZIP_THRESHOLD;
}

export function sanitizeZipSegment(value: string, fallback: string): string {
  const cleaned = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80);
  if (!cleaned || RESERVED_WIN_NAMES.test(cleaned)) return fallback;
  return cleaned;
}

// 원본 파일명을 유지하되 경로 구분자·금지 문자만 안전하게 치환하고, 대소문자 구분 없이 중복 시 (2), (3)을 붙인다.
export function uniqueZipEntryNames(names: ReadonlyArray<string>): string[] {
  const used = new Set<string>();
  return names.map((raw, index) => {
    const base = sanitizeZipSegment(raw.split(/[\\/]/).pop() || '', `photo_${index + 1}.jpg`);
    const dot = base.lastIndexOf('.');
    const hasExt = dot > 0 && dot < base.length - 1;
    const stem = hasExt ? base.slice(0, dot) : base;
    const ext = hasExt ? base.slice(dot) : '';
    let candidate = base;
    let seq = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${stem} (${seq})${ext}`;
      seq++;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

function shortZipDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  return m ? `${m[1].slice(2)}.${m[2]}.${m[3]}` : '';
}

export function buildPhotoZipFilename(
  siteName: string,
  vaultTitle: string,
  photos: ReadonlyArray<PhotoZipMeta>,
): string {
  const site = sanitizeZipSegment(siteName, '현장');
  const vault = sanitizeZipSegment(vaultTitle, '현장사진');
  const dates = Array.from(new Set(photos.map(p => shortZipDate(p.date)).filter(Boolean)));
  const buildings = Array.from(new Set(photos.map(p => sanitizeZipSegment(p.building, '')).filter(Boolean)));
  const parts = [site];
  if (dates.length === 1) parts.push(dates[0]);
  if (dates.length === 1 && buildings.length === 1) parts.push(buildings[0]);
  parts.push(vault, `${photos.length}장`);
  return `${parts.join('_')}.zip`;
}

function dosDateTime(ms?: number): { time: number; date: number } {
  const d = typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms) : new Date();
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const date = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

function writeCommonHeader(
  view: DataView,
  at: number,
  time: number,
  date: number,
  crc: number,
  size: number,
  nameLen: number,
): number {
  view.setUint16(at, 20, true);
  view.setUint16(at + 2, UTF8_FLAG, true);
  view.setUint16(at + 4, 0, true);
  view.setUint16(at + 6, time, true);
  view.setUint16(at + 8, date, true);
  view.setUint32(at + 10, crc, true);
  view.setUint32(at + 14, size, true);
  view.setUint32(at + 18, size, true);
  view.setUint16(at + 22, nameLen, true);
  view.setUint16(at + 24, 0, true);
  return at + 26;
}

// 원본 사진 버퍼를 다시 복사하지 않고 헤더 조각과 결합해 대량 다운로드 시 메모리 사용량을 절반으로 줄인다.
export function buildStoredZipParts(entries: ReadonlyArray<PhotoZipEntry>): Uint8Array<ArrayBuffer>[] {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const meta: { nameBytes: Uint8Array; time: number; date: number; crc: number; size: number; offset: number }[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const { time, date } = dosDateTime(entry.modifiedAt);
    const crc = crc32(entry.data);
    const size = entry.data.byteLength;
    const local = new Uint8Array(30 + nameBytes.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    writeCommonHeader(view, 4, time, date, crc, size, nameBytes.length);
    local.set(nameBytes, 30);

    meta.push({ nameBytes, time, date, crc, size, offset });
    parts.push(local, entry.data);
    offset += local.byteLength + size;
  }

  const cdSize = meta.reduce((sum, m) => sum + 46 + m.nameBytes.length, 0);
  const tail = new Uint8Array(cdSize + 22);
  const tailView = new DataView(tail.buffer);
  let at = 0;

  for (const m of meta) {
    tailView.setUint32(at, 0x02014b50, true);
    tailView.setUint16(at + 4, 20, true);
    at = writeCommonHeader(tailView, at + 6, m.time, m.date, m.crc, m.size, m.nameBytes.length);
    tailView.setUint16(at, 0, true);
    tailView.setUint16(at + 2, 0, true);
    tailView.setUint16(at + 4, 0, true);
    tailView.setUint32(at + 6, 0, true);
    tailView.setUint32(at + 10, m.offset, true);
    tail.set(m.nameBytes, at + 14);
    at += 14 + m.nameBytes.length;
  }

  tailView.setUint32(at, 0x06054b50, true);
  tailView.setUint16(at + 4, 0, true);
  tailView.setUint16(at + 6, 0, true);
  tailView.setUint16(at + 8, meta.length, true);
  tailView.setUint16(at + 10, meta.length, true);
  tailView.setUint32(at + 12, cdSize, true);
  tailView.setUint32(at + 16, offset, true);
  tailView.setUint16(at + 20, 0, true);

  parts.push(tail);
  return parts;
}

export function buildStoredZipBlob(entries: ReadonlyArray<PhotoZipEntry>): Blob {
  return new Blob(buildStoredZipParts(entries), { type: 'application/zip' });
}

export function buildStoredZip(entries: ReadonlyArray<PhotoZipEntry>): Uint8Array<ArrayBuffer> {
  const parts = buildStoredZipParts(entries);
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}
