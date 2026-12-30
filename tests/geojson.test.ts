import { describe, expect, test } from 'bun:test';

import { createCanvas, Path2D as SkiaPath2D } from '@napi-rs/canvas';
import {
  asGeoJSON,
  cameraForBounds,
  drawGeoJSON,
  Frame,
  type GeoJSON,
  type GeoJSONFeature,
  type GeoJSONFeatureCollection,
  lonLatToWorld,
  type Position,
  resetCanvasPlatform,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

type GlobalWithPath2D = { Path2D?: typeof Path2D };

function withPath2D<T>(run: () => T): T {
  const target = globalThis as GlobalWithPath2D;
  const previous = target.Path2D;
  target.Path2D = SkiaPath2D as unknown as typeof Path2D;
  try {
    return run();
  } finally {
    if (previous === undefined) {
      delete target.Path2D;
    } else {
      target.Path2D = previous;
    }
  }
}

function withoutPath2D<T>(run: () => T): T {
  const target = globalThis as GlobalWithPath2D;
  const previous = target.Path2D;
  resetCanvasPlatform();
  delete target.Path2D;
  try {
    return run();
  } finally {
    resetCanvasPlatform();
    if (previous !== undefined) {
      target.Path2D = previous;
    }
  }
}

function polygonFeature(
  id: string,
  [west, south, east, north]: [number, number, number, number],
): GeoJSONFeature {
  return {
    type: 'Feature',
    id,
    properties: {},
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

function lineFeature(id: string, from: [number, number], to: [number, number]): GeoJSONFeature {
  return {
    type: 'Feature',
    id,
    properties: {},
    geometry: {
      type: 'LineString',
      coordinates: [from, to],
    },
  };
}

function makeFrame(camera = { x: 2076, y: 2020, zoom: 1, rotation: 0 }) {
  const { ctx, calls, writes } = createMockCtx();
  return {
    frame: new Frame(ctx, { width: 100, height: 100, time: 0, camera }),
    calls,
    writes,
  };
}

function osmData(): GeoJSONFeatureCollection {
  return {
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
}

describe('GeoJSON batching', () => {
  test('batches opaque contiguous features into one cached Path2D', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [
        polygonFeature('a', [0, 0, 1, 1]),
        polygonFeature('b', [2, 2, 3, 3]),
        polygonFeature('c', [4, 4, 5, 5]),
      ],
    };
    const { frame, calls } = makeFrame();
    withPath2D(() => {
      frame.geo(data, { fill: '#ff0000' });
      frame.geo(data, { fill: '#ff0000' });
    });
    const fills = calls.filter((call) => call.name === 'fill');
    expect(fills).toHaveLength(2);
    expect(fills[0]!.args[0]).toBeInstanceOf(SkiaPath2D);
    expect(fills[0]!.args[0]).toBe(fills[1]!.args[0]);
    expect(calls.some((call) => call.name === 'moveTo')).toBe(false);
  });
});

describe('GeoJSON batching alpha', () => {
  test('keeps translucent features as separate draws to preserve overlap darkening', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [lineFeature('a', [0, 0], [2, 0]), lineFeature('b', [1, 0], [3, 0])],
    };
    const { frame, calls } = makeFrame();
    withPath2D(() => {
      frame.geo(data, { stroke: '#000000', lineWidth: 10, alpha: 0.5 });
    });
    const strokes = calls.filter((call) => call.name === 'stroke');
    expect(strokes).toHaveLength(2);
    expect(strokes[0]!.args[0]).toBeInstanceOf(SkiaPath2D);
    expect(strokes[0]!.args[0]).not.toBe(strokes[1]!.args[0]);
  });
});

describe('GeoJSON batching fallback', () => {
  test('falls back to direct ctx tracing when Path2D is unavailable', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [polygonFeature('a', [0, 0, 1, 1])],
    };
    const { frame, calls } = makeFrame();
    withoutPath2D(() => {
      frame.geo(data, { fill: '#ff0000' });
    });
    expect(calls.some((call) => call.name === 'moveTo')).toBe(true);
    expect(calls.some((call) => call.name === 'closePath')).toBe(true);
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(1);
  });
});

