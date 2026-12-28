/**
 * @layout Minimal PNG decoder for 8-bit terrain tiles (RGB/RGBA, non-interlaced)
 *
 * Browser-safe: inflates IDAT with `DecompressionStream` so the same code runs in
 * Bun and the browser preview bundle.
 */

/** Decoded 8-bit RGB or RGBA image. */
export interface DecodedPng {
  /** Image width in pixels. */
  width: number;
  /** Image height in pixels. */
  height: number;
  /** Samples per pixel: 3 for RGB, 4 for RGBA. */
  channels: 3 | 4;
  /** Row-major pixel samples (length `width * height * channels`). */
  data: Uint8Array;
}

interface PngHeader {
  width: number;
  height: number;
  colorType: number;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function readType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset]!,
    bytes[offset + 1]!,
    bytes[offset + 2]!,
    bytes[offset + 3]!,
  );
}

function parseHeader(bytes: Uint8Array): PngHeader {
  for (let i = 0; i < SIGNATURE.length; i++) {
    if (bytes[i] !== SIGNATURE[i]) {
      throw new Error('Not a PNG image (bad signature)');
    }
  }
  if (readType(bytes, 12) !== 'IHDR') {
    throw new Error('PNG is missing its IHDR chunk');
  }
  const bitDepth = bytes[24]!;
  const colorType = bytes[25]!;
  const interlace = bytes[28]!;
  if (bitDepth !== 8) {
    throw new Error(`Unsupported PNG bit depth ${bitDepth} (expected 8)`);
  }
  if (interlace !== 0) {
    throw new Error('Interlaced PNG images are not supported');
  }
  return { width: readUint32(bytes, 16), height: readUint32(bytes, 20), colorType };
}

function collectIdat(bytes: Uint8Array): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = readUint32(bytes, offset);
    const type = readType(bytes, offset + 4);
    if (type === 'IDAT') {
      chunks.push(bytes.subarray(offset + 8, offset + 8 + length));
    }
    if (type === 'IEND') {
      break;
    }
    offset += length + 12;
  }
  if (chunks.length === 0) {
    throw new Error('PNG contains no IDAT image data');
  }
  return chunks;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) {
    return a;
  }
  return pb <= pc ? b : c;
}

function filterDelta(filter: number, left: number, up: number, upLeft: number): number {
  switch (filter) {
    case 0:
      return 0;
    case 1:
      return left;
    case 2:
      return up;
    case 3:
      return (left + up) >> 1;
    case 4:
      return paeth(left, up, upLeft);
    default:
      throw new Error(`Unsupported PNG filter ${filter}`);
  }
}

function unfilter(raw: Uint8Array, stride: number, height: number, bpp: number): Uint8Array {
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart]!;
    const outStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? out[outStart + x - bpp]! : 0;
      const up = y > 0 ? out[outStart - stride + x]! : 0;
      const upLeft = y > 0 && x >= bpp ? out[outStart - stride + x - bpp]! : 0;
      const delta = filterDelta(filter, left, up, upLeft);
      out[outStart + x] = (raw[rowStart + 1 + x]! + delta) & 0xff;
    }
  }
  return out;
}

/**
 * Decode an 8-bit non-interlaced RGB or RGBA PNG into raw pixel samples.
 *
 * @param bytes PNG file bytes.
 */
export async function decodePng(bytes: Uint8Array): Promise<DecodedPng> {
  const header = parseHeader(bytes);
  const channels = header.colorType === 2 ? 3 : header.colorType === 6 ? 4 : 0;
  if (channels === 0) {
    throw new Error(`Unsupported PNG colour type ${header.colorType} (expected 2/RGB or 6/RGBA)`);
  }
  const chunks = collectIdat(bytes);
  const compressed = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    compressed.set(chunk, offset);
    offset += chunk.length;
  }
  const raw = await inflate(compressed);
  const stride = header.width * channels;
  const expected = (stride + 1) * header.height;
  if (raw.length < expected) {
    throw new Error(`PNG image data is truncated (expected ${expected} bytes, got ${raw.length})`);
  }
  return {
    width: header.width,
    height: header.height,
    channels,
    data: unfilter(raw, stride, header.height, channels),
  };
}
