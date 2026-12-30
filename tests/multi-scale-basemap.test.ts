import { afterEach, describe, expect, test } from 'bun:test';

import { attachAttribution } from '@video/data';
import {
  type BasemapScale,
  cameraForSpan,
  Frame,
  type GeoJSONFeatureCollection,
  multiScaleBasemap,
  OSM_STYLES,
  registerCanvasPlatform,
  resetCanvasPlatform,
  type ThemeOverrides,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

afterEach(() => {
  resetCanvasPlatform();
});

const VIEWPORT = { width: 1920, height: 1080 };

const DATA: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'green' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { layer: 'road_major' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
    },
  ],
};

const EMPTY: GeoJSONFeatureCollection = { type: 'FeatureCollection', features: [] };
const CITY_SCALE: BasemapScale = { bbox: [0, 0, 1, 1], data: DATA, span: 0.1 };

function cityPlace(scale: Partial<BasemapScale> = {}) {
  return { key: 'city' as const, scales: [{ ...CITY_SCALE, ...scale }] };
}

interface Surface {
  canvas: CanvasImageSource;
  calls: { name: string; args: unknown[] }[];
  writes: { name: string; value: unknown }[];
}

function registerSurfaces(): Surface[] {
  const surfaces: Surface[] = [];
  registerCanvasPlatform({
    createCanvas: () => {
      const mock = createMockCtx();
      const canvas = {} as CanvasImageSource;
      surfaces.push({ canvas, calls: mock.calls, writes: mock.writes });
      return { canvas, ctx: mock.ctx };
    },
  });
  return surfaces;
}

function cameraAt(lon: number, lat: number, span: number) {
  return cameraForSpan([lon, lat], span, VIEWPORT);
}

function frameAt(camera: ReturnType<typeof cameraAt>, time = 0, theme?: ThemeOverrides) {
  const mock = createMockCtx();
  return {
    ...mock,
    frame: new Frame(mock.ctx, { ...VIEWPORT, time, camera, theme }),
  };
}

function twoPlaces() {
  return [
    {
      key: 'north' as const,
      scales: [
        { bbox: [0, 0, 1, 1] as const, data: DATA, span: 0.1 },
        { bbox: [0, 0, 1, 1] as const, data: DATA, span: 0.1 },
      ],
    },
    {
      key: 'south' as const,
      scales: [{ bbox: [10, 10, 11, 11] as const, data: DATA, span: 0.1 }],
    },
  ];
}

describe('multiScaleBasemap validation: places and scales', () => {
  test('rejects invalid places, keys, bboxes, spans, oversamples, and fades', () => {
    expect(() => multiScaleBasemap({ places: [] })).toThrow(/at least one place/);
    expect(() => multiScaleBasemap({ places: [{ key: 'city', scales: [] }] })).toThrow(
      /at least one scale/,
    );
    expect(() => multiScaleBasemap({ places: [{ key: '', scales: [CITY_SCALE] }] })).toThrow(
      /non-empty strings/,
    );
    expect(() => multiScaleBasemap({ places: [cityPlace(), cityPlace()] })).toThrow(
      /duplicate place key/,
    );
    expect(() => multiScaleBasemap({ places: [cityPlace({ bbox: [1, 0, 0, 1] })] })).toThrow(
      /bbox must be non-empty/,
    );
    expect(() => multiScaleBasemap({ places: [cityPlace({ span: 0 })] })).toThrow(/span/);
    expect(() => multiScaleBasemap({ places: [cityPlace({ oversample: -1 })] })).toThrow(
      /oversample/,
    );
    expect(() =>
      multiScaleBasemap({ places: [cityPlace({ fade: { from: 0.2, to: 0.1 } })] }),
    ).toThrow(/fade/);
    expect(() =>
      multiScaleBasemap({ places: [cityPlace({ fade: { from: -0.1, to: 0.1 } })] }),
    ).toThrow(/fade/);
  });
});

describe('multiScaleBasemap validation: shared options', () => {
  test('rejects invalid coverageFade, viewport, edgeFade, width, and targetZoom', () => {
    const places = [cityPlace()];
    expect(() => multiScaleBasemap({ places, coverageFade: 1 })).toThrow(/coverageFade/);
    expect(() => multiScaleBasemap({ places, coverageFade: -0.5 })).toThrow(/coverageFade/);
    expect(() => multiScaleBasemap({ places, viewport: { width: 0, height: 100 } })).toThrow(
      /viewport/,
    );
    expect(() => multiScaleBasemap({ places, basemap: { edgeFade: 0.9 } })).toThrow(/edgeFade/);
    expect(() => multiScaleBasemap({ places, basemap: { width: 0 } })).toThrow(/width/);
    expect(() => multiScaleBasemap({ places, basemap: { targetZoom: 0 } })).toThrow(/targetZoom/);
  });
});