describe('GeoJSON batching order', () => {
  test('preserves interleaved feature order instead of grouping by style', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [
        polygonFeature('red-a', [0, 0, 2, 2]),
        polygonFeature('blue', [1, 1, 3, 3]),
        polygonFeature('red-c', [1.5, 1.5, 2.5, 2.5]),
      ],
    };
    const canvas = createCanvas(100, 100);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 100, 100);
    const camera = cameraForBounds(
      { west: 0, south: 0, east: 3, north: 3 },
      { width: 100, height: 100 },
      0.1,
    );
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera });
    withPath2D(() => {
      drawGeoJSON(frame, data, {
        featureStyle: (feature) =>
          String(feature.id).startsWith('red') ? { fill: '#ff0000' } : { fill: '#0000ff' },
      });
    });
    const [cx, cy] = frame.screen([2, 2]);
    const pixel = ctx.getImageData(Math.round(cx), Math.round(cy), 1, 1).data;
    expect(Array.from(pixel.slice(0, 3))).toEqual([255, 0, 0]);
    const [bx, by] = frame.screen([2.8, 2.8]);
    const bluePixel = ctx.getImageData(Math.round(bx), Math.round(by), 1, 1).data;
    expect(Array.from(bluePixel.slice(0, 3))).toEqual([0, 0, 255]);
  });
});

function renderPolygonFill(coordinates: Position[][]): {
  frame: Frame;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = createCanvas(100, 100);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 100, 100);
  const camera = cameraForBounds(
    { west: -1, south: -1, east: 11, north: 11 },
    { width: 100, height: 100 },
    0.1,
  );
  const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera });
  const data: GeoJSON = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates },
      },
    ],
  };
  withPath2D(() => {
    drawGeoJSON(frame, data, { fill: '#ff0000' });
  });
  return { frame, ctx };
}

function polygonPixel(
  frame: Frame,
  ctx: CanvasRenderingContext2D,
  point: [number, number],
): number[] {
  const [x, y] = frame.screen(point);
  return Array.from(ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3));
}

const FULL_BOX: Position[] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
  [0, 0],
];

describe('GeoJSON polygon holes', () => {
  test('keeps holes contained in their outer ring', () => {
    const { frame, ctx } = renderPolygonFill([
      FULL_BOX,
      [
        [3, 3],
        [7, 3],
        [7, 7],
        [3, 7],
        [3, 3],
      ],
    ]);
    expect(polygonPixel(frame, ctx, [1, 1])).toEqual([255, 0, 0]);
    expect(polygonPixel(frame, ctx, [5, 5])).toEqual([255, 255, 255]);
  });

  test('drops holes that are not contained in their outer ring', () => {
    const { frame, ctx } = renderPolygonFill([
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        [0, 0],
      ],
      FULL_BOX,
    ]);
    expect(polygonPixel(frame, ctx, [0.5, 0.5])).toEqual([255, 0, 0]);
    expect(polygonPixel(frame, ctx, [5, 5])).toEqual([255, 255, 255]);
  });
});

describe('GeoJSON batching alpha parity', () => {
  test('matches per-feature drawing for translucent strokes in Skia', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [lineFeature('a', [0, 0], [2, 0]), lineFeature('b', [1, 0], [3, 0])],
    };
    const style = { stroke: '#000000', lineWidth: 10, alpha: 0.5 };
    const render = (manual: boolean) => {
      const canvas = createCanvas(100, 100);
      const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 100, 100);
      const frame = new Frame(ctx, { width: 100, height: 100, time: 0 });
      if (manual) {
        for (const feature of data.features) {
          const geometry = feature.geometry;
          if (!geometry || geometry.type !== 'LineString') {
            continue;
          }
          const line = geometry.coordinates.map((p) => lonLatToWorld([p[0], p[1]]));
          frame.polyline(line, style);
        }
      } else {
        withPath2D(() => {
          drawGeoJSON(frame, data, style);
        });
      }
      return ctx.getImageData(0, 0, 100, 100).data;
    };
    expect(Array.from(render(false))).toEqual(Array.from(render(true)));
  });
});

describe('GeoJSON batching styles', () => {
  test('draws points separately and applies featureStyle overrides', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Point', coordinates: [0, 0] },
        },
        polygonFeature('poly', [0, 0, 1, 1]),
        polygonFeature('override', [2, 2, 3, 3]),
      ],
    };
    const { frame, calls, writes } = makeFrame();
    withPath2D(() => {
      frame.geo(data, {
        fill: '#00ff00',
        featureStyle: (feature) => (feature.id === 'override' ? { fill: '#ff0000' } : undefined),
      });
    });
    expect(calls.filter((call) => call.name === 'arc')).toHaveLength(1);
    const fills = calls.filter((call) => call.name === 'fill');
    expect(fills).toHaveLength(3);
    expect(fills.filter((call) => call.args[0] instanceof SkiaPath2D)).toHaveLength(2);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#00ff00' });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#ff0000' });
  });
});

