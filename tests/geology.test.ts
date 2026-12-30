import { describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import {
  attachAttribution,
  attributionOf,
  type GeologyData,
  isGraniteFeature,
  KIGAM_ATTRIBUTION,
  kigamStoryData,
  withAttribution,
} from '@video/data';
import {
  type BBox,
  type Camera3D,
  type Camera3DKey,
  clipGeology,
  createCamera3D,
  drawGeology,
  easeOutCubic,
  Frame,
  type GeoJSON,
  type GeoJSONFeature,
  type GeoJSONFeatureCollection,
  geologyBounds,
  type GeologyCategory,
  geologyRegion,
  type GeologyStory,
  geologyStory,
  type GeologyStoryOptions,
  geologyVideo,
  type GroundPlaceRow,
  type GroundPlaceSpec,
  peakLabels,
  type PeakLabelSpec,
  placeLabels,
  timeline,
  validateVideo,
  type VideoSpec,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const categories: Record<string, GeologyCategory> = {
  granite: { label: 'Granite', color: '#ff0000', extrude: 0 },
  schist: { label: 'Schist', color: '#0000ff', extrude: 0 },
};

function boxFeature(
  id: string,
  unit: string,
  [west, south, east, north]: [number, number, number, number],
  extra: Record<string, unknown> = {},
): GeoJSONFeature {
  return {
    type: 'Feature',
    id,
    properties: { unit, ...extra },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [west, south],
          [east, south],
          [east, north],
          [west, north],
          [west, south],
        ],
      ],
    },
  };
}

function twoUnits(): GeoJSON {
  return {
    type: 'FeatureCollection',
    features: [
      boxFeature('a', 'granite', [126.96, 37.54, 126.98, 37.56]),
      boxFeature('b', 'schist', [126.98, 37.54, 127.0, 37.56]),
    ],
  };
}

const camera = createCamera3D({
  lon: 126.98,
  lat: 37.55,
  zoom: 500,
  pitch: 0,
  heading: 0,
  fov: 45,
});

function makeSkiaFrame(width = 400, height = 300) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  return { ctx, frame: new Frame(ctx, { width, height, time: 0, camera3d: camera }) };
}

function sample(ctx: CanvasRenderingContext2D, at: { x: number; y: number }): number[] {
  return Array.from(ctx.getImageData(Math.round(at.x), Math.round(at.y), 1, 1).data);
}

function segmentDistance(
  point: { x: number; y: number },
  a: [number, number],
  b: [number, number],
): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0
      ? 0
      : Math.max(0, Math.min(1, ((point.x - a[0]) * dx + (point.y - a[1]) * dy) / lengthSq));
  return Math.hypot(point.x - (a[0] + t * dx), point.y - (a[1] + t * dy));
}

function strokeEdges(calls: { name: string; args: unknown[] }[]): [number, number][][] {
  const paths: [number, number][][] = [];
  for (const call of calls) {
    if (call.name === 'stroke') {
      break;
    }
    if (call.name === 'moveTo') {
      paths.push([[call.args[0] as number, call.args[1] as number]]);
    } else if (call.name === 'lineTo') {
      paths[paths.length - 1]?.push([call.args[0] as number, call.args[1] as number]);
    }
  }
  return paths.flatMap((path) => path.slice(1).map((point, index) => [path[index]!, point]));
}

describe('drawGeology fill by category', () => {
  test('colors each feature by its unit category', () => {
    const { ctx, frame } = makeSkiaFrame();
    frame.geology(twoUnits(), { categories, camera });
    const granite = sample(frame.ctx, frame.screen3d([126.97, 37.55], 0, camera));
    const schist = sample(frame.ctx, frame.screen3d([126.99, 37.55], 0, camera));
    expect(granite.slice(0, 3)).toEqual([255, 0, 0]);
    expect(schist.slice(0, 3)).toEqual([0, 0, 255]);
    expect(ctx).toBeDefined();
  });
});

describe('drawGeology highlight', () => {
  test('highlights one category and dims the rest', () => {
    const { frame } = makeSkiaFrame();
    frame.geology(twoUnits(), { categories, camera, highlight: 'granite' });
    const granite = sample(frame.ctx, frame.screen3d([126.97, 37.55], 0, camera));
    const schist = sample(frame.ctx, frame.screen3d([126.99, 37.55], 0, camera));
    expect(granite.slice(0, 3)).toEqual([255, 0, 0]);
    expect(schist[0]).toBeGreaterThan(180);
    expect(schist[1]).toBeGreaterThan(180);
    expect(schist[2]).toBe(255);
  });
});

describe('drawGeology highlight outline', () => {
  test('draws the highlight outline on top of adjacent faces', () => {
    const { frame } = makeSkiaFrame();
    frame.geology(twoUnits(), {
      categories,
      camera,
      highlight: { category: 'granite', stroke: '#00ff00', lineWidth: 12, dim: 1 },
    });
    const border = frame.screen3d([126.98, 37.55], 0, camera);
    const pixel = sample(frame.ctx, border);
    expect(pixel.slice(0, 3)).toEqual([0, 255, 0]);
  });
});

describe('drawGeology highlight matching', () => {
  test('highlights a feature matched by properties, id, or predicate', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [
        boxFeature('a', 'granite', [126.96, 37.54, 126.98, 37.56], { name: 'Bukhansan' }),
        boxFeature('b', 'granite', [126.98, 37.54, 127.0, 37.56], { name: 'Gwanaksan' }),
      ],
    };
    const byProperty = makeSkiaFrame();
    byProperty.frame.geology(data, {
      categories,
      camera,
      highlight: { match: { name: 'Gwanaksan' }, color: '#00ff00' },
    });
    const a = sample(byProperty.frame.ctx, byProperty.frame.screen3d([126.97, 37.55], 0, camera));
    const b = sample(byProperty.frame.ctx, byProperty.frame.screen3d([126.99, 37.55], 0, camera));
    expect(b.slice(0, 3)).toEqual([0, 255, 0]);
    expect(a[0]).toBeGreaterThan(180);

    const byWhere = makeSkiaFrame();
    byWhere.frame.geology(data, {
      categories,
      camera,
      highlight: { where: (feature) => feature.id === 'a' },
    });
    const aWhere = sample(byWhere.frame.ctx, byWhere.frame.screen3d([126.97, 37.55], 0, camera));
    expect(aWhere.slice(0, 3)).toEqual([255, 0, 0]);
  });
});

describe('drawGeology fallback and custom keys', () => {
  test('falls back to the fallback color for unknown units and supports custom keys', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [boxFeature('a', 'unknown', [126.96, 37.54, 126.98, 37.56], { rock: 'granite' })],
    };
    const { frame } = makeSkiaFrame();
    frame.geology(data, {
      categories,
      camera,
      category: 'rock',
      fallbackColor: '#00ff00',
    });
    const pixel = sample(frame.ctx, frame.screen3d([126.97, 37.55], 0, camera));
    expect(pixel.slice(0, 3)).toEqual([255, 0, 0]);

    const fallback = makeSkiaFrame();
    fallback.frame.geology(data, {
      categories,
      camera,
      category: 'missing',
      fallbackColor: '#00ff00',
    });
    const fallbackPixel = sample(
      fallback.frame.ctx,
      fallback.frame.screen3d([126.97, 37.55], 0, camera),
    );
    expect(fallbackPixel.slice(0, 3)).toEqual([0, 255, 0]);
  });
});

