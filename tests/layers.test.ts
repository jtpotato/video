import { describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import { attachAttribution } from '@video/data';
import {
  basemapLayer,
  cameraForBounds,
  Frame,
  type GeoJSON,
  type GeoJSONFeatureCollection,
  type GeoJSONStyle,
  type GraticuleOptions,
  lonLatBounds,
  lonLatToBounds,
  lonLatToWorld,
  sequence,
  toLonLatBounds,
  video,
  worldLayer,
} from '@video/renderer';
import { captureFrame, drawnTexts } from '@video/renderer/testing';

import { createMockCtx } from './helpers/mock-ctx.ts';

type LayerEvent =
  | { type: 'clear'; color: string | undefined }
  | { type: 'grid'; options: GraticuleOptions | undefined }
  | { type: 'geo'; data: GeoJSON; style: GeoJSONStyle | undefined };

function layerRecorder() {
  const { ctx, calls, writes } = createMockCtx();
  const frame = new Frame(ctx, { width: 100, height: 100, time: 0 });
  const events: LayerEvent[] = [];
  frame.clear = (color?: string) => {
    events.push({ type: 'clear', color });
  };
  frame.grid = (options?: GraticuleOptions) => {
    events.push({ type: 'grid', options });
  };
  frame.geo = (data: GeoJSON, style?: GeoJSONStyle) => {
    events.push({ type: 'geo', data, style });
  };
  return { frame, events, calls, writes };
}

const countries: GeoJSON = { type: 'FeatureCollection', features: [] };
const borders: GeoJSON = { type: 'MultiLineString', coordinates: [] };
const land: GeoJSON = { type: 'FeatureCollection', features: [] };

describe('worldLayer defaults', () => {
  test('strokes shared borders once and fills countries when land is absent', () => {
    const { frame, events } = layerRecorder();
    worldLayer({ countries, borders })(frame);
    expect(events.some((event) => event.type === 'clear')).toBe(false);
    expect(events[0]).toEqual({
      type: 'grid',
      options: { step: 10, alpha: 0.55, labels: true },
    });
    const geos = events.filter((event) => event.type === 'geo');
    expect(geos.map((event) => event.data)).toEqual([countries, borders]);
    expect(geos[0]?.style).toEqual({ fill: frame.theme.land });
    expect(geos[0]?.style?.stroke).toBeUndefined();
    expect(geos[1]?.style).toEqual({
      stroke: frame.theme.border,
      width: 1.4,
      alpha: 0.85,
    });
  });

  test('uses land polygons for the default fill when available', () => {
    const { frame, events } = layerRecorder();
    worldLayer({ countries, borders, land })(frame);
    const geos = events.filter((event) => event.type === 'geo');
    expect(geos.map((event) => event.data)).toEqual([land, borders]);
    expect(geos[0]?.style).toEqual({ fill: frame.theme.land });
    expect(geos[1]?.style).toEqual({
      stroke: frame.theme.border,
      width: 1.4,
      alpha: 0.85,
    });
  });
});

describe('worldLayer coordinate labels', () => {
  const world = { countries, borders };
  const camera = () => ({ x: 2048, y: 2048, zoom: 0.5, rotation: 0 });

  function gridVideo(grid?: GraticuleOptions) {
    return video({
      duration: 1,
      width: 800,
      height: 400,
      camera,
      render: [(f) => f.clear(), worldLayer(world, grid ? { grid } : {})],
    });
  }

  test('draws coordinate labels by default', () => {
    const labels = drawnTexts(captureFrame(gridVideo(), 0).calls);
    expect(labels).toContain('10°E');
    expect(labels).toContain('15°S');
  });

  test('hides coordinate labels with grid.labels false while keeping grid lines', () => {
    const capture = captureFrame(gridVideo({ labels: false }), 0);
    expect(drawnTexts(capture.calls).filter((text) => text.includes('°'))).toEqual([]);
    expect(capture.calls.some((call) => call.name === 'stroke')).toBe(true);
  });
});

describe('worldLayer overrides', () => {
  test('merges partial grid options over the world defaults', () => {
    const { frame, events } = layerRecorder();
    worldLayer({ countries, borders }, { grid: { labels: false } })(frame);
    expect(events[0]).toEqual({
      type: 'grid',
      options: { step: 10, alpha: 0.55, labels: false },
    });
  });

  test('keeps style overrides and skip flags working', () => {
    const { frame, events } = layerRecorder();
    worldLayer(
      { countries, borders, land },
      {
        grid: false,
        land: false,
        countries: { fill: '#ff0000' },
        borders: false,
      },
    )(frame);
    expect(events).toEqual([{ type: 'geo', data: countries, style: { fill: '#ff0000' } }]);
  });

  test('ignores land style when world has no land', () => {
    const { frame, events } = layerRecorder();
    worldLayer({ countries, borders }, { land: { fill: '#ff0000' } })(frame);
    const geos = events.filter((event) => event.type === 'geo');
    expect(geos.map((event) => event.data)).toEqual([countries, borders]);
    expect(geos[0]?.style).toEqual({ fill: frame.theme.land });
  });
});

describe('worldLayer alpha', () => {
  test('applies layer alpha to drawn content without clearing', () => {
    const { frame, events } = layerRecorder();
    const alphas: number[] = [];
    const originalGeo = frame.geo.bind(frame);
    frame.geo = (data, style) => {
      alphas.push(frame.ctx.globalAlpha);
      originalGeo(data, style);
    };
    worldLayer({ countries, borders }, { land: { fill: '#ff0000' }, alpha: 0.5 })(frame);
    const geos = events.filter((event) => event.type === 'geo');
    expect(geos.map((event) => event.data)).toEqual([countries, borders]);
    expect(geos[0]?.style).toEqual({ fill: frame.theme.land });
    expect(alphas).toEqual([0.5, 0.5]);
    expect(events.some((event) => event.type === 'clear')).toBe(false);
  });

  test('accepts a per-frame alpha function and skips when it returns 0', () => {
    const { frame, events } = layerRecorder();
    const alphas: number[] = [];
    const originalGeo = frame.geo.bind(frame);
    frame.geo = (data, style) => {
      alphas.push(frame.ctx.globalAlpha);
      originalGeo(data, style);
    };
    worldLayer({ countries, borders }, { grid: false, alpha: () => 0.25 })(frame);
    expect(alphas).toEqual([0.25, 0.25]);
    events.length = 0;
    alphas.length = 0;
    worldLayer({ countries, borders }, { grid: false, alpha: () => 0 })(frame);
    expect(events).toEqual([]);
  });
});

describe('Frame.worldImage', () => {
  test('draws under the camera transform like withCamera + image', () => {
    const image = {} as CanvasImageSource;
    const camera = { x: 120, y: -40, zoom: 2.5, rotation: 0.3 };
    const initial = { x: 0, y: 0, zoom: 1, rotation: 0 };
    const a = createMockCtx();
    const frameA = new Frame(a.ctx, { width: 400, height: 300, time: 0, camera: initial });
    frameA.worldImage(image, [10, 20], { width: 30, height: 40 }, camera);
    const b = createMockCtx();
    const frameB = new Frame(b.ctx, { width: 400, height: 300, time: 0, camera: initial });
    frameB.withCamera(camera, () => frameB.image(image, [10, 20], { width: 30, height: 40 }));
    expect(a.calls).toEqual(b.calls);
    expect(frameA.camera).toEqual(initial);
    expect(a.calls.find((call) => call.name === 'drawImage')?.args).toEqual([
      image,
      10,
      20,
      30,
      40,
    ]);
  });
});

describe('Frame.worldImage defaults', () => {
  test('defaults to the current camera and natural size', () => {
    const image = {} as CanvasImageSource;
    const camera = { x: 2048, y: 2048, zoom: 2, rotation: 0 };
    const { ctx, calls } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera });
    frame.worldImage(image, [2040, 2040]);
    expect(calls.find((call) => call.name === 'drawImage')?.args).toEqual([image, 2040, 2040]);
    expect(calls.filter((call) => call.name === 'scale')[0]?.args).toEqual([2, 2]);
    expect(frame.camera).toEqual(camera);
  });
});

