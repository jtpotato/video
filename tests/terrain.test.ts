import { afterEach, describe, expect, test } from 'bun:test';

import { attachAttribution } from '@video/data';
import {
  createHillshade,
  Frame,
  lonLatToWorld,
  registerCanvasPlatform,
  resetCanvasPlatform,
  type TerrainGrid,
  terrainLayer,
  video,
} from '@video/renderer';
import { captureFrame, createMockContext } from '@video/renderer/testing';

afterEach(() => {
  resetCanvasPlatform();
});

interface WrittenImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

interface FakeSurface {
  canvas: CanvasImageSource;
  written: WrittenImage[];
  creates: number;
}

function registerFakeSurface(): FakeSurface {
  const state: FakeSurface = { canvas: {} as CanvasImageSource, written: [], creates: 0 };
  registerCanvasPlatform({
    createCanvas: () => {
      state.creates++;
      const ctx = {
        createImageData: (w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4),
          width: w,
          height: h,
        }),
        putImageData: (image: ImageData) => {
          state.written.push({ data: image.data, width: image.width, height: image.height });
        },
      };
      return { canvas: state.canvas, ctx: ctx as unknown as CanvasRenderingContext2D };
    },
  });
  return state;
}

function fixtureGrid(): TerrainGrid {
  const heights = [0, 0, 3, 8, 12, 5, 40, 62, 55, 30, 120, 180, 140, 90, 60, 20, 75, 95, 45, 10];
  return { bbox: [126.9, 35.1, 127.1, 35.3], cols: 5, rows: 4, heights, min: 0, max: 180 };
}

const REF_LIGHT = { x: -0.55, y: -0.55, z: 0.63 };
const REF_LIGHT_LENGTH = Math.hypot(REF_LIGHT.x, REF_LIGHT.y, REF_LIGHT.z);
const REF_PAPER = [244, 242, 236];
const REF_SHADOW = [178, 171, 156];
const REF_HIGHLIGHT = [255, 255, 255];

interface RefInput {
  heights: Float64Array;
  grid: TerrainGrid;
  cellX: number;
  cellY: number;
}

function refBoxAverage(heights: Float64Array, grid: TerrainGrid, x: number, y: number): number {
  let sum = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const xx = Math.min(grid.cols - 1, Math.max(0, x + dx));
      const yy = Math.min(grid.rows - 1, Math.max(0, y + dy));
      sum += heights[yy * grid.cols + xx]!;
    }
  }
  return sum / 9;
}

function refSmoothedHeights(grid: TerrainGrid): Float64Array {
  let heights = Float64Array.from(grid.heights);
  for (let pass = 0; pass < 4; pass++) {
    const next = new Float64Array(heights.length);
    for (let y = 0; y < grid.rows; y++) {
      for (let x = 0; x < grid.cols; x++) {
        next[y * grid.cols + x] = refBoxAverage(heights, grid, x, y);
      }
    }
    heights = next;
  }
  return heights;
}

function refSample(input: RefInput, x: number, y: number): number {
  const xx = Math.min(input.grid.cols - 1, Math.max(0, x));
  const yy = Math.min(input.grid.rows - 1, Math.max(0, y));
  return input.heights[yy * input.grid.cols + xx]!;
}

function refShade(input: RefInput, x: number, y: number): number {
  const dzdx = (refSample(input, x + 1, y) - refSample(input, x - 1, y)) / (2 * input.cellX);
  const dzdy = (refSample(input, x, y - 1) - refSample(input, x, y + 1)) / (2 * input.cellY);
  const nx = -dzdx * 4;
  const ny = -dzdy * 4;
  const length = Math.hypot(nx, ny, 1);
  return (nx * REF_LIGHT.x + ny * REF_LIGHT.y + REF_LIGHT.z) / (length * REF_LIGHT_LENGTH);
}

function refMix(from: number, to: number, t: number): number {
  return Math.round(from + (to - from) * t);
}