describe('drawGeology extrusion walls', () => {
  test('extrudes polygons into shaded side walls', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [boxFeature('a', 'granite', [126.96, 37.54, 126.98, 37.56])],
    };
    const { ctx, calls, writes } = createMockCtx();
    const frame = new Frame(ctx, { width: 400, height: 300, time: 0, camera3d: camera });
    frame.geology(data, { categories, camera });
    const flatFills = calls.filter((call) => call.name === 'fill').length;
    calls.length = 0;
    writes.length = 0;
    frame.geology(data, {
      categories: { granite: { color: '#ff0000', extrude: 1500 } },
      camera: { ...camera, pitch: 55 },
    });
    const extrudedFills = calls.filter((call) => call.name === 'fill').length;
    expect(flatFills).toBe(1);
    expect(extrudedFills).toBe(5);
    const fillStyles = writes.filter((w) => w.name === 'fillStyle').map((w) => w.value);
    expect(fillStyles).toContain('#ff0000');
    expect(fillStyles.some((value) => typeof value === 'string' && value.startsWith('rgb('))).toBe(
      true,
    );
  });
});

describe('drawGeology extrusion heights', () => {
  test('supports per-feature height from a property or resolver and extrusionScale', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [boxFeature('a', 'granite', [126.96, 37.54, 126.98, 37.56], { elev: 800 })],
    };
    const withProperty = createMockCtx();
    const frame = new Frame(withProperty.ctx, {
      width: 400,
      height: 300,
      time: 0,
      camera3d: { ...camera, pitch: 50 },
    });
    frame.geology(data, { categories, camera: { ...camera, pitch: 50 }, height: 'elev' });
    expect(withProperty.calls.filter((call) => call.name === 'fill').length).toBe(5);

    const scaled = createMockCtx();
    const scaledFrame = new Frame(scaled.ctx, {
      width: 400,
      height: 300,
      time: 0,
      camera3d: { ...camera, pitch: 50 },
    });
    scaledFrame.geology(data, {
      categories,
      camera: { ...camera, pitch: 50 },
      height: () => 400,
      extrusionScale: 0,
    });
    expect(scaled.calls.filter((call) => call.name === 'fill').length).toBe(1);
  });
});

describe('drawGeology painter order', () => {
  test('draws nearer polygons last in painter order', () => {
    const overhang: GeoJSON = {
      type: 'FeatureCollection',
      features: [
        boxFeature('north', 'granite', [126.965, 37.54, 126.995, 37.57]),
        boxFeature('south', 'schist', [126.965, 37.53, 126.995, 37.56]),
      ],
    };
    const { frame } = makeSkiaFrame(400, 300);
    const tilt = createCamera3D({ lon: 126.98, lat: 37.55, zoom: 400, pitch: 55, heading: 0 });
    frame.geology(overhang, { categories, camera: tilt });
    const overlap = frame.screen3d([126.98, 37.55], 0, tilt);
    const pixel = sample(frame.ctx, overlap);
    expect(pixel.slice(0, 3)).toEqual([0, 0, 255]);
  });
});

describe('drawGeologyLegend', () => {
  test('draws swatches and labels without a plate', () => {
    const { ctx, calls } = createMockCtx();
    const frame = new Frame(ctx, { width: 600, height: 400, time: 0 });
    drawGeology(frame, twoUnits(), { categories, camera });
    frame.geologyLegend(categories, { plate: false, title: 'Bedrock', highlight: 'granite' });
    const texts = calls
      .filter((call) => call.name === 'fillText' || call.name === 'strokeText')
      .map((call) => call.args[0]);
    expect(texts).toContain('Bedrock');
    expect(texts).toContain('Granite');
    expect(texts).toContain('Schist');
  });

  test('left-aligns the legend title and row labels', () => {
    const { ctx, writes } = createMockCtx();
    const frame = new Frame(ctx, { width: 600, height: 400, time: 0 });
    frame.geologyLegend(categories, { plate: false, title: 'Bedrock' });
    const alignments = writes.filter((write) => write.name === 'textAlign').map((w) => w.value);
    expect(alignments.length).toBeGreaterThanOrEqual(3);
    expect(alignments.every((value) => value === 'left')).toBe(true);
  });

  test('pads the legend horizontally from the plate edge', () => {
    const { ctx, calls } = createMockCtx();
    const frame = new Frame(ctx, { width: 600, height: 400, time: 0 });
    frame.geologyLegend(categories, { plate: false, at: [100, 100], title: 'Bedrock' });
    const label = calls.find(
      (call) =>
        (call.name === 'fillText' || call.name === 'strokeText') && call.args[0] === 'Granite',
    );
    expect(label).toBeDefined();
    expect(
      Math.min(...label!.args.slice(1).filter((arg): arg is number => typeof arg === 'number')),
    ).toBeGreaterThanOrEqual(156);
  });
});

describe('drawGeology same-unit seams', () => {
  test('suppresses outlines on shared edges between same-unit polygons', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [
        boxFeature('a', 'granite', [126.96, 37.54, 126.98, 37.56]),
        boxFeature('b', 'granite', [126.98, 37.54, 127.0, 37.56]),
      ],
    };
    const { frame } = makeSkiaFrame();
    frame.geology(data, {
      categories,
      camera,
      highlight: { category: 'granite', stroke: '#00ff00', lineWidth: 12, dim: 1 },
    });
    const seam = sample(frame.ctx, frame.screen3d([126.98, 37.55], 0, camera));
    expect(seam.slice(0, 3)).toEqual([255, 0, 0]);
    const outer = sample(frame.ctx, frame.screen3d([126.98, 37.54], 0, camera));
    expect(outer.slice(0, 3)).toEqual([0, 255, 0]);
  });

  test('suppresses near-matching shared edges like KIGAM sheet boundaries', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [
        boxFeature('a', 'granite', [126.96, 37.54, 126.98, 37.56]),
        boxFeature('b', 'granite', [126.98, 37.54004, 127.0, 37.56]),
      ],
    };
    const { frame } = makeSkiaFrame();
    frame.geology(data, {
      categories,
      camera,
      highlight: { category: 'granite', stroke: '#00ff00', lineWidth: 12, dim: 1 },
    });
    const seam = sample(frame.ctx, frame.screen3d([126.98, 37.55], 0, camera));
    expect(seam.slice(0, 3)).toEqual([255, 0, 0]);
  });
});