describe('Frame.worldImage pixels', () => {
  test('places a raster in world space on a real canvas', () => {
    const source = createCanvas(4, 4);
    const sourceCtx = source.getContext('2d');
    sourceCtx.fillStyle = '#ff0000';
    sourceCtx.fillRect(0, 0, 4, 4);
    const dest = createCanvas(100, 100);
    const destCtx = dest.getContext('2d') as unknown as CanvasRenderingContext2D;
    const frame = new Frame(destCtx, {
      width: 100,
      height: 100,
      time: 0,
      camera: { x: 0, y: 0, zoom: 1, rotation: 0 },
    });
    frame.clear('#000000');
    frame.worldImage(source as unknown as CanvasImageSource, [0, 0], { width: 10, height: 10 });
    const data = destCtx.getImageData(0, 0, 100, 100).data;
    const pixel = (x: number, y: number) => {
      const index = (y * 100 + x) * 4;
      return [data[index], data[index + 1], data[index + 2]];
    };
    expect(pixel(55, 55)).toEqual([255, 0, 0]);
    expect(pixel(45, 55)).toEqual([0, 0, 0]);
    expect(pixel(65, 55)).toEqual([0, 0, 0]);
  });
});

describe('Frame.screen and worldToScreen', () => {
  test('screen projects lon/lat locations and worldToScreen projects world points', () => {
    const { ctx } = createMockCtx();
    const camera = { x: 2100, y: 1900, zoom: 3, rotation: 0.2 };
    const frame = new Frame(ctx, { width: 400, height: 300, time: 0, camera });
    const location: [number, number] = [127, 37.5];
    expect(frame.screen(location)).toEqual(frame.worldToScreen(lonLatToWorld(location)));
    const other = { x: 2000, y: 2000, zoom: 1.5, rotation: 0 };
    expect(frame.screen(location, other)).toEqual(
      frame.worldToScreen(lonLatToWorld(location), other),
    );
    expect(frame.camera).toEqual(camera);
  });
});

describe('geographic bounds shapes', () => {
  test('projection helpers accept both objects and [west, south, east, north] tuples', () => {
    const object = { west: -10, south: 35, east: 30, north: 60 };
    const tuple = [-10, 35, 30, 60] as const;
    expect(toLonLatBounds(object)).toEqual(object);
    expect(toLonLatBounds(tuple)).toEqual(object);
    expect(lonLatToBounds(tuple)).toEqual(lonLatToBounds(object));
    const viewport = { width: 1920, height: 1080 };
    expect(cameraForBounds(tuple, viewport, 0.1)).toEqual(cameraForBounds(object, viewport, 0.1));
    expect(cameraForBounds(tuple, viewport)).toEqual(cameraForBounds(object, viewport));
  });

  test('cameraForBounds uses padding carried by lonLatBounds() unless overridden', () => {
    const bounds = lonLatBounds(
      [
        [0, 0],
        [10, 10],
      ],
      0.25,
    );
    const viewport = { width: 1920, height: 1080 };
    const plain = { west: 0, south: 0, east: 10, north: 10 };
    expect(cameraForBounds(bounds, viewport).zoom).toBeCloseTo(
      cameraForBounds(plain, viewport, 0.25).zoom,
      8,
    );
    expect(cameraForBounds(bounds, viewport, 0.05).zoom).toBeCloseTo(
      cameraForBounds(plain, viewport, 0.05).zoom,
      8,
    );
  });
});