function refRgba(input: RefInput, x: number, y: number): number[] {
  if (refSample(input, x, y) <= 2) {
    return [0, 0, 0, 0];
  }
  const flat = REF_LIGHT.z / REF_LIGHT_LENGTH;
  const shade = refShade(input, x, y);
  const shadowed = shade < flat;
  const t = Math.min(1, Math.abs(shade - flat) / (shadowed ? 0.5 : 0.35));
  const target = shadowed ? REF_SHADOW : REF_HIGHLIGHT;
  return [
    refMix(REF_PAPER[0]!, target[0]!, t),
    refMix(REF_PAPER[1]!, target[1]!, t),
    refMix(REF_PAPER[2]!, target[2]!, t),
    255,
  ];
}

function referenceHillshade(grid: TerrainGrid): number[] {
  const heights = refSmoothedHeights(grid);
  const midLat = (((grid.bbox[1] + grid.bbox[3]) / 2) * Math.PI) / 180;
  const cellX = ((grid.bbox[2] - grid.bbox[0]) * 111.32 * Math.cos(midLat)) / grid.cols;
  const cellY = ((grid.bbox[3] - grid.bbox[1]) * 110.574) / grid.rows;
  const input: RefInput = { heights, grid, cellX, cellY };
  const out: number[] = [];
  for (let y = 0; y < grid.rows; y++) {
    for (let x = 0; x < grid.cols; x++) {
      out.push(...refRgba(input, x, y));
    }
  }
  return out;
}

function buildPixels(grid: TerrainGrid, options: Parameters<typeof createHillshade>[1] = {}) {
  const surface = registerFakeSurface();
  createHillshade(grid, options).get();
  return surface.written[0]!;
}

describe('createHillshade lazy raster', () => {
  test('builds once on first get and places the raster in world space', () => {
    const surface = registerFakeSurface();
    const grid = fixtureGrid();
    const handle = createHillshade(grid);
    expect(handle.baked).toBe(false);
    expect(surface.creates).toBe(0);
    const first = handle.get();
    expect(first).toBeDefined();
    expect(handle.baked).toBe(true);
    expect(surface.creates).toBe(1);
    expect(handle.get()).toBe(first);
    expect(surface.creates).toBe(1);
    expect(first!.image).toBe(surface.canvas);
    const [left, top] = lonLatToWorld([grid.bbox[0], grid.bbox[3]]);
    const [right, bottom] = lonLatToWorld([grid.bbox[2], grid.bbox[1]]);
    expect(first!.at).toEqual([left, top]);
    expect(first!.size).toEqual({ width: right - left, height: bottom - top });
  });

  test('default options match the original KTX hillshade pixels exactly', () => {
    const grid = fixtureGrid();
    const written = buildPixels(grid);
    expect(written.width).toBe(grid.cols);
    expect(written.height).toBe(grid.rows);
    expect([...written.data]).toEqual(referenceHillshade(grid));
  });

  test('default palette includes transparent sea-level cells and shaded land', () => {
    const written = buildPixels(fixtureGrid(), { smoothPasses: 0 });
    const data = written.data;
    expect([data[3], data[7]]).toEqual([0, 0]);
    const opaque = [...data].filter((_, index) => index % 4 === 3 && data[index] === 255);
    expect(opaque.length).toBeGreaterThan(0);
  });
});

describe('terrain hillshade handle draw', () => {
  test('handle draws in world space with an explicit camera', () => {
    registerFakeSurface();
    const grid = fixtureGrid();
    const handle = createHillshade(grid);
    const mock = createMockContext();
    const frame = new Frame(mock.ctx, { width: 100, height: 100, time: 0 });
    const camera = { x: 2048, y: 2048, zoom: 2, rotation: 0 };
    expect(handle.draw(frame, camera)).toBe(true);
    const raster = handle.get()!;
    expect(mock.calls.find((call) => call.name === 'drawImage')?.args).toEqual([
      raster.image,
      raster.at[0],
      raster.at[1],
      raster.size.width,
      raster.size.height,
    ]);
    expect(mock.calls.some((call) => call.name === 'scale')).toBe(true);
    expect(mock.writes.some((write) => write.name === 'globalAlpha')).toBe(false);
  });
});