describe('drawGeology highlight glow', () => {
  test('follows only the outer boundary, not shared seam edges', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [
        boxFeature('a', 'granite', [126.96, 37.54, 126.98, 37.56]),
        boxFeature('b', 'granite', [126.98, 37.54, 127.0, 37.56]),
      ],
    };
    const { ctx, calls } = createMockCtx();
    const frame = new Frame(ctx, { width: 400, height: 300, time: 0 });
    frame.geology(data, {
      categories,
      camera,
      highlight: { category: 'granite', glow: '#ffffff', dim: 1 },
    });
    const edges = strokeEdges(calls);
    expect(edges.length).toBeGreaterThan(0);
    const seam = frame.screen3d([126.98, 37.55], 0, camera);
    const nearest = Math.min(...edges.map((edge) => segmentDistance(seam, edge[0]!, edge[1]!)));
    expect(nearest).toBeGreaterThan(2);
  });
});

function holeFeature(): GeoJSONFeature {
  const outer: [number, number][] = [
    [126.96, 37.54],
    [127.0, 37.54],
    [127.0, 37.58],
    [126.96, 37.58],
    [126.96, 37.54],
  ];
  const hole: [number, number][] = [
    [126.975, 37.55],
    [126.985, 37.55],
    [126.985, 37.57],
    [126.975, 37.57],
    [126.975, 37.55],
  ];
  return {
    type: 'Feature',
    id: 'ring',
    properties: { unit: 'granite' },
    geometry: { type: 'Polygon', coordinates: [outer, hole] },
  };
}

describe('drawGeology holes', () => {
  test('keeps real holes transparent on highlighted fills', () => {
    const data: GeoJSON = { type: 'FeatureCollection', features: [holeFeature()] };
    const camera = createCamera3D({ lon: 126.98, lat: 37.56, zoom: 500, pitch: 0, heading: 0 });
    const { frame } = makeSkiaFrame();
    frame.geology(data, {
      categories,
      camera,
      highlight: { category: 'granite', stroke: '#00ff00', lineWidth: 4, dim: 1 },
    });
    const inside = sample(frame.ctx, frame.screen3d([126.98, 37.56], 0, camera));
    expect(inside.slice(0, 3)).toEqual([255, 255, 255]);
    const ring = sample(frame.ctx, frame.screen3d([126.967, 37.545], 0, camera));
    expect(ring.slice(0, 3)).toEqual([255, 0, 0]);
  });
});

describe('geologyBounds and geologyRegion', () => {
  test('measures bounds and center from features matching a selector', () => {
    const data = twoUnits();
    expect(geologyBounds(data, { select: 'granite' })).toEqual({
      west: 126.96,
      south: 37.54,
      east: 126.98,
      north: 37.56,
    });
    const region = geologyRegion(data, { select: { match: { unit: 'schist' } } });
    expect(region?.center[0]).toBeCloseTo(126.99, 6);
    expect(region?.center[1]).toBeCloseTo(37.55, 6);
    const byPredicate = geologyRegion(data, {
      select: (feature) => feature.properties?.unit === 'granite',
    });
    expect(byPredicate?.bounds.east).toBeCloseTo(126.98, 6);
    expect(geologyRegion(data, { select: 'missing' })).toBeUndefined();
  });

  test('restricts bounds to features within a radius of around', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [
        boxFeature('near', 'granite', [126.96, 37.54, 126.98, 37.56]),
        boxFeature('far', 'granite', [127.2, 37.54, 127.22, 37.56]),
      ],
    };
    const bounds = geologyBounds(data, {
      select: 'granite',
      around: [126.97, 37.55],
      radiusKm: 10,
    });
    expect(bounds).toEqual({ west: 126.96, south: 37.54, east: 126.98, north: 37.56 });
    expect(geologyBounds(data, { select: 'granite', around: [126.97, 37.55] })).toEqual(bounds);
  });
});

describe('clipGeology', () => {
  test('keeps features overlapping the extent and drops the rest', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [
        boxFeature('a', 'granite', [126.96, 37.54, 126.98, 37.56]),
        boxFeature('b', 'granite', [127.2, 37.54, 127.22, 37.56]),
      ],
    };
    const clipped = clipGeology(data, { west: 126.9, south: 37.5, east: 127.0, north: 37.6 });
    expect(clipped.type).toBe('FeatureCollection');
    if (clipped.type === 'FeatureCollection') {
      expect(clipped.features.map((feature) => feature.id)).toEqual(['a']);
    }
  });
});

const storyLabels = [
  {
    at: [126.97, 37.55] as [number, number],
    name: 'Granite peak',
    kind: 'peak' as const,
    group: 'granite',
    primary: true,
  },
];

function makeStory() {
  return geologyStory({
    data: twoUnits(),
    categories,
    markers: { granite: 2, schist: 5 },
    duration: 8,
    viewport: { width: 400, height: 300 },
    targets: [
      { key: 'granite', at: 'granite', select: 'granite', pitch: 50, heading: 10 },
      { key: 'schist', at: 'schist', select: 'schist', pitch: 55, heading: 0 },
    ],
    labels: storyLabels,
    legend: { title: 'Bedrock' },
  });
}

describe('geologyStory schedule', () => {
  test('derives target bounds, camera keys, and highlight schedule', () => {
    const story = makeStory();
    expect(story.targets.map((target) => target.key)).toEqual(['granite', 'schist']);
    expect(story.targets[0]!.bounds).toEqual({
      west: 126.96,
      south: 37.54,
      east: 126.98,
      north: 37.56,
    });
    expect(story.targets[1]!.legend).toBe('schist');
    expect(story.camera3d.length).toBeGreaterThanOrEqual(4);
    expect(story.activeAt(1.5)).toBeUndefined();
    expect(story.activeAt(2.6)?.target.key).toBe('granite');
    expect(story.activeAt(3)?.weight).toBe(1);
    expect(story.activeAt(4.9)?.target.key).toBe('granite');
    expect(story.activeAt(5.6)?.target.key).toBe('schist');
  });
});

describe('geologyStory layers', () => {
  test('draws the active layers with labels and legend', () => {
    const story = makeStory();
    const { ctx, calls } = createMockCtx();
    const key = story.camera3d[1]!;
    const camera = (Array.isArray(key) ? key[1] : key.value) as Camera3D;
    const frame = new Frame(ctx, { width: 400, height: 300, time: 3, camera3d: camera });
    story.drawMap(frame);
    story.drawLabels(frame);
    story.drawLegend(frame);
    const texts = calls
      .filter((call) => call.name === 'fillText' || call.name === 'strokeText')
      .map((call) => String(call.args[0]));
    expect(texts).toContain('Granite peak');
    expect(texts.some((text) => text.includes('Bedrock'))).toBe(true);
  });

  test('throws when a target matches no features', () => {
    expect(() =>
      geologyStory({
        data: twoUnits(),
        categories,
        targets: [{ key: 'missing', at: 1, select: 'nope' }],
      }),
    ).toThrow('matched no features');
  });
});