const coverCountries: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-170, -80],
            [170, -80],
            [170, 80],
            [-170, 80],
            [-170, -80],
          ],
        ],
      },
    },
  ],
};

const coverBasemap: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'green' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-170, -80],
            [170, -80],
            [170, 80],
            [-170, 80],
            [-170, -80],
          ],
        ],
      },
    },
  ],
};

const centerCamera = { x: 2048, y: 2048, zoom: 1, rotation: 0 };

function canvasFrame(
  width = 100,
  height = 100,
): {
  ctx: CanvasRenderingContext2D;
  frame: Frame;
} {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    frame: new Frame(ctx, { width, height, time: 0, camera: centerCamera }),
  };
}

function pixelAt(ctx: CanvasRenderingContext2D, x: number, y: number): number[] {
  const data = ctx.getImageData(x, y, 1, 1).data;
  return [data[0]!, data[1]!, data[2]!];
}

describe('composable layer pixels', () => {
  test('worldLayer alpha blends over an existing background on a real canvas', () => {
    const { ctx, frame } = canvasFrame();
    frame.clear('#ff0000');
    worldLayer(
      { countries: coverCountries, borders },
      { grid: false, countries: { fill: '#0000ff' }, borders: false, alpha: 0.5 },
    )(frame);
    const [r, g, b] = pixelAt(ctx, 50, 50);
    expect(r).toBeGreaterThan(100);
    expect(b).toBeGreaterThan(100);
    expect(g).toBeLessThan(30);
  });

  test('basemapLayer fades inside a scene window instead of clearing', () => {
    const full = canvasFrame();
    full.frame.clear('#ff0000');
    basemapLayer(coverBasemap, { variant: 'dark' })(full.frame);
    const opaque = pixelAt(full.ctx, 50, 50);

    const faded = canvasFrame();
    faded.frame.clear('#ff0000');
    const draw = sequence([0, 2, basemapLayer(coverBasemap, { variant: 'dark' }), [0.4, 0.4]]);
    draw(new Frame(faded.ctx, { width: 100, height: 100, time: 0.2, camera: centerCamera }));
    const blended = pixelAt(faded.ctx, 50, 50);
    expect(blended).not.toEqual(opaque);
    expect(blended).not.toEqual([255, 0, 0]);
  });
});

describe('stacking layers', () => {
  test('stacking worldLayer and basemapLayer draws both without clearing', () => {
    const { ctx, calls } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera: centerCamera });
    const clearCalls: string[] = [];
    frame.clear = (color?: string) => {
      clearCalls.push(color ?? 'default');
    };
    worldLayer({ countries: coverCountries, borders }, { grid: false, borders: false })(frame);
    basemapLayer(coverBasemap, { variant: 'dark' })(frame);
    expect(clearCalls).toEqual([]);
    expect(calls.filter((call) => call.name === 'fill').length).toBeGreaterThanOrEqual(2);
  });
});

describe('basemapLayer sources and credits', () => {
  test('resolver data is credited and appended to sources on draw', () => {
    const credited = attachAttribution({ ...coverBasemap }, [{ text: 'Resolver OSM' }]);
    const extra = { attribution: [{ text: 'Extra source' }] };
    const layer = basemapLayer(() => credited, { attribution: extra });
    expect(layer.sources).toEqual([extra]);
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera: centerCamera });
    layer(frame);
    expect(layer.sources).toEqual([extra, credited]);
    expect(frame.credits).toEqual([{ text: 'Extra source' }, { text: 'Resolver OSM' }]);
  });

  test('static attributed data is listed in sources immediately and credited on draw', () => {
    const credited = attachAttribution({ ...coverBasemap }, [{ text: 'Static OSM' }]);
    const layer = basemapLayer(credited, { variant: 'dark' });
    expect(layer.sources).toEqual([credited]);
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera: centerCamera });
    layer(frame);
    expect(frame.credits).toEqual([{ text: 'Static OSM' }]);
  });
});

describe('worldLayer sources', () => {
  test('sources include attributed world data and drawing credits it', () => {
    const world = attachAttribution({ countries: coverCountries, borders }, [
      { text: 'Natural Earth' },
    ]);
    const layer = worldLayer(world, { grid: false });
    expect(layer.sources).toEqual([world]);
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera: centerCamera });
    layer(frame);
    expect(frame.credits).toEqual([{ text: 'Natural Earth' }]);
  });
});

// ---------------------------------------------------------------------------
// Wave 1 renderer spine: animatable tracks, declarative layers, primitives, map
// ---------------------------------------------------------------------------