describe('multiScaleBasemap span fades', () => {
  test('fades a scale by visible lon span and keeps scales without fade opaque', () => {
    const basemap = multiScaleBasemap({
      places: [
        {
          key: 'city',
          scales: [{ ...CITY_SCALE, fade: { from: 0.1, to: 0.2 } }, { ...CITY_SCALE }],
        },
      ],
      coverageFade: false,
    });
    const alphaAtSpan = (span: number) =>
      basemap.scaleAlpha(frameAt(cameraAt(0.5, 0.5, span)).frame);
    expect(alphaAtSpan(0.08)).toBe(1);
    expect(alphaAtSpan(0.15)).toBeCloseTo(0.5, 8);
    expect(alphaAtSpan(0.25)).toBe(0);
    const mid = frameAt(cameraAt(0.5, 0.5, 0.15)).frame;
    expect(basemap.scaleAlpha(mid)).toBeCloseTo(0.5, 8);
    expect(basemap.scaleAlpha(mid, 1)).toBe(1);
  });
});

describe('multiScaleBasemap span fade draw', () => {
  test('draws the baked raster at the span-faded alpha and skips at zero', () => {
    const surfaces = registerSurfaces();
    const basemap = multiScaleBasemap({
      places: [cityPlace({ fade: { from: 0.1, to: 0.2 } })],
      coverageFade: false,
    });
    const mid = frameAt(cameraAt(0.5, 0.5, 0.15));
    expect(basemap.draw(mid.frame)).toBe(true);
    const alphaWrite = mid.writes.find((write) => write.name === 'globalAlpha');
    expect(alphaWrite?.value).toBeCloseTo(0.5, 8);
    expect(mid.calls.some((call) => call.name === 'drawImage')).toBe(true);
    const off = frameAt(cameraAt(0.5, 0.5, 0.25));
    expect(basemap.draw(off.frame)).toBe(false);
    expect(off.calls.some((call) => call.name === 'drawImage')).toBe(false);
    expect(off.frame.credits).toEqual([]);
    expect(surfaces).toHaveLength(1);
  });
});

describe('multiScaleBasemap coverage fade', () => {
  test('fades by viewport coverage by default and disables with coverageFade false', () => {
    const faded = multiScaleBasemap({ places: [cityPlace()] });
    expect(faded.scaleAlpha(frameAt(cameraAt(0.5, 0.5, 50)).frame)).toBe(0);
    expect(faded.scaleAlpha(frameAt(cameraAt(0.5, 0.5, 0.5)).frame)).toBe(1);
    const unfaded = multiScaleBasemap({ places: [cityPlace()], coverageFade: false });
    expect(unfaded.scaleAlpha(frameAt(cameraAt(0.5, 0.5, 50)).frame)).toBe(1);
  });
});

describe('multiScaleBasemap default place', () => {
  test('defaults to the place nearest the camera center', () => {
    const basemap = multiScaleBasemap({ places: twoPlaces() });
    expect(basemap.placeAt(frameAt(cameraAt(0.5, 0.5, 0.5)).frame)).toBe('north');
    expect(basemap.placeAt(frameAt(cameraAt(10.5, 10.5, 0.5)).frame)).toBe('south');
  });
});

describe('multiScaleBasemap select', () => {
  test('switches the active place and draws only its scales bottom to top', () => {
    const surfaces = registerSurfaces();
    const basemap = multiScaleBasemap({
      places: twoPlaces(),
      select: (frame) => (frame.time < 1 ? 'north' : 'south'),
    });
    const early = frameAt(cameraAt(0.5, 0.5, 0.5), 0.5);
    expect(basemap.placeAt(early.frame)).toBe('north');
    expect(basemap.draw(early.frame)).toBe(true);
    const earlyImages = early.calls.filter((call) => call.name === 'drawImage');
    expect(earlyImages).toHaveLength(2);
    expect(earlyImages[0]!.args[0]).toBe(surfaces[0]!.canvas);
    expect(earlyImages[1]!.args[0]).toBe(surfaces[1]!.canvas);
    const late = frameAt(cameraAt(10.5, 10.5, 0.5), 1.5);
    expect(basemap.placeAt(late.frame)).toBe('south');
    expect(basemap.draw(late.frame)).toBe(true);
    const lateImages = late.calls.filter((call) => call.name === 'drawImage');
    expect(lateImages).toHaveLength(1);
    expect(lateImages[0]!.args[0]).toBe(surfaces[2]!.canvas);
  });
});

describe('multiScaleBasemap lazy baking', () => {
  test('bakes scales lazily once and reuses them across frames', () => {
    const surfaces = registerSurfaces();
    const basemap = multiScaleBasemap({ places: twoPlaces() });
    expect(surfaces).toHaveLength(0);
    const north = cameraAt(0.5, 0.5, 0.5);
    basemap(frameAt(north, 0).frame);
    expect(surfaces).toHaveLength(2);
    basemap(frameAt(north, 1).frame);
    expect(surfaces).toHaveLength(2);
    basemap(frameAt(cameraAt(10.5, 10.5, 0.5), 2).frame);
    expect(surfaces).toHaveLength(3);
  });
});