describe('geologyStory timing and geologyVideo inheritance', () => {
  test('carries duration, markers, and viewport and geologyVideo inherits them', () => {
    const story = makeStory();
    expect(story.duration).toBe(8);
    expect(story.markers).toEqual({ granite: 2, schist: 5 });
    expect(story.viewport).toEqual({ width: 400, height: 300 });
    const spec = geologyVideo(story, { name: 'story' });
    expect(spec.duration).toBe(8);
    expect(spec.markers).toEqual({ granite: 2, schist: 5 });
    expect(spec.width).toBe(400);
    expect(spec.height).toBe(300);
    expect(spec.fps).toBe(60);
    expect(spec.camera3d).toBe(story.camera3d as unknown as typeof spec.camera3d);
    expect(spec.render).toEqual([story.drawMap, story.drawLabels, story.drawLegend]);
  });

  test('explicit video options override story timing and attribution', () => {
    const story = makeStory();
    const attribution = [{ text: 'Geology: KIGAM', licence: 'CC BY-NC' }];
    const spec = geologyVideo(story, {
      name: 'override',
      duration: 12,
      markers: { granite: 3, schist: 5 },
      width: 400,
      height: 300,
      fps: 30,
      attribution,
    });
    expect(spec.duration).toBe(12);
    expect(spec.markers).toEqual({ granite: 3, schist: 5 });
    expect(spec.fps).toBe(30);
    expect(spec.attribution).toEqual(attribution);
  });
});

describe('geologyVideo frame options', () => {
  test('defaults the story viewport to 1920×1080 and rejects mismatched video size', () => {
    const story = geologyStory({
      data: twoUnits(),
      categories,
      targets: [{ key: 'granite', at: 1, select: 'granite' }],
    });
    expect(story.viewport).toEqual({ width: 1920, height: 1080 });
    expect(story.duration).toBeGreaterThan(1);
    expect(geologyVideo(story).width).toBe(1920);
    const sized = makeStory();
    expect(() => geologyVideo(sized, { width: 800, height: 600 })).toThrow(
      'story viewport 400×300',
    );
  });

  test('requires a duration when a legacy story carries none', () => {
    const layer = () => undefined;
    const legacy = {
      targets: [],
      camera3d: [],
      activeAt: () => undefined,
      drawMap: layer,
      drawLabels: layer,
      drawLegend: layer,
    } as unknown as GeologyStory;
    expect(() => geologyVideo(legacy)).toThrow('needs a duration');
  });
});

describe('geologyStory legend selection', () => {
  test('derives legend from category selectors and accepts explicit legend for predicates', () => {
    const story = geologyStory({
      data: twoUnits(),
      categories,
      targets: [
        { key: 'granite', at: 1, select: 'granite' },
        { key: 'category', at: 3, select: { category: 'schist' } },
        {
          key: 'predicate',
          at: 5,
          select: (feature) => feature.properties?.unit === 'granite',
          legend: 'granite',
        },
        { key: 'unlabeled', at: 7, select: (feature) => feature.properties?.unit === 'schist' },
      ],
    });
    expect(story.targets.map((target) => target.legend)).toEqual([
      'granite',
      'schist',
      'granite',
      undefined,
    ]);
  });

  test('validates explicit legend keys against categories', () => {
    expect(() =>
      geologyStory({
        data: twoUnits(),
        categories,
        targets: [{ key: 'granite', at: 1, select: 'granite', legend: 'missing' }],
      }),
    ).toThrow('legend "missing" is not a category (available: granite, schist)');
  });
});

describe('geologyStory labels and validation', () => {
  test('accepts place and peak rows and resolves around from label names', () => {
    const story = geologyStory({
      data: twoUnits(),
      categories,
      targets: [{ key: 'granite', at: 1, select: 'granite', around: 'Granite peak' }],
      labels: {
        places: [[126.978, 37.566, '서울', 'Seoul']],
        peaks: [[126.97, 37.55, 'Granite peak', 'Granite', 500, { group: 'granite' }]],
      },
    });
    expect(story.targets[0]!.bounds.west).toBeCloseTo(126.96, 6);
    expect(story.targets[0]!.bounds.east).toBeCloseTo(126.98, 6);
  });

  test('rejects label groups that do not match a target key', () => {
    expect(() =>
      geologyStory({
        data: twoUnits(),
        categories,
        targets: [{ key: 'granite', at: 1, select: 'granite' }],
        labels: [{ at: [126.97, 37.55], name: 'Peak', kind: 'peak', group: 'schist' }],
      }),
    ).toThrow('unknown group "schist" (targets: granite)');
  });

  test('rejects around label names that do not exist', () => {
    expect(() =>
      geologyStory({
        data: twoUnits(),
        categories,
        targets: [{ key: 'granite', at: 1, select: 'granite', around: 'Nowhere' }],
        labels: storyLabels,
      }),
    ).toThrow('references unknown label "Nowhere"');
  });
});

describe('geologyStory overview bounds', () => {
  test('defaults overview bounds to extent when omitted', () => {
    const extent = { west: 126.9, south: 37.5, east: 127.05, north: 37.6 };
    const base = {
      data: twoUnits(),
      categories,
      markers: { granite: 2, schist: 5 },
      duration: 8,
      viewport: { width: 400, height: 300 },
      targets: [
        { key: 'granite', at: 'granite' as const, select: 'granite', pitch: 50, heading: 10 },
        { key: 'schist', at: 'schist' as const, select: 'schist', pitch: 55, heading: 0 },
      ],
      labels: storyLabels,
    };
    const overview = { pitch: 32, heading: -45 };
    const inferred = geologyStory({ ...base, extent, overview });
    const explicit = geologyStory({ ...base, extent, overview: { ...overview, bounds: extent } });
    expect(inferred.camera3d).toEqual(explicit.camera3d);
  });
});

describe('geologyStory attribution', () => {
  test('stores attribution on the story and inherits it in geologyVideo', () => {
    const source = { attribution: [{ text: 'Geology: KIGAM 1:50,000', licence: 'CC BY-NC' }] };
    const story = geologyStory({
      data: twoUnits(),
      categories,
      targets: [{ key: 'granite', at: 1, select: 'granite' }],
      attribution: source,
    });
    expect(story.attribution).toBe(source);
    expect(geologyVideo(story).attribution).toBe(source);
    const override = [{ text: 'Other' }];
    expect(geologyVideo(story, { attribution: override }).attribution).toEqual(override);
  });
});

function kigamGeology(): GeologyData {
  return {
    lithology: twoUnits() as GeoJSONFeatureCollection,
    faults: { type: 'FeatureCollection', features: [] },
  };
}

