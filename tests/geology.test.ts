import { describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import {
  type Camera3D,
  clipGeology,
  createCamera3D,
  drawGeology,
  Frame,
  type GeoJSON,
  type GeoJSONFeature,
  geologyBounds,
  geologyRegion,
  geologyStory,
  geologyVideo,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const categories = {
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
      markers: { granite: 3 },
      width: 400,
      height: 300,
      fps: 30,
      attribution,
    });
    expect(spec.duration).toBe(12);
    expect(spec.markers).toEqual({ granite: 3 });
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

  test('requires a duration when a story carries none', () => {
    const layer = () => undefined;
    expect(() =>
      geologyVideo({
        targets: [],
        camera3d: [],
        activeAt: () => undefined,
        drawMap: layer,
        drawLabels: layer,
        drawLegend: layer,
      }),
    ).toThrow('needs a duration');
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
        { key: 'granite', at: 'granite', select: 'granite', pitch: 50, heading: 10 },
        { key: 'schist', at: 'schist', select: 'schist', pitch: 55, heading: 0 },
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