import {
  areaChart,
  arrival,
  arrow,
  backdrop,
  barRace,
  bars,
  blend,
  callout,
  cameraTrack,
  choroplethStyle,
  circle,
  colorScale,
  compileLayer,
  counter,
  donut,
  easeOutCubic,
  ellipse,
  envelope,
  extrude,
  fit,
  focus,
  follow,
  geology,
  globe,
  glow,
  gradient,
  grain,
  group,
  image,
  journey,
  keys,
  kineticTitle,
  type Layer,
  LAYER_TIMING,
  line,
  linear,
  lineChart,
  marker,
  mask,
  mix,
  mixValue,
  particles,
  pin,
  plate,
  polygon,
  polyline,
  prism,
  progress,
  rect,
  renderFrame,
  resolveAnimatable,
  route,
  type Scene,
  type SceneLayer,
  sceneTimeRefs,
  spring,
  station,
  terminator,
  text,
  type TimedLayer,
  timeline,
  titleCard,
  track,
  type Transition,
  validateVideo,
  type VideoSpec,
  vignette,
  withTransition,
} from '@video/renderer';
import { resolveScene } from '@video/renderer/testing';

import mapStarter from '../videos/map-starter/src/video.ts';
import arrivalScene from '../videos/south-korea/src/video.ts';
import { mapStarterFixtures } from './fixtures/map-starter.ts';
import { southKoreaFixtures } from './fixtures/south-korea.ts';

const FRAME_W = 200;
const FRAME_H = 100;

function frameFor(
  time: number,
  markers: Record<string, number> = {},
  record = false,
): {
  frame: Frame;
  calls: { name: string; args: unknown[] }[];
  writes: { name: string; value: unknown }[];
} {
  const { ctx, calls, writes } = createMockCtx();
  return {
    frame: new Frame(ctx, {
      width: FRAME_W,
      height: FRAME_H,
      time,
      markers,
      record,
      camera: { x: 2048, y: 2048, zoom: 1, rotation: 0 },
    }),
    calls,
    writes,
  };
}

function alphaWrites(writes: { name: string; value: unknown }[]): number[] {
  return writes
    .filter((write) => write.name === 'globalAlpha' && typeof write.value === 'number')
    .map((write) => write.value as number);
}

function translateCalls(calls: { name: string; args: unknown[] }[]): number[][] {
  return calls.filter((call) => call.name === 'translate').map((call) => call.args as number[]);
}

function scaleCalls(calls: { name: string; args: unknown[] }[]): number[][] {
  return calls.filter((call) => call.name === 'scale').map((call) => call.args as number[]);
}

function drawScene(
  scene: Scene,
  time: number,
  markers: Record<string, number> = {},
): ReturnType<typeof frameFor> {
  const out = frameFor(time, markers);
  scene.draw(out.frame);
  return out;
}

function captureLayers(
  render: SceneLayer,
  time: number,
  markers: Record<string, number> = {},
): ReturnType<typeof captureFrame> {
  const spec = video({ duration: 4, width: FRAME_W, height: FRAME_H, markers, render });
  return captureFrame(spec, time);
}

function digestCalls(calls: { name: string; args: unknown[] }[]): string {
  return new Bun.CryptoHasher('sha256').update(JSON.stringify(calls)).digest('hex').slice(0, 16);
}

function compiledScene(layer: Layer, markers: Record<string, number> = {}): Scene {
  return compileLayer(layer, markers) as Scene;
}

describe('animatable progress and resolveAnimatable', () => {
  test('progress resolves marker refs and records a tween time use when recording', () => {
    const { frame } = frameFor(3, { cue: 2 });
    expect(progress('cue', 2, linear).resolve(frame, frame.markers)).toBeCloseTo(0.5);
    const rec = frameFor(3, { cue: 2 }, true);
    progress('cue', 2, linear).resolve(rec.frame, rec.frame.markers);
    expect(rec.frame.timeUses).toContainEqual({ kind: 'tween', ref: 'cue', start: 2, end: 4 });
  });

  test('resolveAnimatable handles literals, functions, and tracks', () => {
    const { frame } = frameFor(2);
    expect(resolveAnimatable(7, frame)).toBe(7);
    expect(resolveAnimatable((f) => f.time * 3, frame)).toBe(6);
    expect(resolveAnimatable(progress(0, 2, linear), frame)).toBeCloseTo(1);
  });
});

describe('animatable keys', () => {
  test('sorts frames, clamps ends, and eases into each key', () => {
    const track = keys<number>([
      [4, 0.5],
      [0, 0],
      ['route', 1, easeOutCubic],
    ]);
    const at = (time: number) => track.resolve(frameFor(time, { route: 2 }).frame, { route: 2 });
    expect(at(-1)).toBe(0);
    expect(at(0)).toBe(0);
    expect(at(1)).toBeCloseTo(0.875);
    expect(at(2)).toBeCloseTo(1);
    expect(at(3)).toBeCloseTo(0.75);
    expect(at(10)).toBe(0.5);
  });

  test('supports object frames and color values via mixValue', () => {
    const track = keys([
      { at: 0, value: '#000000' },
      { at: 2, value: '#ffffff' },
    ]);
    expect(track.resolve(frameFor(1).frame, {})).toBe('rgb(128, 128, 128)');
  });
});