function geologyTypeChecksStory(): void {
  const preset = kigamStoryData(kigamGeology());
  const cues = timeline({ bukhansan: 2, granites: 5 });
  const story = geologyStory({
    ...preset,
    markers: cues,
    duration: cues.end(3.2),
    targets: [
      { key: 'bukhansan', select: 'Jbgr' },
      { key: 'granites', select: isGraniteFeature, legend: 'granite' },
    ],
    labels: {
      places: [{ at: [126.978, 37.566], name: '서울', detail: 'Seoul' }],
      peaks: [
        {
          at: [126.988, 37.658],
          name: '북한산',
          latin: 'Bukhansan',
          metres: 836,
          group: 'bukhansan',
          primary: true,
        },
      ],
    },
    legend: { fade: { at: 'bukhansan', duration: 0.6 } },
  });
  const cameraKey: Camera3DKey = story.camera3d[0]!;
  const video: VideoSpec<typeof cues> = geologyVideo(story);
  const markerTime: number = video.markers!.bukhansan;
  const durationValue: number = story.duration;
  void cameraKey;
  void markerTime;
  void durationValue;
  void (undefined as unknown as GeologyStoryOptions);
}

function geologyTypeChecksDurationRefs(): void {
  const preset = kigamStoryData(kigamGeology());
  const cues = timeline({ bukhansan: 2, granites: 5 });
  geologyStory({
    ...preset,
    markers: cues,
    duration: ['granites', 3.2],
    targets: [{ key: 'bukhansan', select: 'Jbgr' }],
  });
  geologyStory({
    ...preset,
    markers: cues,
    duration: 'granites',
    targets: [{ key: 'bukhansan', select: 'Jbgr' }],
  });
}

function geologyTypeChecksSelectorErrors(): void {
  const preset = kigamStoryData(kigamGeology());
  // @ts-expect-error unknown category selector
  geologyStory({ ...preset, targets: [{ key: 'x', select: 'zzz' }] });
  geologyStory({
    ...preset,
    targets: [
      // @ts-expect-error unknown legend key
      { key: 'x', select: 'Jbgr', legend: 'zzz' },
    ],
  });
  geologyStory({
    ...preset,
    targets: [{ key: 'bukhansan', select: 'Jbgr' }],
    // @ts-expect-error unknown label group key
    labels: {
      peaks: [{ at: [126.988, 37.658], name: '북한산', group: 'other' }],
    },
  });
}

function geologyTypeChecksMarkerErrors(): void {
  const preset = kigamStoryData(kigamGeology());
  const cues = timeline({ bukhansan: 2, granites: 5 });
  geologyStory({
    ...preset,
    markers: cues,
    targets: [
      // @ts-expect-error unknown marker name in target at
      { key: 'bukhansan', at: 'nope', select: 'Jbgr' },
    ],
  });
  geologyStory({
    ...preset,
    markers: cues,
    targets: [{ key: 'bukhansan', select: 'Jbgr' }],
    // @ts-expect-error unknown marker name in duration
    duration: 'nope',
  });
  geologyStory({
    ...preset,
    markers: cues,
    targets: [{ key: 'bukhansan', select: 'Jbgr' }],
    legend: {
      // @ts-expect-error unknown marker name in legend fade
      fade: { at: 'nope' },
    },
  });
}

function geologyTypeChecks(): void {
  geologyTypeChecksStory();
  geologyTypeChecksDurationRefs();
  geologyTypeChecksSelectorErrors();
  geologyTypeChecksMarkerErrors();
}
void geologyTypeChecks;

describe('geologyStory target defaults', () => {
  test('defaults target at to its key and duration to lastStart + 3.2', () => {
    const cues = timeline({ granite: 2, schist: 5, outro: 9 });
    const story = geologyStory({
      data: twoUnits(),
      categories,
      markers: cues,
      targets: [
        { key: 'granite', select: 'granite' },
        { key: 'schist', select: 'schist' },
      ],
    });
    expect(story.targets.map((target) => target.start)).toEqual([2, 5]);
    expect(typeof story.duration).toBe('number');
    expect(story.duration).toBeCloseTo(8.2, 6);
  });
});

describe('geologyStory duration refs', () => {
  test('resolves marker, relative, and cues.end duration refs to numbers', () => {
    const cues = timeline({ granite: 2, schist: 5, outro: 9 });
    const byMarker = geologyStory({
      data: twoUnits(),
      categories,
      markers: cues,
      duration: 'outro',
      targets: [{ key: 'granite', select: 'granite' }],
    });
    expect(byMarker.duration).toBe(9);
    const byRelative = geologyStory({
      data: twoUnits(),
      categories,
      markers: cues,
      duration: ['schist', 3.2],
      targets: [{ key: 'granite', select: 'granite' }],
    });
    expect(byRelative.duration).toBeCloseTo(8.2, 6);
    const byEnd = geologyStory({
      data: twoUnits(),
      categories,
      markers: cues,
      duration: cues.end(3.2),
      targets: [{ key: 'granite', select: 'granite' }],
    });
    expect(byEnd.duration).toBeCloseTo(12.2, 6);
  });
});

const storyValidationBase = { data: twoUnits(), categories };

describe('geologyStory target validation', () => {
  test('rejects empty, duplicate, negative, and out-of-order targets', () => {
    expect(() => geologyStory({ ...storyValidationBase, targets: [] })).toThrow(
      'needs at least one target',
    );
    expect(() =>
      geologyStory({
        ...storyValidationBase,
        targets: [
          { key: 'a', at: 1, select: 'granite' },
          { key: 'a', at: 2, select: 'schist' },
        ],
      }),
    ).toThrow('Geology target key "a" is duplicated');
    expect(() =>
      geologyStory({
        ...storyValidationBase,
        targets: [{ key: 'a', at: -1, select: 'granite' }],
      }),
    ).toThrow('start time must be >= 0');
    expect(() =>
      geologyStory({
        ...storyValidationBase,
        targets: [
          { key: 'a', at: 5, select: 'granite' },
          { key: 'b', at: 3, select: 'schist' },
        ],
      }),
    ).toThrow('not after target "a" (5s)');
  });
});

describe('geologyStory duration and marker validation', () => {
  test('rejects durations after the last target and unknown markers with target context', () => {
    expect(() =>
      geologyStory({
        ...storyValidationBase,
        duration: 3,
        targets: [{ key: 'a', at: 5, select: 'granite' }],
      }),
    ).toThrow('Geology duration 3s must be after the last target "a" (starts at 5s)');
    const markerMap: Record<string, number> = { a: 2 };
    expect(() =>
      geologyStory({
        ...storyValidationBase,
        markers: markerMap,
        targets: [{ key: 'a', at: 'nope', select: 'granite' }],
      }),
    ).toThrow('Timeline marker "nope" is not defined in geologyStory() target "a" (available: a)');
    expect(() =>
      geologyStory({
        ...storyValidationBase,
        markers: markerMap,
        duration: 'nope',
        targets: [{ key: 'a', select: 'granite' }],
      }),
    ).toThrow('Timeline marker "nope" is not defined in geologyStory() (available: a)');
  });
});

