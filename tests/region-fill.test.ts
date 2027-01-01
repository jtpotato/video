/** @layout Region fill reveal test: progress zero draws nothing, full covers, wipe grows from centroid */

import { describe, expect, test } from 'bun:test';

import {
  drawRegionFill,
  type Frame,
  Frame as RenderFrame,
  type GeoJSONFeature,
  type LonLat,
  lonLatToWorld,
} from '@video/renderer';
import { createMockContext, type RecordedCall } from '@video/renderer/testing';

const SQUARE: GeoJSONFeature = {
  type: 'Feature',
  properties: { team: 'red' },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
        [-1, -1],
      ],
    ],
  },
};

const COLOURS = { red: '#e2434b' };
const CENTRE: LonLat = [0, 0];

function makeFrame(): { frame: Frame; calls: RecordedCall[] } {
  const mock = createMockContext();
  const [x, y] = lonLatToWorld(CENTRE);
  const frame = new RenderFrame(mock.ctx, {
    width: 1000,
    height: 800,
    time: 0,
    camera: { x, y, zoom: 100, rotation: 0 },
  });
  return { frame, calls: mock.calls };
}

function paintCalls(calls: readonly RecordedCall[]): RecordedCall[] {
  return calls.filter((call) => call.name === 'fill' || call.name === 'stroke');
}

function clipArc(calls: readonly RecordedCall[]): RecordedCall | undefined {
  const clipIndex = calls.findIndex((call) => call.name === 'clip');
  if (clipIndex < 0) {
    return undefined;
  }
  for (let i = clipIndex - 1; i >= 0; i--) {
    if (calls[i]!.name === 'arc') {
      return calls[i];
    }
  }
  return undefined;
}

describe('drawRegionFill', () => {
  test('progress 0 draws nothing', () => {
    const { frame, calls } = makeFrame();
    drawRegionFill(frame, SQUARE, { progress: 0, colours: COLOURS, ease: (t) => t });
    expect(paintCalls(calls)).toEqual([]);
    expect(clipArc(calls)).toBeUndefined();
  });

  test('progress 1 fills and borders the polygon without clipping', () => {
    const { frame, calls } = makeFrame();
    drawRegionFill(frame, SQUARE, { progress: 1, colours: COLOURS });
    expect(paintCalls(calls).length).toBeGreaterThan(0);
    expect(clipArc(calls)).toBeUndefined();
  });

  test('wipe grows from the polygon centroid screen point', () => {
    const quarter = makeFrame();
    drawRegionFill(quarter.frame, SQUARE, { progress: 0.25, colours: COLOURS, ease: (t) => t });
    const half = makeFrame();
    drawRegionFill(half.frame, SQUARE, { progress: 0.5, colours: COLOURS, ease: (t) => t });
    const quarterArc = clipArc(quarter.calls);
    const halfArc = clipArc(half.calls);
    expect(quarterArc).toBeDefined();
    expect(halfArc).toBeDefined();
    const [qx, qy, qr] = quarterArc!.args as [number, number, number];
    const [hx, hy, hr] = halfArc!.args as [number, number, number];
    expect(qx).toBeCloseTo(500, 5);
    expect(qy).toBeCloseTo(400, 5);
    expect(hx).toBeCloseTo(500, 5);
    expect(hy).toBeCloseTo(400, 5);
    expect(qr).toBeGreaterThan(0);
    expect(hr).toBeGreaterThan(qr);
  });
});