describe('animatable spring and mix', () => {
  test('spring is a closed-form damped oscillator with overshoot and settle', () => {
    const under = spring(0, { stiffness: 170, damping: 14, mass: 1 });
    const at = (t: number) => under.resolve(frameFor(t).frame, {});
    expect(at(0)).toBe(0);
    let peak = 0;
    for (let t = 0; t <= 4; t += 0.02) {
      peak = Math.max(peak, at(t));
    }
    expect(peak).toBeGreaterThan(1.05);
    expect(at(10)).toBe(1);
    const crit = spring(0, { stiffness: 100, damping: 20, mass: 1 });
    expect(crit.resolve(frameFor(10).frame, {})).toBe(1);
    const over = spring(0, { stiffness: 100, damping: 40, mass: 1 });
    expect(over.resolve(frameFor(0).frame, {})).toBe(0);
    expect(over.resolve(frameFor(10).frame, {})).toBe(1);
    expect(over.resolve(frameFor(0.1).frame, {})).toBeLessThan(1);
    const shifted = spring(1, { from: 5, to: 10 });
    expect(shifted.resolve(frameFor(0.5).frame, {})).toBe(5);
    expect(shifted.resolve(frameFor(20).frame, {})).toBe(10);
  });

  test('mix interpolates values through an animatable progress', () => {
    const { frame } = frameFor(1, { go: 0 });
    const color = mix('#000000', '#ffffff', progress('go', 2, linear));
    expect(color.resolve(frame, frame.markers)).toBe('rgb(128, 128, 128)');
    const point = mix([0, 0] as [number, number], [10, 20] as [number, number], 0.5);
    expect(point.resolve(frame, {})).toEqual([5, 10]);
  });
});

describe('mixValue numbers, colors, vectors, and rects', () => {
  test('interpolates scalars, colors, vectors, and rect tuples', () => {
    expect(mixValue(0, 10, 0.25)).toBe(2.5);
    expect(mixValue('#000000', '#ffffff', 0.5)).toBe('rgb(128, 128, 128)');
    expect(mixValue('rgba(0, 0, 0, 0.2)', 'rgba(100, 200, 50, 1)', 0.5)).toBe(
      'rgba(50, 100, 25, 0.6)',
    );
    const v2 = mixValue([0, 0] as [number, number], [10, 20] as [number, number], 0.5);
    expect(v2).toEqual([5, 10]);
    const v3 = mixValue([0, 0, 0], [10, 20, 30], 0.5);
    expect(v3).toEqual([5, 10, 15]);
    const box = mixValue([0, 0, 100, 100], [10, 20, 200, 300], 0.5);
    expect(box).toEqual([5, 10, 150, 200]);
  });
});

describe('mixValue arrays, cameras, objects, and fallback', () => {
  test('interpolates point arrays, cameras, and nested plain objects', () => {
    const points = mixValue(
      [
        [0, 0],
        [10, 10],
      ],
      [
        [10, 20],
        [20, 40],
      ],
      0.5,
    );
    expect(points).toEqual([
      [5, 10],
      [15, 25],
    ]);
    const camera = mixValue(
      { x: 0, y: 0, zoom: 1, rotation: 0 },
      { x: 10, y: 20, zoom: 4, rotation: 0.5 },
      0.5,
    );
    expect(camera).toEqual({ x: 5, y: 10, zoom: 2, rotation: 0.25 });
    const object = mixValue(
      { a: 0, b: { c: [0, 0] as [number, number] }, label: 'x' },
      { a: 10, b: { c: [10, 10] as [number, number] }, label: 'y' },
      0.5,
    );
    expect(object).toEqual({ a: 5, b: { c: [5, 5] }, label: 'x' });
  });

  test('falls back to a step for non-interpolable values', () => {
    expect(mixValue('foo', 'bar', 0.5)).toBe('foo');
    expect(mixValue('foo', 'bar', 1)).toBe('bar');
    expect(mixValue(false, true, 0.9)).toBe(false);
  });
});

describe('compileLayer element windows', () => {
  test('compiles element timing to a scene window with transition timing', () => {
    const markers = { start: 1, end: 3 };
    const layer = rect([10, 20, 30, 40], { fill: '#ff0000', at: 'start', until: 'end' });
    const compiled = compiledScene(layer, markers);
    expect(compiled.in).toBe('start');
    expect(compiled.out).toEqual(['end', 0.4]);
    expect(compiled.fadeIn).toBe(0);
    expect(compiled.fadeOut).toBe(0);
    expect((compiled.draw as TimedLayer)[LAYER_TIMING]?.end(markers)).toBeCloseTo(3.4);
    expect(drawScene(compiled, 0.5, markers).calls.some((c) => c.name === 'fillRect')).toBe(false);
    const entering = drawScene(compiled, 1.2, markers);
    expect(entering.calls.some((c) => c.name === 'fillRect')).toBe(true);
    expect(alphaWrites(entering.writes).some((alpha) => Math.abs(alpha - 0.875) < 1e-6)).toBe(true);
    expect(drawScene(compiled, 3.4, markers).calls.some((c) => c.name === 'fillRect')).toBe(false);
  });

  test('defaults to no enter at zero and fade exit when until is set', () => {
    const atZero = compiledScene(rect([0, 0, 10, 10], { fill: '#fff', at: 0 }));
    const start = drawScene(atZero, 0);
    expect(start.calls.some((c) => c.name === 'fillRect')).toBe(true);
    expect(alphaWrites(start.writes).every((alpha) => alpha === 1)).toBe(true);
    const fading = compiledScene(rect([0, 0, 10, 10], { fill: '#fff', until: 2 }));
    const exit = drawScene(fading, 2.2);
    expect(alphaWrites(exit.writes).some((alpha) => alpha > 0 && alpha < 1)).toBe(true);
  });
});

function transitionDraw(enter: Transition) {
  const layer = rect([10, 10, 20, 20], { fill: '#fff', at: 1, enter });
  const compiled = compiledScene(layer);
  return drawScene(compiled, 1.2);
}

function hasTranslate(
  calls: { name: string; args: unknown[] }[],
  axis: 0 | 1,
  target: number,
): boolean {
  return translateCalls(calls).some((args) => Math.abs(args[axis]! - target) < 1e-6);
}