describe('multiScaleBasemap selection errors', () => {
  test('throws on unknown select keys and out-of-range scale indices', () => {
    const basemap = multiScaleBasemap({
      places: twoPlaces(),
      select: () => 'east' as never,
    });
    const frame = frameAt(cameraAt(0.5, 0.5, 0.5)).frame;
    expect(() => basemap.placeAt(frame)).toThrow(/unknown place/);
    const valid = multiScaleBasemap({ places: twoPlaces() });
    expect(() => valid.scaleAlpha(frame, 9)).toThrow(/out of range/);
  });
});

describe('multiScaleBasemap default underlay', () => {
  test('bakes theme.land under the raster by default', () => {
    const surfaces = registerSurfaces();
    const basemap = multiScaleBasemap({ places: [cityPlace({ data: EMPTY })] });
    basemap(frameAt(cameraAt(0.5, 0.5, 0.5), 0, { land: '#00ff00' }).frame);
    expect(surfaces[0]!.writes).toContainEqual({ name: 'fillStyle', value: '#00ff00' });
    expect(surfaces[0]!.calls.some((call) => call.name === 'fillRect')).toBe(true);
  });
});

describe('multiScaleBasemap shared background', () => {
  test('uses the shared background unless a scale underlay overrides it', () => {
    const sharedSurfaces = registerSurfaces();
    const shared = multiScaleBasemap({
      places: [cityPlace({ data: EMPTY })],
      basemap: { background: '#112233' },
    });
    shared(frameAt(cameraAt(0.5, 0.5, 0.5)).frame);
    expect(sharedSurfaces[0]!.writes).toContainEqual({ name: 'fillStyle', value: '#112233' });
    resetCanvasPlatform();
    const overrideSurfaces = registerSurfaces();
    const override = multiScaleBasemap({
      places: [cityPlace({ data: EMPTY, underlay: '#ff0000' })],
      basemap: { background: '#112233' },
    });
    override(frameAt(cameraAt(0.5, 0.5, 0.5)).frame);
    expect(overrideSurfaces[0]!.writes).toContainEqual({ name: 'fillStyle', value: '#ff0000' });
  });
});

describe('multiScaleBasemap underlay resolver', () => {
  test('resolves an underlay function against the drawn frame', () => {
    const surfaces = registerSurfaces();
    const basemap = multiScaleBasemap({
      places: [cityPlace({ data: EMPTY, underlay: (frame) => frame.theme.water })],
    });
    basemap(frameAt(cameraAt(0.5, 0.5, 0.5), 0, { water: '#abcdef' }).frame);
    expect(surfaces[0]!.writes).toContainEqual({ name: 'fillStyle', value: '#abcdef' });
  });
});

describe('multiScaleBasemap underlay false', () => {
  test('skips the fill even with a shared background', () => {
    const surfaces = registerSurfaces();
    const basemap = multiScaleBasemap({
      places: [cityPlace({ data: EMPTY, underlay: false })],
      basemap: { background: '#112233' },
    });
    basemap(frameAt(cameraAt(0.5, 0.5, 0.5)).frame);
    expect(surfaces[0]!.calls.some((call) => call.name === 'fillRect')).toBe(false);
  });
});

describe('multiScaleBasemap shared options', () => {
  test('applies shared basemap options and per-scale layers', () => {
    const surfaces = registerSurfaces();
    const basemap = multiScaleBasemap({
      places: [cityPlace({ layers: ['green'] })],
      basemap: { variant: 'light' },
    });
    basemap(frameAt(cameraAt(0.5, 0.5, 0.5)).frame);
    expect(surfaces[0]!.writes).toContainEqual({
      name: 'fillStyle',
      value: OSM_STYLES.light.green.fill,
    });
    expect(surfaces[0]!.writes.some((write) => write.name === 'strokeStyle')).toBe(false);
  });
});

describe('multiScaleBasemap credits', () => {
  test('credits drawn scale data and shared attribution and exposes sources', () => {
    registerSurfaces();
    const region = attachAttribution({ ...DATA }, [{ text: '© Region OSM' }]);
    const detail = attachAttribution({ ...DATA }, [{ text: '© Detail OSM' }]);
    const basemap = multiScaleBasemap({
      places: [
        {
          key: 'city',
          scales: [
            { ...CITY_SCALE, data: region },
            { ...CITY_SCALE, data: detail },
          ],
        },
      ],
      basemap: { attribution: { text: '© Extra' } },
    });
    expect(basemap.sources).toContain(region);
    expect(basemap.sources).toContain(detail);
    const { frame } = frameAt(cameraAt(0.5, 0.5, 0.5));
    basemap(frame);
    const texts = frame.credits.map((entry) => entry.text);
    expect(texts).toContain('© Region OSM');
    expect(texts).toContain('© Detail OSM');
    expect(texts).toContain('© Extra');
    expect(texts).toHaveLength(3);
  });
});