describe('geologyStory around validation', () => {
  test('validates around labels, locations, and radiusKm', () => {
    const labels = [
      { at: [126.97, 37.55] as [number, number], name: 'Peak', kind: 'peak' as const },
    ];
    expect(() =>
      geologyStory({
        ...storyValidationBase,
        labels,
        targets: [{ key: 'a', at: 1, select: 'granite', around: 'Nowhere' }],
      }),
    ).toThrow('references unknown label "Nowhere" (available labels: Peak)');
    expect(() =>
      geologyStory({
        ...storyValidationBase,
        targets: [{ key: 'a', at: 1, select: 'granite', around: [Number.NaN, 37.55] }],
      }),
    ).toThrow(/finite \[lon, lat\]/);
    expect(() =>
      geologyStory({
        ...storyValidationBase,
        targets: [{ key: 'a', at: 1, select: 'granite', radiusKm: 0 }],
      }),
    ).toThrow(/radiusKm must be a positive finite number/);
  });
});

describe('geologyStory bounds validation', () => {
  test('validates extent and overview bounds', () => {
    expect(() =>
      geologyStory({
        ...storyValidationBase,
        extent: { west: 127, south: 37, east: 126, north: 38 },
        targets: [{ key: 'a', at: 1, select: 'granite' }],
      }),
    ).toThrow(/west .* must be less than east/);
    expect(() =>
      geologyStory({
        ...storyValidationBase,
        overview: { bounds: [126, 38, 127, 37] },
        targets: [{ key: 'a', at: 1, select: 'granite' }],
      }),
    ).toThrow(/south .* must be less than north/);
  });
});

describe('geologyStory around locations', () => {
  test('accepts around as a label object or [lon, lat]', () => {
    const label = {
      at: [126.97, 37.55] as [number, number],
      name: 'Granite peak',
      kind: 'peak' as const,
    };
    const byObject = geologyStory({
      ...storyValidationBase,
      targets: [{ key: 'a', at: 1, select: 'granite', around: label, radiusKm: 5 }],
    });
    expect(byObject.targets[0]!.bounds.west).toBeCloseTo(126.96, 6);
    const byLocation = geologyStory({
      ...storyValidationBase,
      targets: [{ key: 'a', at: 1, select: 'granite', around: [126.97, 37.55] }],
    });
    expect(byLocation.targets[0]!.bounds.east).toBeCloseTo(126.98, 6);
  });
});

describe('placeLabels object rows', () => {
  test('builds GroundLabels from object specs and tuple rows', () => {
    const placeSpec: GroundPlaceSpec = { at: [126.978, 37.566], name: '서울', detail: 'Seoul' };
    const placeRow: GroundPlaceRow = [127.13, 37.594, '구리', 'Guri', { major: false }];
    const places = placeLabels([
      placeSpec,
      {
        at: [127.047, 37.738],
        name: '의정부',
        detail: 'Uijeongbu',
        major: false,
        offset: [4, -6],
      },
      placeRow,
    ]);
    expect(places).toEqual([
      { at: [126.978, 37.566], name: '서울', kind: 'place', detail: 'Seoul' },
      {
        at: [127.047, 37.738],
        name: '의정부',
        kind: 'place',
        detail: 'Uijeongbu',
        major: false,
        offset: [4, -6],
      },
      { at: [127.13, 37.594], name: '구리', kind: 'place', detail: 'Guri', major: false },
    ]);
  });
});

const bukhansanPeakSpec: PeakLabelSpec = {
  at: [126.988, 37.658],
  name: '북한산',
  latin: 'Bukhansan',
  metres: 836,
  group: 'bukhansan',
  primary: true,
};

describe('peakLabels object rows', () => {
  test('formats default and explicit detail lines', () => {
    const peaks = peakLabels([
      bukhansanPeakSpec,
      { at: [126.988, 37.551], name: '남산', latin: 'Namsan', metres: 262 },
      {
        at: [127.1, 37.5],
        name: 'Custom',
        detail: 'Explicit detail',
        latin: 'Ignored',
        metres: 100,
      },
    ]);
    expect(peaks[0]).toEqual({
      at: [126.988, 37.658],
      name: '북한산',
      kind: 'peak',
      detail: 'Bukhansan · 836 m',
      group: 'bukhansan',
      primary: true,
    });
    expect(peaks[1]).toEqual({
      at: [126.988, 37.551],
      name: '남산',
      kind: 'peak',
      detail: 'Namsan · 262 m',
    });
    expect(peaks[2]).toEqual({
      at: [127.1, 37.5],
      name: 'Custom',
      kind: 'peak',
      detail: 'Explicit detail',
    });
  });
});

describe('peakLabels tuple rows', () => {
  test('accepts tuple rows with options', () => {
    const peaks = peakLabels([
      [126.945, 37.435, '삼성산', 'Samseongsan', 480, { group: 'gwanaksan' }],
    ]);
    expect(peaks).toEqual([
      {
        at: [126.945, 37.435],
        name: '삼성산',
        kind: 'peak',
        detail: 'Samseongsan · 480 m',
        group: 'gwanaksan',
      },
    ]);
  });
});

describe('geologyStory object label rows', () => {
  test('accepts { places, peaks } object rows', () => {
    const story = geologyStory({
      data: twoUnits(),
      categories,
      targets: [{ key: 'granite', at: 1, select: 'granite' }],
      labels: {
        places: [{ at: [126.978, 37.566], name: '서울', detail: 'Seoul' }],
        peaks: [
          {
            at: [126.97, 37.55],
            name: 'Granite peak',
            latin: 'Granite',
            metres: 500,
            group: 'granite',
          },
        ],
      },
    });
    expect(story.targets).toHaveLength(1);
  });
});

describe('geologyStory highlight fades', () => {
  test('uses FADE_EASE and named highlightFade durations', () => {
    const story = geologyStory({
      data: twoUnits(),
      categories,
      targets: [
        { key: 'a', at: 1, select: 'granite' },
        { key: 'b', at: 4, select: 'schist' },
      ],
      duration: 7,
      highlightFade: { in: 1, out: 1 },
    });
    expect(story.activeAt(0.99)).toBeUndefined();
    expect(story.activeAt(1)).toBeUndefined();
    expect(story.activeAt(1.5)?.weight).toBeCloseTo(easeOutCubic(0.5), 10);
    expect(story.activeAt(2)?.weight).toBe(1);
    expect(story.activeAt(3.5)?.weight).toBeCloseTo(1 - easeOutCubic(0.5), 10);
    expect(story.activeAt(4)).toBeUndefined();
    expect(story.activeAt(6)?.weight).toBe(1);
    expect(story.activeAt(7)?.weight).toBe(1);
  });

  test('defaults to 0.55s fade-in and 0.5s fade-out', () => {
    const story = makeStory();
    expect(story.activeAt(2)).toBeUndefined();
    expect(story.activeAt(2.55)?.weight).toBe(1);
    expect(story.activeAt(4.75)?.weight).toBeCloseTo(1 - easeOutCubic(0.25 / 0.5), 10);
  });
});

