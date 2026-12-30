import { describe, expect, test } from 'bun:test';

import {
  basemapLayer,
  cameraForSpan,
  Frame,
  fromCenter,
  type GeoJSONFeatureCollection,
  geologyVideo,
  journeyCamera,
  journeyCameraAt,
  journeyLayer,
  type JourneyLeg,
  keyframesPoint,
  type MarkerSource,
  mixColor,
  mixPoint,
  peakLabels,
  placeLabels,
  printMapKit,
  routeStops,
  timeline,
  transitLine,
  visibleLonSpan,
  worldLayer,
} from '../packages/renderer/src/index.ts';
import { createMockCtx } from './helpers/mock-ctx.ts';

function makeFrame(time = 0, markers: MarkerSource = {}) {
  const { ctx, calls, writes } = createMockCtx();
  return {
    frame: new Frame(ctx, { width: 1920, height: 1080, time, markers }),
    calls,
    writes,
  };
}

function callNames(calls: { name: string }[]): string[] {
  return calls.map((call) => call.name);
}

function fillTexts(calls: { name: string; args: unknown[] }[]): string[] {
  return calls.filter((call) => call.name === 'fillText').map((call) => String(call.args[0]));
}

const ROUTE: [number, number][] = [
  [0, 0],
  [1, 0],
  [2, 0],
  [3, 0],
];

describe('vector and timing helpers', () => {
  test('fromCenter offsets from a 1920×1080 viewport', () => {
    expect(fromCenter(-100, 50)).toEqual([860, 590]);
    expect(fromCenter(0, 0, { width: 100, height: 50 })).toEqual([50, 25]);
  });

  test('mixPoint, mixColor, and keyframesPoint interpolate', () => {
    expect(mixPoint([0, 0], [10, 20], 0.5)).toEqual([5, 10]);
    expect(mixColor('#000000', '#ffffff', 0.5)).toBe('rgb(128, 128, 128)');
    const moves = [
      { at: 1, to: [10, 0] as [number, number], duration: 1 },
      { at: 3, to: [10, 10] as [number, number] },
    ];
    expect(keyframesPoint(0.5, [0, 0], moves)).toEqual([0, 0]);
    expect(keyframesPoint(1.5, [0, 0], moves)).toEqual([5, 0]);
    expect(keyframesPoint(4, [0, 0], moves)).toEqual([10, 10]);
  });
});

describe('camera span helpers', () => {
  test('cameraForSpan frames a longitude span at 16:9', () => {
    const camera = cameraForSpan([127, 37.5], 2, { width: 1920, height: 1080 });
    expect(visibleLonSpan(camera, { width: 1920, height: 1080 })).toBeCloseTo(2, 6);
  });

  test('cameraForSpan tuple fits a geographic span', () => {
    const viewport = { width: 1920, height: 1080 };
    const camera = cameraForSpan([10, 20], [4, 2], viewport);
    expect(visibleLonSpan(camera, viewport)).toBeCloseTo(4, 4);
  });
});

describe('routeStops', () => {
  test('snaps stops to the nearest point on the path with fractions', () => {
    const stops = routeStops(ROUTE, {
      start: { at: [-0.1, 0.1] as [number, number] },
      mid: { at: [1.1, -0.1] as [number, number] },
      end: { at: [3.2, 0.1] as [number, number] },
    });
    expect(stops.start.location).toEqual([0, 0]);
    expect(stops.mid.location[0]).toBeCloseTo(1.1, 5);
    expect(stops.mid.location[1]).toBeCloseTo(0, 5);
    expect(stops.end.location).toEqual([3, 0]);
    expect(stops.mid.fraction).toBeCloseTo(1.1 / 3, 5);
    expect(stops.end.fraction).toBeCloseTo(1, 5);
  });
});

describe('transitLine layer', () => {
  test('draws the line, a station badge, code, and label', () => {
    const { frame, calls } = makeFrame();
    transitLine({
      points: ROUTE,
      color: '#dc241f',
      stations: [{ at: [1, 0], label: 'City Hall', code: 'NS25' }],
    })(frame);
    expect(callNames(calls)).toContain('stroke');
    const texts = fillTexts(calls);
    expect(texts).toContain('City Hall');
    expect(texts).toContain('NS25');
  });
});

const ROAD_DATA: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'road_major' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-100, -40],
          [100, 40],
        ],
      },
    },
  ],
};

describe('basemapLayer', () => {
  test('draws the OSM basemap at the given opacity without clearing', () => {
    const { frame, calls, writes } = makeFrame();
    basemapLayer(ROAD_DATA, { variant: 'light', alpha: 0.5 })(frame);
    expect(callNames(calls)).not.toContain('fillRect');
    expect(writes.some((write) => write.name === 'globalAlpha' && write.value === 0.5)).toBe(true);
  });
});