describe('terrain hillshade drawing', () => {
  test('terrainLayer supports constant and per-frame alpha via captureFrame', () => {
    const surface = registerFakeSurface();
    const grid = fixtureGrid();
    const layer = terrainLayer(grid, { alpha: (f) => f.time * 0.5 });
    const spec = video({ duration: 2, render: [layer] });
    const atZero = captureFrame(spec, 0);
    expect(surface.creates).toBe(0);
    expect(atZero.calls.some((call) => call.name === 'drawImage')).toBe(false);
    const atOne = captureFrame(spec, 1);
    expect(atOne.writes).toContainEqual({ name: 'globalAlpha', value: 0.5 });
    const [left, top] = lonLatToWorld([grid.bbox[0], grid.bbox[3]]);
    const [right, bottom] = lonLatToWorld([grid.bbox[2], grid.bbox[1]]);
    const draw = atOne.calls.find((call) => call.name === 'drawImage');
    expect(draw?.args).toEqual([surface.canvas, left, top, right - left, bottom - top]);
  });
});

describe('terrainLayer alpha and skipping', () => {
  test('terrainLayer draws without clearing and skips undefined grids', () => {
    registerFakeSurface();
    const mock = createMockContext();
    const frame = new Frame(mock.ctx, { width: 100, height: 100, time: 0 });
    terrainLayer(undefined)(frame);
    expect(mock.calls).toEqual([]);
    terrainLayer(fixtureGrid(), { alpha: 0.35 })(frame);
    expect(mock.calls.some((call) => call.name === 'fillRect')).toBe(false);
    expect(mock.writes).toContainEqual({ name: 'globalAlpha', value: 0.35 });
    expect(mock.calls.some((call) => call.name === 'drawImage')).toBe(true);
  });
});

describe('terrain credits and sources', () => {
  test('credits attributed grids and extras when drawn and exposes sources', () => {
    registerFakeSurface();
    const credit = { text: 'Terrain: Test source' };
    const grid = attachAttribution(fixtureGrid(), [credit]);
    const extra = { attribution: [{ text: 'Extra credit' }] };
    const layer = terrainLayer(grid, { attribution: extra });
    expect(layer.sources).toEqual([grid, extra]);
    const mock = createMockContext();
    const frame = new Frame(mock.ctx, { width: 100, height: 100, time: 0 });
    layer(frame);
    expect(frame.credits).toEqual([credit, { text: 'Extra credit' }]);
    const handle = createHillshade(grid, { attribution: extra });
    expect(handle.sources).toEqual([grid, extra]);
  });

  test('unattributed grids and alpha 0 draw no credits', () => {
    registerFakeSurface();
    const grid = fixtureGrid();
    const layer = terrainLayer(grid, { alpha: 0 });
    expect(layer.sources).toEqual([]);
    const mock = createMockContext();
    const frame = new Frame(mock.ctx, { width: 100, height: 100, time: 0 });
    layer(frame);
    expect(frame.credits).toEqual([]);
    expect(mock.calls).toEqual([]);
    const plain = terrainLayer(grid);
    const plainFrame = new Frame(mock.ctx, { width: 100, height: 100, time: 0 });
    plain(plainFrame);
    expect(plainFrame.credits).toEqual([]);
  });
});

describe('terrain missing platform', () => {
  test('warns once and skips drawing without a canvas platform', () => {
    resetCanvasPlatform();
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => warnings.push(message);
    try {
      const handle = createHillshade(fixtureGrid());
      expect(handle.get()).toBeUndefined();
      expect(handle.get()).toBeUndefined();
      expect(handle.baked).toBe(false);
      const mock = createMockContext();
      const frame = new Frame(mock.ctx, { width: 100, height: 100, time: 0 });
      expect(handle.draw(frame)).toBe(false);
      expect(frame.credits).toEqual([]);
    } finally {
      console.warn = original;
    }
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('offscreen canvas');
  });
});