describe('geologyStory legend fade', () => {
  test('uses named legend.fade at/duration with marker refs', () => {
    const markers = { granite: 2, fadeIn: 1 };
    const story = geologyStory({
      data: twoUnits(),
      categories,
      markers,
      targets: [{ key: 'granite', at: 'granite', select: 'granite' }],
      legend: { title: 'Bedrock', fade: { at: 'fadeIn', duration: 1 } },
    });
    const { ctx } = createMockCtx();
    let captured: { alpha?: number; highlight?: string } | undefined;
    const frameAt = (time: number) => {
      const frame = new Frame(ctx, { width: 400, height: 300, time, markers });
      frame.geologyLegend = (_categories, options) => {
        captured = options;
      };
      return frame;
    };
    story.drawLegend(frameAt(1));
    expect(captured?.alpha).toBe(0);
    story.drawLegend(frameAt(1.5));
    expect(captured?.alpha).toBeCloseTo(easeOutCubic(0.5), 10);
    const numericStory = geologyStory({
      data: twoUnits(),
      categories,
      targets: [{ key: 'granite', at: 1, select: 'granite' }],
      legend: { title: 'Bedrock', fade: { at: 0.2, duration: 0.6 } },
    });
    numericStory.drawLegend(frameAt(0.5));
    expect(captured?.alpha).toBeCloseTo(easeOutCubic(0.5), 10);
  });
});

describe('geologyStory overview key emission', () => {
  test('emits the overview key when extent is given even if the first target starts at 0', () => {
    const extent: BBox = [126.9, 37.5, 127.05, 37.6];
    const withExtent = geologyStory({
      data: twoUnits(),
      categories,
      extent,
      targets: [{ key: 'granite', at: 0, select: 'granite', pitch: 50, heading: 10 }],
      overview: { pitch: 32, heading: -45 },
    });
    const explicit = geologyStory({
      data: twoUnits(),
      categories,
      extent,
      targets: [{ key: 'granite', at: 0, select: 'granite', pitch: 50, heading: 10 }],
      overview: { bounds: extent, pitch: 32, heading: -45 },
    });
    expect(withExtent.camera3d).toEqual(explicit.camera3d);
    expect(withExtent.camera3d).toHaveLength(3);
    const withoutExtent = geologyStory({
      data: twoUnits(),
      categories,
      targets: [{ key: 'granite', at: 0, select: 'granite' }],
    });
    expect(withoutExtent.camera3d).toHaveLength(2);
  });
});

describe('geologyStory overview GeoBounds', () => {
  test('accepts tuple and object GeoBounds for extent and overview bounds', () => {
    const tuple: BBox = [126.9, 37.5, 127.05, 37.6];
    const object = { west: 126.9, south: 37.5, east: 127.05, north: 37.6 };
    const base = {
      data: twoUnits(),
      categories,
      targets: [{ key: 'granite', at: 2, select: 'granite' }],
      overview: { pitch: 32, heading: -45 },
    };
    const fromTuple = geologyStory({ ...base, extent: tuple });
    const fromObject = geologyStory({ ...base, extent: object });
    expect(fromTuple.camera3d).toEqual(fromObject.camera3d);
    const overviewTuple = geologyStory({ ...base, overview: { ...base.overview, bounds: tuple } });
    const overviewObject = geologyStory({
      ...base,
      overview: { ...base.overview, bounds: object },
    });
    expect(overviewTuple.camera3d).toEqual(overviewObject.camera3d);
  });
});

interface MapCall {
  kind: string;
  value?: unknown;
}

function fakeMapFrame(time: number): { fake: Frame; calls: MapCall[] } {
  const calls: MapCall[] = [];
  const fake = {
    time,
    theme: { background: '#0b1020' },
    clear: (color?: string) => {
      calls.push({ kind: 'clear', value: color });
    },
    bokeh: (options: unknown, draw: (scene: unknown) => void) => {
      calls.push({ kind: 'bokeh', value: options });
      draw(fake);
    },
    geology: (data: unknown, options: unknown) => {
      calls.push({ kind: 'geology', value: { data, options } });
    },
  };
  return { fake: fake as unknown as Frame, calls };
}

describe('geologyStory drawMap background and layers', () => {
  test('does not clear by default and clears when background is a string', () => {
    const base = {
      data: twoUnits(),
      categories,
      targets: [{ key: 'granite', at: 2, select: 'granite' }],
      bokeh: { maxBlur: 8 },
    };
    const defaultStory = geologyStory(base);
    const defaultFrame = fakeMapFrame(3);
    defaultStory.drawMap(defaultFrame.fake);
    expect(defaultFrame.calls.some((call) => call.kind === 'clear')).toBe(false);
    const geologyCall = defaultFrame.calls.find((call) => call.kind === 'geology')!;
    expect(geologyCall).toBeDefined();
    const bokehCall = defaultFrame.calls.find((call) => call.kind === 'bokeh')!;
    expect((bokehCall.value as { maxBlur?: number }).maxBlur).toBe(8);
    expect((bokehCall.value as { focus?: { bounds?: unknown } }).focus?.bounds).toEqual(
      defaultStory.targets[0]!.bounds,
    );
    const backgroundStory = geologyStory({ ...base, background: '#123456' });
    const backgroundFrame = fakeMapFrame(3);
    backgroundStory.drawMap(backgroundFrame.fake);
    const clearCall = backgroundFrame.calls.find((call) => call.kind === 'clear');
    expect(clearCall?.value).toBe('#123456');
  });

  test('exposes the default render stack as story.layers', () => {
    const story = makeStory();
    expect(story.layers).toEqual([story.drawMap, story.drawLabels, story.drawLegend]);
  });
});

describe('geologyStory drawMap geology options', () => {
  test('passes through top-level and nested geology options', () => {
    const story = geologyStory({
      data: twoUnits(),
      categories,
      targets: [{ key: 'granite', at: 2, select: 'granite' }],
      walls: false,
      extrusionScale: 2,
      alpha: 0.8,
      height: 'elev',
      stroke: '#ffffff',
      lineWidth: 2,
      fallbackColor: '#000000',
      geology: { alpha: 0.5, extrusionScale: 3 },
    });
    const { fake, calls } = fakeMapFrame(3);
    story.drawMap(fake);
    const options = (
      calls.find((call) => call.kind === 'geology')!.value as { options: Record<string, unknown> }
    ).options;
    expect(options.walls).toBe(false);
    expect(options.extrusionScale).toBe(3);
    expect(options.alpha).toBe(0.5);
    expect(options.height).toBe('elev');
    expect(options.stroke).toBe('#ffffff');
    expect(options.lineWidth).toBe(2);
    expect(options.fallbackColor).toBe('#000000');
    expect(options.categories).toBe(categories);
    expect(options.highlight).toBeDefined();
    const inactive = fakeMapFrame(0);
    story.drawMap(inactive.fake);
    const inactiveOptions = (
      inactive.calls.find((call) => call.kind === 'geology')!.value as {
        options: Record<string, unknown>;
      }
    ).options;
    expect(inactiveOptions.highlight).toBeUndefined();
  });
});