describe('worldLayer', () => {
  test('draws grid, countries, and borders in order without clearing', () => {
    const calls: string[] = [];
    const countries = { type: 'FeatureCollection' as const, features: [] };
    const borders = { type: 'FeatureCollection' as const, features: [] };
    const frame = {
      theme: { water: '#water', land: '#land', border: '#border' },
      clear: (color?: string) => calls.push(`clear:${color}`),
      grid: () => calls.push('grid'),
      geo: (data: unknown, style: unknown) =>
        calls.push(`geo:${data === countries ? 'countries' : 'borders'}:${JSON.stringify(style)}`),
    } as unknown as Parameters<ReturnType<typeof worldLayer>>[0];
    worldLayer(
      { countries, borders },
      {
        grid: { step: 5, alpha: 0.2, labels: false },
        countries: (f) => ({ fill: f.theme.land }),
        borders: false,
      },
    )(frame);
    expect(calls).toEqual(['grid', 'geo:countries:{"fill":"#land"}']);
  });
});

describe('journey camera', () => {
  const cues = timeline({ depart: 0, arrive: 2, next: 4 });
  const legs: JourneyLeg[] = [
    { mode: 'flight', points: ROUTE, start: 'depart', duration: 2 },
    {
      mode: 'flight',
      points: ROUTE.map(([lon, lat]) => [lon, lat + 5] as [number, number]),
      start: 'next',
      duration: 2,
    },
  ];
  const viewport = { width: 1920, height: 1080 };

  test('journeyCameraAt follows the active leg and blends across pauses', () => {
    const options = { span: [20, 12] as const, lookAhead: 0.1, markers: cues, viewport };
    const start = journeyCameraAt(legs, 0, options);
    const end = journeyCameraAt(legs, 2, options);
    const blended = journeyCameraAt(legs, 3, options);
    const next = journeyCameraAt(legs, 4, options);
    expect(start.x).toBeLessThan(end.x);
    expect(next.y).toBeLessThan(end.y);
    expect(blended.y).toBeLessThan(end.y);
    expect(blended.y).toBeGreaterThan(next.y);
  });

  test('journeyCamera exposes .at() for direct evaluation', () => {
    const camera = journeyCamera(legs, { span: [20, 12], lookAhead: 0.1, markers: cues });
    expect(camera.at(1, viewport)).toEqual(
      journeyCameraAt(legs, 1, { span: [20, 12], lookAhead: 0.1, markers: cues, viewport }),
    );
  });
});

describe('journey layers', () => {
  const cues = timeline({ depart: 0, arrive: 2, next: 4 });
  const legs: JourneyLeg[] = [
    { mode: 'flight', points: ROUTE, start: 'depart', duration: 2 },
    { mode: 'flight', points: ROUTE, start: 'next', duration: 2 },
  ];

  test('journeyLayer draws a journey leg and honours end times', () => {
    const { frame, calls } = makeFrame(1);
    journeyLayer({
      mode: 'rail',
      points: ROUTE,
      start: 0,
      end: 2,
      path: { color: '#ff0000', underlay: 0.2 },
    })(frame);
    const strokes = calls.filter((call) => call.name === 'stroke');
    expect(strokes.length).toBeGreaterThanOrEqual(2);
  });

  test('journeyLayer exposes state() without drawing', () => {
    const layer = journeyLayer(legs[0]!);
    const { frame, calls } = makeFrame(1, cues);
    expect(layer.state(frame).legs[0]!.progress).toBeCloseTo(0.5);
    expect(calls).toHaveLength(0);
    expect(layer(frame).state).toEqual(layer.state(frame));
  });
});

describe('geology label helpers and video', () => {
  test('places and peaks build GroundLabel rows', () => {
    const towns = placeLabels([
      [126.978, 37.566, '서울', 'Seoul'],
      [127.0, 37.0, 'Tiny', 'Tiny', { major: false }],
    ]);
    expect(towns[0]).toMatchObject({ at: [126.978, 37.566], name: '서울', detail: 'Seoul' });
    expect(towns[1]!.major).toBe(false);
    const peaks = peakLabels([
      [126.988, 37.658, '북한산', 'Bukhansan', 836, { group: 'bukhansan', primary: true }],
    ]);
    expect(peaks[0]).toMatchObject({
      detail: 'Bukhansan · 836 m',
      kind: 'peak',
      group: 'bukhansan',
      primary: true,
    });
  });

  test('geologyVideo wires the story camera and layers', () => {
    const layer = () => undefined;
    const video = geologyVideo(
      {
        targets: [],
        duration: 4,
        viewport: { width: 1920, height: 1080 },
        camera3d: [],
        layers: [],
        activeAt: () => undefined,
        drawMap: layer,
        drawLabels: layer,
        drawLegend: layer,
      },
      { name: 'geology', duration: 4 },
    );
    expect(video.name).toBe('geology');
    expect(video.camera3d).toEqual([]);
    expect(Array.isArray(video.render)).toBe(true);
  });
});

describe('printMapKit', () => {
  test('bundles theme, pin/station styles, and basemap options', () => {
    const kit = printMapKit({ pinMetres: 120 });
    expect(kit.pinStyle.metres).toBe(120);
    expect(kit.flightPinStyle.size).toBe(88);
    expect(kit.stationStyle.radius).toBe(14);
    expect(kit.theme.background).toBe('#f4f2ec');
    expect(kit.basemapOptions).toEqual({
      variant: 'light',
      styles: { building: { fill: '#dfdbd1' }, road_path: { stroke: '#cec8bb' } },
    });
  });
});
