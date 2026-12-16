// 무압축(Stored) ZIP 바이너리 및 CRC-32 공용 생성기.
// Excel(.xlsx)과 현장사진 ZIP 내려받기가 같은 바이너리 포맷 생성 로직을 공유한다.
export interface StoredZipEntry {
  name: string;
  data: Uint8Array<ArrayBuffer>;
  modifiedAt?: number;
}

export interface StoredZipOptions {
  /** 파일명을 UTF-8로 표시하는 일반 목적 비트 11(0x0800) 설정 여부. 기본 true. */
  utf8?: boolean;
  /** true이면 모든 항목의 DOS 시각을 1980-01-01 00:00:00(time=0, date=33)으로 고정한다. */
  fixedDosTime?: boolean;
}

const UTF8_FLAG = 0x0800;
const encoder = new TextEncoder();

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** 바이트 배열의 IEEE 802.3 CRC-32 체크섬을 계산한다. */
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(ms?: number, fixed?: boolean): { time: number; date: number } {
  if (fixed) return { time: 0, date: 33 };
  const d = typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms) : new Date();
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const date = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

function writeCommonHeader(
  view: DataView,
  at: number,
  flags: number,
  time: number,
  date: number,
  crc: number,
  size: number,
  nameLen: number,
): number {
  view.setUint16(at, 20, true);
  view.setUint16(at + 2, flags, true);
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

/** 원본 버퍼를 복사하지 않고 헤더 조각과 결합한 Stored ZIP 바이트 파트 배열을 반환한다. */
export function buildStoredZipParts(
  entries: ReadonlyArray<StoredZipEntry>,
  options: StoredZipOptions = {},
): Uint8Array<ArrayBuffer>[] {
  const flags = options.utf8 === false ? 0 : UTF8_FLAG;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const meta: { nameBytes: Uint8Array; time: number; date: number; crc: number; size: number; offset: number }[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const { time, date } = dosDateTime(entry.modifiedAt, options.fixedDosTime);
    const crc = crc32(entry.data);
    const size = entry.data.byteLength;
    const local = new Uint8Array(30 + nameBytes.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    writeCommonHeader(view, 4, flags, time, date, crc, size, nameBytes.length);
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
    at = writeCommonHeader(tailView, at + 6, flags, m.time, m.date, m.crc, m.size, m.nameBytes.length);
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

/** Stored ZIP 파트들을 단일 연속 버퍼로 병합해 반환한다. */
export function buildStoredZip(
  entries: ReadonlyArray<StoredZipEntry>,
  options: StoredZipOptions = {},
): Uint8Array<ArrayBuffer> {
  const parts = buildStoredZipParts(entries, options);
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}