describe('GeoJSON batching cache', () => {
  test('reuses the cached plan for inline featureStyle functions with unchanged results', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [polygonFeature('a', [0, 0, 1, 1]), polygonFeature('b', [2, 2, 3, 3])],
    };
    const { frame, calls } = makeFrame();
    withPath2D(() => {
      frame.geo(data, { fill: '#00ff00', featureStyle: () => undefined });
      frame.geo(data, { fill: '#00ff00', featureStyle: () => undefined });
    });
    const fills = calls.filter((call) => call.name === 'fill');
    expect(fills).toHaveLength(2);
    expect(fills[0]!.args[0]).toBe(fills[1]!.args[0]);
    withPath2D(() => {
      frame.geo(data, {
        fill: '#00ff00',
        featureStyle: (feature) => (feature.id === 'a' ? { fill: '#ff0000' } : undefined),
      });
    });
    const nextFills = calls.filter((call) => call.name === 'fill');
    expect(nextFills).toHaveLength(4);
    expect(nextFills[2]!.args[0]).not.toBe(fills[0]!.args[0]);
  });
});

describe('f.osm caching', () => {
  test('returns the validated FeatureCollection object and reuses layer paths', () => {
    const data = osmData();
    expect(asGeoJSON(data)).toBe(data);
    const { frame, calls } = makeFrame();
    withPath2D(() => {
      frame.osm(data, { variant: 'light' });
      frame.osm(data, { variant: 'light' });
    });
    const fills = calls.filter((call) => call.name === 'fill');
    const strokes = calls.filter((call) => call.name === 'stroke');
    expect(fills).toHaveLength(2);
    expect(strokes).toHaveLength(2);
    expect(fills[0]!.args[0]).toBe(fills[1]!.args[0]);
    expect(strokes[0]!.args[0]).toBe(strokes[1]!.args[0]);
  });
});

describe('GeoJSON viewport culling', () => {
  test('skips features outside the visible viewport by default', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [polygonFeature('near', [0, 0, 1, 1]), polygonFeature('far', [50, 50, 51, 51])],
    };
    const { frame, calls } = makeFrame();
    withPath2D(() => {
      frame.geo(data, { fill: '#ff0000', alpha: 0.5 });
    });
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(1);
    calls.length = 0;
    withPath2D(() => {
      frame.geo(data, { fill: '#ff0000', alpha: 0.5, cull: false });
    });
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(2);
  });
});

describe('GeoJSON culling margins and rotation', () => {
  test('keeps edge features when stroke margin reaches the viewport', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [polygonFeature('edge', [184.8, -0.01, 184.81, 0.01])],
    };
    const camera = { x: 4096, y: 2048, zoom: 1, rotation: 0 };
    const { frame, calls } = makeFrame(camera);
    withPath2D(() => {
      frame.geo(data, { fill: '#ff0000', stroke: '#000000', lineWidth: 1 });
    });
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(0);
    calls.length = 0;
    withPath2D(() => {
      frame.geo(data, { fill: '#ff0000', stroke: '#000000', lineWidth: 20 });
    });
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(1);
  });

  test('culls correctly under a rotated camera', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [polygonFeature('side', [185.273, -0.005, 185.283, 0.005])],
    };
    const base = { x: 4096, y: 2048, zoom: 1 };
    const flat = makeFrame({ ...base, rotation: 0 });
    withPath2D(() => {
      flat.frame.geo(data, { fill: '#ff0000' });
    });
    expect(flat.calls.filter((call) => call.name === 'fill')).toHaveLength(0);
    const rotated = makeFrame({ ...base, rotation: Math.PI / 4 });
    withPath2D(() => {
      rotated.frame.geo(data, { fill: '#ff0000' });
    });
    expect(rotated.calls.filter((call) => call.name === 'fill')).toHaveLength(1);
  });
});

describe('GeoJSON culling cache and rotation', () => {
  test('rebuilds cached paths when the visible region changes', () => {
    const data: GeoJSON = {
      type: 'FeatureCollection',
      features: [polygonFeature('near', [0, 0, 1, 1]), polygonFeature('far', [50, 50, 51, 51])],
    };
    const { frame, calls } = makeFrame();
    withPath2D(() => {
      frame.geo(data, { fill: '#ff0000' });
      frame.camera = {
        x: lonLatToWorld([50.5, 50.5])[0],
        y: lonLatToWorld([50.5, 50.5])[1],
        zoom: 1,
        rotation: 0,
      };
      frame.geo(data, { fill: '#ff0000' });
    });
    const fills = calls.filter((call) => call.name === 'fill');
    expect(fills).toHaveLength(2);
    expect(fills[0]!.args[0]).not.toBe(fills[1]!.args[0]);
  });
});