function hasScale(calls: { name: string; args: unknown[] }[], target: number): boolean {
  return scaleCalls(calls).some((args) => Math.abs(args[0]! - target) < 1e-6);
}

describe('compileLayer enter transitions', () => {
  test('implements rise, drop, slide-left, slide-right, scale, pop, and none', () => {
    const rise = transitionDraw({ type: 'rise', distance: 40, duration: 0.4 });
    expect(rise.calls.some((c) => c.name === 'fillRect')).toBe(true);
    expect(hasTranslate(rise.calls, 1, 5)).toBe(true);
    expect(
      hasTranslate(transitionDraw({ type: 'drop', distance: 40, duration: 0.4 }).calls, 1, -5),
    ).toBe(true);
    expect(
      hasTranslate(transitionDraw({ type: 'slide-left', distance: 40, duration: 0.4 }).calls, 0, 5),
    ).toBe(true);
    expect(
      hasTranslate(
        transitionDraw({ type: 'slide-right', distance: 40, duration: 0.4 }).calls,
        0,
        -5,
      ),
    ).toBe(true);
    const scale = transitionDraw({ type: 'scale', from: 0.92, duration: 0.4 });
    expect(hasScale(scale.calls, 0.99)).toBe(true);
    expect(hasTranslate(scale.calls, 0, 100)).toBe(true);
    expect(hasScale(transitionDraw({ type: 'pop', from: 0.6, duration: 0.4 }).calls, 0.95)).toBe(
      true,
    );
    const none = transitionDraw('none');
    expect(none.calls.some((c) => c.name === 'scale')).toBe(false);
  });
});

describe('compileLayer exit and unsupported transitions', () => {
  test('throws clear not-implemented errors for wipe and blur transitions', () => {
    expect(() =>
      compileLayer(rect([0, 0, 10, 10], { fill: '#fff', at: 1, enter: 'wipe' }), {}),
    ).toThrow("Transition 'wipe' is not implemented yet");
    expect(() =>
      compileLayer(rect([0, 0, 10, 10], { fill: '#fff', until: 2, exit: 'blur' }), {}),
    ).toThrow("Transition 'blur' is not implemented yet");
  });

  test('withTransition resolves timing against markers and alpha tracks', () => {
    const { frame, writes } = frameFor(1, { go: 0 });
    const draw = withTransition((f) => f.rect([0, 0, 10, 10], '#fff'), {
      at: 'go',
      alpha: progress(0, 2, linear),
    });
    draw(frame);
    expect(alphaWrites(writes)).toContain(0.5);
  });
});

describe('layer marker validation', () => {
  test('unknown marker names throw in video() with the existing error format', () => {
    const base = { name: 'demo', duration: 5, markers: { start: 0 } };
    const message = 'Timeline marker "missing" is not defined in demo (available: start)';
    expect(() =>
      video({ ...base, render: [rect([0, 0, 10, 10], { fill: '#fff', at: 'missing' })] }),
    ).toThrow(message);
    expect(() =>
      video({
        ...base,
        render: [rect([0, 0, 10, 10], { fill: '#fff', alpha: progress('missing', 1) })],
      }),
    ).toThrow(message);
  });

  test('validateVideo reports raw spec layer marker errors instead of throwing', () => {
    const rawBad: VideoSpec = {
      name: 'demo',
      width: FRAME_W,
      height: FRAME_H,
      fps: 60,
      duration: 5,
      markers: { start: 0 },
      render: [rect([0, 0, 10, 10], { fill: '#fff', at: 'missing' })] as SceneLayer,
    };
    expect(validateVideo(rawBad).some((d) => d.kind === 'unknown-marker')).toBe(true);
  });
});

describe('group stagger and flattening', () => {
  test('flattens children, staggers implicit at, and keeps explicit at', () => {
    const compiled = compileLayer(
      group({ at: 1, until: 5, enter: 'fade', exit: 'fade', stagger: 0.5 }, [
        rect([0, 0, 10, 10], { fill: '#fff' }),
        rect([0, 0, 10, 10], { fill: '#0f0' }),
        rect([0, 0, 10, 10], { fill: '#00f', at: 2 }),
      ]),
      {},
    ) as Scene[];
    expect(compiled).toHaveLength(3);
    expect(compiled.map((scene) => scene.in)).toEqual([1, 1.5, 2]);
    expect(compiled[0]!.out).toBeCloseTo(5.5);
  });

  test('supports the single-options overload and nested stagger inheritance', () => {
    const compiled = compileLayer(
      group({
        at: 'start',
        until: 'end',
        layers: [
          group({ stagger: 0.5, enter: { type: 'pop', duration: 0.5 } }, [
            marker([0, 0], 'A'),
            marker([1, 0], 'B'),
          ]),
        ],
      }),
      { start: 2, end: 8 },
    ) as Scene[];
    expect(compiled.map((scene) => scene.in)).toEqual(['start', ['start', 0.5]]);
  });
});

