import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

import {
  decodePng,
  fetchTerrainGrid,
  loadTerrain,
  sampleTerrain,
  TERRAIN_ATTRIBUTION,
  type TerrainGrid,
} from '@video/data';

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(data, 8);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function terrariumBytes(elevation: number): [number, number, number] {
  const value = elevation + 32768;
  const r = Math.floor(value / 256) % 256;
  const g = Math.floor(value % 256);
  const b = Math.round((value - Math.floor(value)) * 256) % 256;
  return [r, g, b];
}

function ihdrChunk(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return chunk('IHDR', ihdr);
}

function encodePng(
  width: number,
  height: number,
  pixel: (x: number, y: number) => [number, number, number],
  filter = 0,
): Uint8Array {
  const stride = width * 3;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = filter;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const i = rowStart + 1 + x * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
    if (filter === 1) {
      for (let x = width - 1; x > 0; x--) {
        for (let c = 0; c < 3; c++) {
          const i = rowStart + 1 + x * 3 + c;
          raw[i] = (raw[i]! - raw[i - 3]!) & 0xff;
        }
      }
    }
  }
  return concatBytes([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    ihdrChunk(width, height),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

function pngResponse(elevation: number): Response {
  const [r, g, b] = terrariumBytes(elevation);
  const png = encodePng(8, 8, () => [r, g, b]);
  return new Response(new Blob([png as BlobPart]));
}

function tileFetch(counter?: { calls: number }, elevation = 123): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const match = /\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(String(input));
    if (!match) {
      return new Response('not found', { status: 404 });
    }
    if (counter) {
      counter.calls++;
    }
    return pngResponse(elevation);
  }) as unknown as typeof fetch;
}

function tempCache(): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'video-terrain-data-'));
  return { dir, file: join(dir, 'terrain.json') };
}

function storedJson(data: object): Record<string, unknown> {
  const { attribution: _attribution, ...rest } = data as { attribution?: unknown };
  return rest;
}

const tileOptions = {
  zoom: 0,
  tileUrl: 'https://tiles.test/{z}/{x}/{y}.png',
};

describe('decodePng', () => {
  test('decodes 8-bit RGB PNGs with none filters', async () => {
    const image = await decodePng(encodePng(2, 2, (x, y) => terrariumBytes(x + y * 10), 0));
    expect(image.width).toBe(2);
    expect(image.height).toBe(2);
    expect(image.channels).toBe(3);
    expect([...image.data.slice(0, 3)]).toEqual(terrariumBytes(0));
    expect([...image.data.slice(9, 12)]).toEqual(terrariumBytes(11));
  });

  test('decodes sub-filtered scanlines', async () => {
    const sub = await decodePng(encodePng(3, 1, (x) => terrariumBytes(x * 5), 1));
    expect([...sub.data.slice(6, 9)]).toEqual(terrariumBytes(10));
  });

  test('rejects non-PNG input', async () => {
    await expect(decodePng(new Uint8Array([1, 2, 3]))).rejects.toThrow(/Not a PNG/);
  });
});

describe('fetchTerrainGrid sampling', () => {
  test('samples terrarium tiles into a north-first grid in metres', async () => {
    const expected = 28;
    const fetchImpl = (async () => pngResponse(expected)) as unknown as typeof fetch;
    const grid = await fetchTerrainGrid([126.9, 37.5, 127.0, 37.6], {
      ...tileOptions,
      cols: 4,
      rows: 4,
      fetchImpl,
    });
    expect(grid.cols).toBe(4);
    expect(grid.rows).toBe(4);
    expect(grid.heights).toHaveLength(16);
    expect(grid.heights.every((height) => height === expected)).toBe(true);
    expect(grid.min).toBe(expected);
    expect(grid.max).toBe(expected);
    expect(grid.bbox).toEqual([126.9, 37.5, 127.0, 37.6]);
  });
});

describe('fetchTerrainGrid tiles', () => {
  test('fetches each covered tile once', async () => {
    const counter = { calls: 0 };
    const grid = await fetchTerrainGrid([126.9, 37.5, 127.0, 37.6], {
      ...tileOptions,
      cols: 2,
      rows: 2,
      fetchImpl: tileFetch(counter),
    });
    expect(counter.calls).toBe(1);
    expect(grid.heights[0]).toBe(123);
  });

  test('fails clearly when a tile request fails', async () => {
    const fetchImpl = (async () =>
      new Response('nope', { status: 503 })) as unknown as typeof fetch;
    await expect(
      fetchTerrainGrid([126.9, 37.5, 127.0, 37.6], { ...tileOptions, fetchImpl }),
    ).rejects.toThrow(/HTTP 503/);
  });
});

describe('loadTerrain fetch', () => {
  test('returns the grid with terrain attribution and caches the plain grid', async () => {
    const { dir, file } = tempCache();
    try {
      const terrain = await loadTerrain([126.9, 37.5, 127.0, 37.6], {
        ...tileOptions,
        cache: file,
        size: 4,
        fetchImpl: tileFetch(),
      });
      expect(terrain.attribution).toEqual([TERRAIN_ATTRIBUTION]);
      expect(terrain.attribution[0]!.text).toContain('Terrain');
      expect(terrain.rows).toBe(4);
      expect(terrain.cols).toBe(3);
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(storedJson(terrain));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadTerrain cache', () => {
  test('reads an existing cache without fetching and re-attaches attribution', async () => {
    const { dir, file } = tempCache();
    try {
      const cached: TerrainGrid = {
        bbox: [126.9, 37.5, 127.0, 37.6],
        cols: 2,
        rows: 2,
        heights: [1, 2, 3, 4],
        min: 1,
        max: 4,
      };
      writeFileSync(file, JSON.stringify(cached));
      let called = false;
      const fetchImpl = (async () => {
        called = true;
        return new Response('{}');
      }) as unknown as typeof fetch;
      const terrain = await loadTerrain([126.9, 37.5, 127.0, 37.6], { cache: file, fetchImpl });
      expect(terrain).toEqual({ ...cached, attribution: [TERRAIN_ATTRIBUTION] });
      expect(called).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('sampleTerrain', () => {
  const grid: TerrainGrid = {
    bbox: [0, 0, 1, 1],
    cols: 2,
    rows: 2,
    heights: [0, 10, 20, 30],
    min: 0,
    max: 30,
  };

  test('bilinearly interpolates cell centres', () => {
    expect(sampleTerrain(grid, 0.5, 0.5)).toBeCloseTo(15);
    expect(sampleTerrain(grid, 0.25, 0.75)).toBeCloseTo(0);
    expect(sampleTerrain(grid, 0.75, 0.25)).toBeCloseTo(30);
  });

  test('clamps out-of-bounds positions to the grid edge', () => {
    expect(sampleTerrain(grid, -5, 5)).toBeCloseTo(0);
    expect(sampleTerrain(grid, 5, -5)).toBeCloseTo(30);
  });
});
