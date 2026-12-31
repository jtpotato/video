/** @layout Minimal 8-bit PNG decode/encode for GIBS tile stitching without native canvas deps */

export interface PngImage {
  width: number;
  height: number;
  data: Uint8Array;
}

interface PngHeader {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
}

interface ZlibModule {
  deflateSync: (data: Uint8Array) => Uint8Array;
  inflateSync: (data: Uint8Array) => Uint8Array;
}

async function zlib(): Promise<ZlibModule> {
  const name = 'node:zlib';
  return (await import(name)) as unknown as ZlibModule;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function writeUint32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function chunkName(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

function collectIdat(bytes: Uint8Array): Uint8Array[] {
  const parts: Uint8Array[] = [];
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = readUint32(bytes, offset);
    const name = chunkName(bytes, offset + 4);
    if (name === 'IDAT') {
      parts.push(bytes.subarray(offset + 8, offset + 8 + length));
    }
    if (name === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  return parts;
}

function paeth(left: number, up: number, upLeft: number): number {
  const p = left + up - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - up);
  const pc = Math.abs(p - upLeft);
  if (pa <= pb && pa <= pc) {
    return left;
  }
  return pb <= pc ? up : upLeft;
}

function filterValue(filter: number, left: number, up: number, upLeft: number): number {
  if (filter === 1) {
    return left;
  }
  if (filter === 2) {
    return up;
  }
  if (filter === 3) {
    return (left + up) >> 1;
  }
  if (filter === 4) {
    return paeth(left, up, upLeft);
  }
  return 0;
}

function unfilterRow(
  raw: Uint8Array,
  row: Uint8Array,
  previous: Uint8Array,
  options: { filter: number; bpp: number },
): void {
  for (let i = 0; i < row.length; i++) {
    const left = i >= options.bpp ? row[i - options.bpp]! : 0;
    const up = previous[i]!;
    const upLeft = i >= options.bpp ? previous[i - options.bpp]! : 0;
    row[i] = (raw[i]! + filterValue(options.filter, left, up, upLeft)) & 0xff;
  }
}

function unfilterRows(header: PngHeader, inflated: Uint8Array): Uint8Array {
  const channels = CHANNELS[header.colorType]!;
  const stride = header.width * channels;
  const rows = new Uint8Array(stride * header.height);
  for (let y = 0; y < header.height; y++) {
    const start = y * (stride + 1);
    const row = rows.subarray(y * stride, (y + 1) * stride);
    const previous = y === 0 ? new Uint8Array(stride) : rows.subarray((y - 1) * stride, y * stride);
    row.set(inflated.subarray(start + 1, start + 1 + stride));
    unfilterRow(row, row, previous, { filter: inflated[start]!, bpp: channels });
  }
  return rows;
}

function expandPixel(
  colorType: number,
  source: Uint8Array,
  index: number,
  target: Uint8Array,
): void {
  const offset = index * CHANNELS[colorType]!;
  if (colorType === 0 || colorType === 4) {
    const gray = source[offset]!;
    target.set([gray, gray, gray, colorType === 4 ? source[offset + 1]! : 255], index * 4);
    return;
  }
  target.set(
    colorType === 6
      ? source.subarray(offset, offset + 4)
      : [source[offset]!, source[offset + 1]!, source[offset + 2]!, 255],
    index * 4,
  );
}

export async function decodePng(bytes: Uint8Array): Promise<PngImage> {
  if (SIGNATURE.some((value, index) => bytes[index] !== value)) {
    throw new Error('Not a PNG file');
  }
  const header: PngHeader = {
    width: readUint32(bytes, 16),
    height: readUint32(bytes, 20),
    bitDepth: bytes[24]!,
    colorType: bytes[25]!,
  };
  if (header.bitDepth !== 8 || CHANNELS[header.colorType] === undefined) {
    throw new Error(`Unsupported PNG format (depth ${header.bitDepth}, type ${header.colorType})`);
  }
  const inflated = (await zlib()).inflateSync(
    Buffer.concat(collectIdat(bytes).map((part) => Buffer.from(part))),
  );
  const rows = unfilterRows(header, new Uint8Array(inflated));
  const data = new Uint8Array(header.width * header.height * 4);
  for (let index = 0; index < header.width * header.height; index++) {
    expandPixel(header.colorType, rows, index, data);
  }
  return { width: header.width, height: header.height, data };
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeUint32(out, 0, data.length);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  writeUint32(out, 8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function ihdrData(width: number, height: number): Uint8Array {
  const data = new Uint8Array(13);
  writeUint32(data, 0, width);
  writeUint32(data, 4, height);
  data[8] = 8;
  data[9] = 6;
  return data;
}

function filterNone(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return raw;
}

export async function encodePng(
  width: number,
  height: number,
  rgba: Uint8Array,
): Promise<Uint8Array> {
  const parts = [
    Uint8Array.from(SIGNATURE),
    pngChunk('IHDR', ihdrData(width, height)),
    pngChunk('IDAT', (await zlib()).deflateSync(filterNone(rgba, width, height))),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  return Buffer.concat(parts);
}