describe('GeoJSON culling parity', () => {
  test('culled output matches drawing only the visible features', () => {
    const near = polygonFeature('near', [0, 0, 1, 1]);
    const far = polygonFeature('far', [50, 50, 51, 51]);
    const camera = { x: 2076, y: 2020, zoom: 1, rotation: 0 };
    const render = (features: GeoJSONFeature[]) => {
      const canvas = createCanvas(100, 100);
      const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
      drawGeoJSON(
        new Frame(ctx, { width: 100, height: 100, time: 0, camera }),
        { type: 'FeatureCollection', features },
        { fill: '#ff0000' },
      );
      return Array.from(ctx.getImageData(0, 0, 100, 100).data);
    };
    expect(render([near, far])).toEqual(render([near]));
  });
});

describe('GeoJSON zoom LOD', () => {
  test('skips tiny features below the layer screen-size threshold', () => {
    const building = polygonFeature('tiny', [0, 0, 0.0001, 0.0001]);
    building.properties = { layer: 'building' };
    const data: GeoJSON = { type: 'FeatureCollection', features: [building] };
    const center = lonLatToWorld([0.00005, 0.00005]);
    const { frame, calls } = makeFrame({ x: center[0], y: center[1], zoom: 1000, rotation: 0 });
    const lod = { layerMinSize: { building: 5 } };
    withPath2D(() => {
      frame.geo(data, { fill: '#ff0000', lod });
    });
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(0);
    frame.camera = { ...frame.camera, zoom: 10000 };
    withPath2D(() => {
      frame.geo(data, { fill: '#ff0000', lod });
    });
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(1);
  });
});

describe('GeoJSON zoom LOD size and points', () => {
  test('minFeatureSize drops small shapes but never points', () => {
    const tiny = polygonFeature('tiny', [0, 0, 0.0001, 0.0001]);
    const point: GeoJSONFeature = {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: [0.00005, 0.00005] },
    };
    const data: GeoJSON = { type: 'FeatureCollection', features: [tiny, point] };
    const center = lonLatToWorld([0.00005, 0.00005]);
    const { frame, calls } = makeFrame({ x: center[0], y: center[1], zoom: 1, rotation: 0 });
    withPath2D(() => {
      frame.geo(data, { fill: '#ff0000', lod: { minFeatureSize: 50 } });
    });
    expect(calls.filter((call) => call.name === 'arc')).toHaveLength(1);
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(1);
  });
});

describe('GeoJSON zoom LOD layer ranges', () => {
  test('layer zoom ranges hide layers outside their range', () => {
    const line = lineFeature('road', [0, 0], [1, 0]);
    line.properties = { layer: 'road_minor' };
    const data: GeoJSON = { type: 'FeatureCollection', features: [line] };
    const center = lonLatToWorld([0.5, 0]);
    const { frame, calls } = makeFrame({ x: center[0], y: center[1], zoom: 1, rotation: 0 });
    const lod = { layerZooms: { road_minor: { minZoom: 10, maxZoom: 100 } } };
    const draw = (zoom: number) => {
      frame.camera = { ...frame.camera, zoom };
      withPath2D(() => {
        frame.geo(data, { stroke: '#000000', lineWidth: 4, lod });
      });
    };
    draw(1);
    expect(calls.filter((call) => call.name === 'stroke')).toHaveLength(0);
    draw(20);
    expect(calls.filter((call) => call.name === 'stroke')).toHaveLength(1);
    draw(200);
    expect(calls.filter((call) => call.name === 'stroke')).toHaveLength(1);
  });

  test('LOD changes invalidate the cached visible paths', () => {
    const building = polygonFeature('tiny', [0, 0, 0.0001, 0.0001]);
    building.properties = { layer: 'building' };
    const data: GeoJSON = { type: 'FeatureCollection', features: [building] };
    const center = lonLatToWorld([0.00005, 0.00005]);
    const { frame, calls } = makeFrame({ x: center[0], y: center[1], zoom: 1000, rotation: 0 });
    withPath2D(() => {
      frame.geo(data, { fill: '#ff0000', lod: { layerMinSize: { building: 5 } } });
      frame.geo(data, { fill: '#ff0000' });
    });
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(1);
  });
});