describe('terrain missing platform modes', () => {
  test('supports silent and throw modes', () => {
    resetCanvasPlatform();
    const throwing = createHillshade(fixtureGrid(), { missingPlatform: 'throw' });
    expect(() => throwing.get()).toThrow(/offscreen canvas/);
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => warnings.push(message);
    try {
      const silent = createHillshade(fixtureGrid(), { missingPlatform: 'silent' });
      expect(silent.get()).toBeUndefined();
    } finally {
      console.warn = original;
    }
    expect(warnings).toHaveLength(0);
  });
});

describe('terrain late platform', () => {
  test('retries when a canvas platform is registered later', () => {
    resetCanvasPlatform();
    const original = console.warn;
    console.warn = () => {};
    let handle: ReturnType<typeof createHillshade>;
    try {
      handle = createHillshade(fixtureGrid());
      expect(handle.get()).toBeUndefined();
    } finally {
      console.warn = original;
    }
    registerFakeSurface();
    expect(handle!.get()).toBeDefined();
    expect(handle!.baked).toBe(true);
  });
});

describe('terrain hillshade palette', () => {
  test('paper palette colours flat terrain', () => {
    const flat: TerrainGrid = {
      bbox: [126.9, 35.1, 127.1, 35.3],
      cols: 3,
      rows: 3,
      heights: Array.from({ length: 9 }, () => 100),
      min: 100,
      max: 100,
    };
    const written = buildPixels(flat, { paper: [10, 20, 30] });
    for (let index = 0; index < written.data.length; index += 4) {
      expect([...written.data.slice(index, index + 4)]).toEqual([10, 20, 30, 255]);
    }
  });
});

describe('terrain hillshade shading', () => {
  test('sea-level cutoff, palette, and ramp ranges shape output', () => {
    const low: TerrainGrid = {
      bbox: [126.9, 35.1, 127.1, 35.3],
      cols: 2,
      rows: 2,
      heights: [1, 1, 1, 1],
      min: 1,
      max: 1,
    };
    expect([...buildPixels(low).data]).toEqual(new Array(16).fill(0));
    expect([...buildPixels(low, { seaLevel: 0 }).data].slice(0, 4)).toEqual([244, 242, 236, 255]);
    const steep = buildPixels(fixtureGrid(), {
      smoothPasses: 0,
      paper: [1, 2, 3],
      shadow: [10, 20, 30],
      highlight: [200, 210, 220],
      shadowRange: 1e-6,
      highlightRange: 1e-6,
    });
    const rows = new Set<string>();
    for (let index = 0; index < steep.data.length; index += 4) {
      rows.add([...steep.data.slice(index, index + 4)].join(','));
    }
    expect(rows.has('10,20,30,255')).toBe(true);
    expect(rows.has('200,210,220,255')).toBe(true);
  });
});

describe('terrain hillshade lighting and resolution', () => {
  test('light, exaggeration, and smoothing passes change the raster', () => {
    const grid = fixtureGrid();
    const base = [...buildPixels(grid).data];
    const dark = [...buildPixels(grid, { light: { x: 0.55, y: 0.55, z: 0.63 } }).data];
    expect(dark).not.toEqual(base);
    const flat = [...buildPixels(grid, { exaggeration: 0 }).data];
    expect(flat).not.toEqual(base);
    const smooth0 = [...buildPixels(grid, { smoothPasses: 0 }).data];
    expect(smooth0).not.toEqual(base);
  });

  test('oversample scales raster dimensions deterministically', () => {
    const grid = fixtureGrid();
    const first = buildPixels(grid, { oversample: 2 });
    expect(first.width).toBe(grid.cols * 2);
    expect(first.height).toBe(grid.rows * 2);
    const second = buildPixels(grid, { oversample: 2 });
    expect([...second.data]).toEqual([...first.data]);
  });
});