describe('geologyStory attribution false', () => {
  test('accepts attribution: false on the story and video and preserves it', () => {
    const story = geologyStory({
      data: twoUnits(),
      categories,
      targets: [{ key: 'a', at: 1, select: 'granite' }],
      attribution: false,
    });
    expect(story.attribution).toBe(false);
    expect(geologyVideo(story).attribution as unknown).toBe(false);
    expect(geologyVideo(story, { attribution: false }).attribution as unknown).toBe(false);
    const explicit = [{ text: 'Other' }];
    const withExplicit = geologyStory({
      data: twoUnits(),
      categories,
      targets: [{ key: 'a', at: 1, select: 'granite' }],
      attribution: explicit,
    });
    expect(geologyVideo(withExplicit, { attribution: false }).attribution as unknown).toBe(false);
  });
});

describe('geologyVideo composition stack', () => {
  test('composes underlays, overlays, and audio and filters undefined entries', () => {
    const story = makeStory();
    const underlay = () => undefined;
    const overlay = () => undefined;
    const spec = geologyVideo(story, {
      underlays: underlay,
      overlays: overlay,
      audio: 'assets/audio.m4a',
      name: 'geology',
      theme: { accent: '#ffffff' },
    });
    expect(spec.audio).toBe('assets/audio.m4a');
    expect(spec.name).toBe('geology');
    expect(spec.theme).toEqual({ accent: '#ffffff' });
    expect(spec.render).toEqual([
      underlay,
      story.drawMap,
      story.drawLabels,
      story.drawLegend,
      overlay,
    ]);
    expect(geologyVideo(story, { underlays: underlay }).render).toEqual([
      underlay,
      story.drawMap,
      story.drawLabels,
      story.drawLegend,
    ]);
    expect(geologyVideo(story, { overlays: overlay }).render).toEqual([
      story.drawMap,
      story.drawLabels,
      story.drawLegend,
      overlay,
    ]);
  });
});

describe('geologyVideo custom render and name', () => {
  test('replaces the render stack with custom render and defaults the video name', () => {
    const story = makeStory();
    const underlay = () => undefined;
    const overlay = () => undefined;
    const custom = geologyVideo(story, { render: [story.drawMap, overlay], underlays: underlay });
    expect(custom.render).toEqual([story.drawMap, overlay]);
    expect(geologyVideo(story).name).toBe('video');
  });
});

describe('geologyVideo duration refs', () => {
  test('resolves video duration refs and markers and inherits story markers', () => {
    const cues = timeline({ a: 2, b: 5 });
    const story = geologyStory({
      data: twoUnits(),
      categories,
      markers: cues,
      targets: [{ key: 'a', select: 'granite' }],
    });
    const spec = geologyVideo(story, { duration: cues.end(1) });
    expect(spec.duration).toBe(6);
    expect(spec.markers).toBe(cues);
    expect(geologyVideo(story, { duration: 'b' }).duration).toBe(5);
    expect(geologyVideo(story).markers!.b).toBe(5);
    const plainStory = geologyStory({
      data: twoUnits(),
      categories,
      markers: { a: 2, b: 5 },
      targets: [{ key: 'a', select: 'granite' }],
    });
    const overridden = geologyVideo(plainStory, { markers: { a: 3, b: 6 }, duration: 'b' });
    expect(overridden.markers).toEqual({ a: 3, b: 6 });
    expect(overridden.duration).toBe(6);
  });
});

describe('clipGeology attribution', () => {
  test('preserves enumerable and non-enumerable attribution descriptors', () => {
    const tagged = attachAttribution(twoUnits() as GeoJSONFeatureCollection, [{ text: 'KIGAM' }]);
    const clipped = clipGeology(tagged, { west: 126.9, south: 37.5, east: 127.0, north: 37.6 });
    expect(clipped).not.toBe(tagged);
    expect(attributionOf(clipped)).toEqual([{ text: 'KIGAM' }]);
    expect(Object.getOwnPropertyDescriptor(clipped, 'attribution')?.enumerable).toBe(false);
    const enumerable = withAttribution(twoUnits(), [{ text: 'Enumerable' }]);
    const clippedEnumerable = clipGeology(enumerable, [126.9, 37.5, 127.0, 37.6]);
    expect(attributionOf(clippedEnumerable)).toEqual([{ text: 'Enumerable' }]);
    expect(Object.getOwnPropertyDescriptor(clippedEnumerable, 'attribution')?.enumerable).toBe(
      true,
    );
  });
});

describe('kigamStoryData integration', () => {
  test('spreads into geologyStory and keeps credits through extent clipping', () => {
    const lithology: GeoJSONFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        boxFeature('granite', 'Jbgr', [126.96, 37.54, 126.98, 37.56], {
          code: 'Jbgr',
          era: '중생대',
        }),
        boxFeature('alluvium', 'Qa', [126.98, 37.54, 127.0, 37.56], {
          code: 'Qa',
          era: '신생대 제4기',
        }),
      ],
    };
    const data: GeologyData = {
      lithology,
      faults: { type: 'FeatureCollection', features: [] },
    };
    const preset = kigamStoryData(data);
    const story = geologyStory({
      ...preset,
      extent: [126.9, 37.5, 127.05, 37.6],
      targets: [{ key: 'bukhansan', at: 1, select: 'Jbgr' }],
    });
    expect(story.attribution).toEqual([KIGAM_ATTRIBUTION]);
    expect(story.targets[0]!.legend).toBe('Jbgr');
    const { fake, calls } = fakeMapFrame(2);
    story.drawMap(fake);
    const drawn = (calls.find((call) => call.kind === 'geology')!.value as { data: object }).data;
    expect(attributionOf(drawn)).toEqual([KIGAM_ATTRIBUTION]);
    expect(Object.getOwnPropertyDescriptor(drawn, 'attribution')?.enumerable).toBe(false);
  });
});

function numericGeologyStory() {
  return geologyStory({
    data: twoUnits(),
    categories,
    viewport: { width: 400, height: 300 },
    duration: 8,
    targets: [
      { key: 'granite', at: 2, select: 'granite' },
      { key: 'schist', at: 5, select: 'schist' },
    ],
  });
}

describe('geologyVideo audit', () => {
  test('warns when a target window ends past the video duration', () => {
    const diagnostics = validateVideo(geologyVideo(numericGeologyStory(), { duration: 6 })).filter(
      (diagnostic) => diagnostic.kind === 'geology-target-out-of-range',
    );
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        severity: 'warning',
        subject: 'schist',
        time: 8,
        message: 'Geology target "schist" holds until 8.00s, after the video duration (6s).',
        hint: 'Raise duration to at least 8.20s or move the marker earlier.',
      }),
    );
  });

  test('warns when a target starts past the video duration', () => {
    const diagnostics = validateVideo(geologyVideo(numericGeologyStory(), { duration: 4 })).filter(
      (diagnostic) =>
        diagnostic.kind === 'geology-target-out-of-range' && diagnostic.subject === 'schist',
    );
    expect(diagnostics).toEqual([
      expect.objectContaining({
        severity: 'warning',
        subject: 'schist',
        time: 5,
        message:
          'Geology target "schist" starts at 5.00s, after the video duration (4s); it never appears.',
        hint: 'Move the target marker earlier or raise duration.',
      }),
    ]);
  });
});