describe('group style and camera', () => {
  test('merges group style into children with child overrides winning', () => {
    const compiled = compileLayer(
      group({ at: 0, style: { fill: '#ff0000', stroke: '#00ff00' } }, [
        rect([0, 0, 10, 10], {}),
        rect([0, 0, 10, 10], { fill: '#0000ff' }),
      ]),
      {},
    ) as Scene[];
    const first = drawScene(compiled[0]!, 0);
    expect(first.frame.ctx.fillStyle).toBe('#ff0000');
    expect(first.frame.ctx.strokeStyle).toBe('#00ff00');
    expect(drawScene(compiled[1]!, 0).frame.ctx.fillStyle).toBe('#0000ff');
  });

  test('applies group camera through withCamera', () => {
    const compiled = compileLayer(
      group({ camera: { x: 100, y: 50, zoom: 2, rotation: 0 } }, [
        rect([0, 0, 10, 10], { fill: '#fff' }),
      ]),
      {},
    ) as Scene[];
    const { calls } = drawScene(compiled[0]!, 0);
    expect(scaleCalls(calls)).toContainEqual([2, 2]);
    expect(calls.some((call) => call.name === 'fillRect')).toBe(true);
  });
});

describe('video() layer compilation', () => {
  test('compiles descriptors before storing and derives duration from layer ends + tail', () => {
    const cues = timeline({ intro: 0, start: 2, outro: 4 });
    const layer = rect([0, 0, 10, 10], {
      fill: '#fff',
      at: 'start',
      until: 'outro',
      exit: { type: 'fade', duration: 0.5 },
    });
    const spec = video({ markers: cues, render: [layer] });
    expect(spec.duration).toBeCloseTo(5);
    const compiled = spec.render as Scene[];
    expect(compiled[0]!.in).toBe('start');
    expect(compiled[0]!.out).toEqual(['outro', 0.5]);
    expect(validateVideo(spec)).toEqual([]);
    expect(sceneTimeRefs(spec.render).map((ref) => ref.ref)).toEqual(['start', ['outro', 0.5]]);
    expect(video({ markers: cues, tail: 1, render: [layer] }).duration).toBeCloseTo(5.5);
  });

  test('keeps explicit durations and marker-derived durations unchanged', () => {
    const cues = timeline({ start: 1, outro: 3 });
    const explicit = video({
      duration: 4,
      markers: cues,
      render: [rect([0, 0, 10, 10], { fill: '#fff', at: 'start', until: 2 })],
    });
    expect(explicit.duration).toBe(4);
    expect(video({ markers: cues, render: () => {} }).duration).toBe(3);
  });
});

describe('renderFrame raw VideoSpec compilation', () => {
  test('renderFrame and validateVideo compile raw VideoSpec layers idempotently', () => {
    const raw: VideoSpec = {
      name: 'raw',
      width: FRAME_W,
      height: FRAME_H,
      fps: 60,
      duration: 4,
      markers: { start: 1 },
      render: [rect([10, 20, 30, 40], { fill: '#ff0000', at: 'start', until: 3 })] as SceneLayer,
    };
    const isBox = (call: { name: string; args: unknown[] }) =>
      call.name === 'fillRect' && JSON.stringify(call.args) === '[10,20,30,40]';
    const before = frameFor(0);
    renderFrame(raw, before.frame.ctx, 0.5);
    expect(before.calls.some(isBox)).toBe(false);
    const after = frameFor(0);
    renderFrame(raw, after.frame.ctx, 2);
    expect(after.calls.some(isBox)).toBe(true);
    expect(validateVideo(raw)).toEqual([]);
  });
});

function textLayers(): SceneLayer[] {
  return [
    text('Hello', {
      x: keys([
        [0, 10],
        [2, 50],
      ]),
      y: 40,
      size: 30,
      color: mix('#000000', '#ffffff', progress(0, 2, linear)),
      at: 0,
    }),
    circle(
      [50, 50],
      keys([
        [0, 5],
        [2, 15],
      ]),
      { fill: '#00ff00', at: 0 },
    ),
  ];
}

function shapeLayers(): SceneLayer[] {
  return [
    ellipse([70, 50], [10, 5], { fill: '#0000ff', at: 0 }),
    line([0, 0], [10, 10], { stroke: '#fff', at: 0 }),
    polyline(
      [
        [0, 0],
        [10, 10],
      ],
      { stroke: '#fff', at: 0 },
    ),
    polygon(
      [
        [
          [0, 0],
          [10, 0],
          [10, 10],
        ],
      ],
      { fill: '#fff', at: 0 },
    ),
    arrow([0, 0], [20, 0], { stroke: '#fff', at: 0 }),
    plate([0, 0, 50, 20], { at: 0 }),
    image({} as CanvasImageSource, [0, 0], { width: 10, height: 10 }, { at: 0 }),
  ];
}

describe('declarative primitive layers', () => {
  test('resolve animatable text position, color, circle radius, and shapes', () => {
    const mid = captureLayers([...textLayers(), ...shapeLayers()], 1);
    const textCall = mid.calls.find((call) => call.name === 'fillText');
    expect(textCall?.args[0]).toBe('Hello');
    expect(textCall?.args[1]).toBeCloseTo(30);
    expect(mid.writes.some((w) => w.name === 'fillStyle' && w.value === 'rgb(128, 128, 128)')).toBe(
      true,
    );
    const arc = mid.calls.find((call) => call.name === 'arc');
    expect(arc?.args[2]).toBeCloseTo(10);
    expect(mid.calls.some((call) => call.name === 'ellipse')).toBe(true);
    expect(mid.calls.some((call) => call.name === 'drawImage')).toBe(true);
  });
});

