/** @layout Headless image decoding via Bun.Image and PNG pixels for Bun-side scene resolution */

import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

import type { ImageSource } from '../core/image.ts';
import { type ImagePixels, registerCanvasPlatform } from '../core/platform.ts';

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

function chunkName(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

function collectIdat(bytes: Uint8Array): Buffer[] {
  const parts: Buffer[] = [];
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = readUint32(bytes, offset);
    const name = chunkName(bytes, offset + 4);
    if (name === 'IDAT') {
      parts.push(Buffer.from(bytes.subarray(offset + 8, offset + 8 + length)));
    }
    if (name === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  return parts;
}

function filterByte(filter: number, left: number, up: number, upLeft: number): number {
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

function unfilterRow(raw: Uint8Array, row: Uint8Array, previous: Uint8Array, bpp: number): void {
  const filter = raw[0]!;
  for (let i = 0; i < row.length; i++) {
    const left = i >= bpp ? row[i - bpp]! : 0;
    const up = previous[i]!;
    const upLeft = i >= bpp ? previous[i - bpp]! : 0;
    row[i] = (raw[i + 1]! + filterByte(filter, left, up, upLeft)) & 0xff;
  }
}

function expandPixel(
  colorType: number,
  source: Uint8Array,
  index: number,
  target: Uint8ClampedArray,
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

function decodePng(bytes: Uint8Array): ImagePixels {
  const width = readUint32(bytes, 16);
  const height = readUint32(bytes, 20);
  const colorType = bytes[25]!;
  const channels = CHANNELS[colorType];
  if (bytes[24] !== 8 || channels === undefined) {
    throw new Error(`Unsupported image format (PNG depth ${bytes[24]}, type ${colorType})`);
  }
  const inflated = new Uint8Array(inflateSync(Buffer.concat(collectIdat(bytes))));
  const stride = width * channels;
  const rows = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const row = rows.subarray(y * stride, (y + 1) * stride);
    const previous = y === 0 ? new Uint8Array(stride) : rows.subarray((y - 1) * stride, y * stride);
    unfilterRow(inflated.subarray(start, start + stride + 1), row, previous, channels);
  }
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index++) {
    expandPixel(colorType, rows, index, data);
  }
  return { width, height, data };
}

function dataUrlBytes(url: string): Uint8Array {
  const comma = url.indexOf(',');
  const payload = url.slice(comma + 1);
  return url.slice(0, comma).includes(';base64')
    ? new Uint8Array(Buffer.from(payload, 'base64'))
    : new TextEncoder().encode(decodeURIComponent(payload));
}

async function sourceBytes(source: ImageSource): Promise<Uint8Array> {
  const url = typeof source === 'string' ? source : source.href;
  if (url.startsWith('data:')) {
    return dataUrlBytes(url);
  }
  if (url.startsWith('http://') || url.startsWith('https://')) {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Image request failed (${response.status}): ${url}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  }
  const path = url.startsWith('file:') ? fileURLToPath(url) : url;
  return new Uint8Array(await Bun.file(path).arrayBuffer());
}

export async function decodeHeadlessImage(source: ImageSource): Promise<ImagePixels> {
  const bytes = await sourceBytes(source);
  const png = await new Bun.Image(bytes).png().bytes();
  return decodePng(png);
}

export function registerHeadlessImages(): void {
  registerCanvasPlatform({ decodeImage: decodeHeadlessImage });
}