function routeLayers(): SceneLayer[] {
  return [
    route(
      [
        [0, 0],
        [1, 0],
        [2, 0],
      ],
      { color: '#ff0000', width: 4, progress: progress(0, 2, linear), at: 0 },
    ),
    marker([0, 0], 'Zero', {
      color: '#00ff00',
      radius: keys([
        [0, 5],
        [2, 15],
      ]),
      pulse: progress(0, 2, linear),
      at: 0,
    }),
    pin([0, 0], 'Pin', { at: 0 }),
    callout([0, 0], 'Here', { geo: true, offset: [100, -50], at: 0 }),
    station([0, 0], 'Station', { at: 0 }),
    track(
      [
        [0, 0],
        [1, 0],
      ],
      { color: '#fff', progress: progress(0, 2, linear), at: 0 },
    ),
  ];
}

const GEOLOGY_SAMPLE: GeoJSON = {
  type: 'FeatureCollection' as const,
  features: [
    {
      type: 'Feature' as const,
      properties: { unit: 'a' },
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-0.01, -0.01],
            [0.01, -0.01],
            [0.01, 0.01],
            [-0.01, 0.01],
            [-0.01, -0.01],
          ],
        ],
      },
    },
  ],
} as unknown as GeoJSON;

function transitLayers(): SceneLayer[] {
  return [
    journey(
      {
        legs: [
          {
            mode: 'walk',
            points: [
              [0, 0],
              [1, 0],
            ],
            duration: 2,
          },
        ],
      },
      { at: 0 },
    ),
    arrival(
      [
        [0, 0],
        [1, 0],
      ],
      { start: 0, duration: 2, label: 'Arr', at: 0 },
    ),
    geology(GEOLOGY_SAMPLE, { categories: { a: { color: '#ff0000' } }, at: 0 }),
  ];
}

describe('declarative map layers', () => {
  test('route, marker, pin, callout, station, and track draw with animatable values', () => {
    const cap = captureLayers(routeLayers(), 1);
    expect(cap.calls.some((call) => call.name === 'stroke')).toBe(true);
    expect(cap.texts).toContain('Zero');
    expect(cap.texts).toContain('Pin');
    expect(cap.texts).toContain('Here');
    expect(cap.texts).toContain('Station');
  });

  test('journey, arrival, and geology draw through their Frame methods', () => {
    const cap = captureLayers(transitLayers(), 1);
    expect(cap.calls.some((call) => call.name === 'stroke')).toBe(true);
    expect(cap.texts).toContain('Arr');
  });
});

const STUB_CALLS: [string, () => unknown][] = [
  ['titleCard', () => titleCard({ title: 'x' })],
  ['counter', () => counter({ from: 0, to: 1 })],
  ['kineticTitle', () => kineticTitle({ text: 'x' })],
  ['glow', () => glow(rect([0, 0, 1, 1], '#fff'))],
  ['vignette', () => vignette({ strength: 0.3 })],
  ['grain', () => grain({ amount: 0.05 })],
  ['backdrop', () => backdrop({})],
  ['blend', () => blend(rect([0, 0, 1, 1], '#fff'), 'overlay')],
  ['mask', () => mask(rect([0, 0, 1, 1], '#fff'), {})],
  ['gradient', () => gradient({})],
  ['bars', () => bars({ data: [] })],
  ['barRace', () => barRace({})],
  ['lineChart', () => lineChart({})],
  ['areaChart', () => areaChart({})],
  ['donut', () => donut({ data: [] })],
  ['colorScale', () => colorScale([[0, '#000']], [0, 1])],
  ['choroplethStyle', () => choroplethStyle({})],
  ['particles', () => particles({})],
  ['globe', () => globe({})],
  ['terminator', () => terminator({})],
  ['prism', () => prism({})],
  ['extrude', () => extrude({})],
  ['cameraTrack', () => cameraTrack([])],
  ['fit', () => fit([0, 0, 10, 10])],
  ['focus', () => focus([0, 0], 10)],
  ['follow', () => follow({})],
  ['envelope', () => envelope({})],
];

describe('stub layer modules', () => {
  test('export throwing placeholders with clear messages', () => {
    for (const [name, call] of STUB_CALLS) {
      expect(call).toThrow(`${name} is not implemented yet`);
    }
  });
});

const MAP_STARTER_DIGESTS: Record<string, [number, string]> = {
  '0': [30650, 'a69a3dbb83157455'],
  '0.5': [30645, '55efeac35109adcb'],
  '3': [15422, '08e71fdefbea7219'],
  '8': [14016, '3fa4eb796449edde'],
  '11.5': [13862, '3d080411aeb994fb'],
};

const SOUTH_KOREA_DIGESTS: Record<string, [number, string]> = {
  '0': [216, 'cb833d439fb68cc5'],
  '1': [216, '83dd58cf29afdb58'],
  '3': [220, '1a4a20534d5be9e9'],
  '6': [220, '6a70ebd1d96e7c1b'],
};

function assertDigests(spec: VideoSpec, expected: Record<string, [number, string]>): void {
  for (const [time, [count, digest]] of Object.entries(expected)) {
    const cap = captureFrame(spec, Number(time));
    expect([cap.calls.length, digestCalls(cap.calls)]).toEqual([count, digest]);
  }
  expect(validateVideo(spec)).toEqual([]);
}

describe('existing fixture scenes stay identical', () => {
  test('map-starter fixture captures match the baseline digests and validate clean', async () => {
    const spec = await resolveScene(mapStarter, { data: mapStarterFixtures });
    assertDigests(spec, MAP_STARTER_DIGESTS);
  });

  test('south-korea arrival fixture captures match the baseline digests and validate clean', async () => {
    const spec = await resolveScene(arrivalScene, { data: southKoreaFixtures.arrival });
    assertDigests(spec, SOUTH_KOREA_DIGESTS);
  });
});
