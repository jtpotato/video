import { describe, expect, test } from 'bun:test';

import {
  drawCallout,
  drawMarker,
  drawPeakMarker,
  drawPin,
  drawRoute,
  Frame,
  lightPrintTheme,
  locationToScreen,
  type LonLat,
  pixelsPerMetre,
  pointAlongRoute,
  type Vec2,
  WORLD_SIZE,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1920, height: 1080 };
const camera = { x: 960, y: 540, zoom: 2, rotation: 0 };
const route: LonLat[] = [
  [0, 0],
  [10, 0],
  [20, 0],
];

function makeFrame(
  time = 0,
  cam = camera,
): {
  frame: Frame;
  calls: { name: string; args: unknown[] }[];
  writes: { name: string; value: unknown }[];
} {
  const { ctx, calls, writes } = createMockCtx();
  return { frame: new Frame(ctx, { ...viewport, time, camera: cam }), calls, writes };
}

function pinHeight(calls: { name: string; args: unknown[] }[]): number {
  const tip = calls.find((c) => c.name === 'moveTo')!.args as Vec2;
  const head = calls.find((c) => c.name === 'arc')!.args as number[];
  return tip[1] - (head[1]! - head[2]!);
}

describe('pointAlongRoute', () => {
  test('handles empty, single and boundary progress', () => {
    expect(pointAlongRoute([], 0.5)).toEqual([0, 0]);
    expect(pointAlongRoute([[1, 2]], 0.5)).toEqual([1, 2]);
    expect(pointAlongRoute(route, 0)).toEqual(route[0]!);
    expect(pointAlongRoute(route, 1)).toEqual(route[2]!);
  });

  test('interpolates by projected distance', () => {
    const mid = pointAlongRoute(route, 0.5);
    expect(mid[0]).toBeCloseTo(10, 6);
    expect(mid[1]).toBeCloseTo(0, 6);
  });
});

describe('screen-space overlays', () => {
  test('locationToScreen and drawMarker use the camera', () => {
    const { frame, calls } = makeFrame();
    const expected = locationToScreen([0, 0], frame, camera);
    expect(expected[0]).toBeCloseTo(
      viewport.width / 2 + (WORLD_SIZE / 2 - camera.x) * camera.zoom,
      8,
    );
    expect(drawMarker(frame, { location: [0, 0], label: 'Origin' })).toEqual(expected);
    expect(calls.filter((c) => c.name === 'arc').length).toBe(2); // glow + core
    expect(calls.filter((c) => c.name === 'fillText').length).toBe(1);
    calls.length = 0;
    drawMarker(frame, { location: [0, 0], pulse: 0.5 });
    expect(calls.filter((c) => c.name === 'arc').length).toBe(3); // pulse ring, glow + core
  });

  test('drawMarker glow is opt-out', () => {
    const { frame, writes } = makeFrame();
    drawMarker(frame, { location: [0, 0], glow: false });
    expect(writes.some((w) => w.name === 'shadowBlur' && (w.value as number) > 0)).toBe(false);
  });

  test('drawRoute draws nothing at progress 0 and glow, line and head at progress 1', () => {
    const early = makeFrame();
    drawRoute(early.frame, { points: route, progress: 0 });
    expect(early.calls.filter((c) => c.name === 'stroke')).toHaveLength(0);

    const full = makeFrame();
    drawRoute(full.frame, { points: route, progress: 1, head: true });
    expect(full.calls.filter((c) => c.name === 'stroke')).toHaveLength(3);
    expect(full.calls.filter((c) => c.name === 'arc')).toHaveLength(1);
  });

  test('drawCallout sizes box from measured text and connects leader line', () => {
    const { frame, calls } = makeFrame();
    drawCallout(frame, { at: [500, 400], text: 'Hello', offset: [0, -100] });
    expect(calls.some((c) => c.name === 'lineTo' && c.args[0] === 500)).toBe(true);
    expect(calls.some((c) => c.name === 'quadraticCurveTo')).toBe(true);
    expect(calls.filter((c) => c.name === 'fillText')).toHaveLength(1);
  });
});

describe('marker and pin labels', () => {
  test('marker string label is placed automatically above the marker', () => {
    const { frame, calls } = makeFrame();
    const at = drawMarker(frame, { location: [0, 0], label: 'Origin' });
    const scale = frame.mapScale;
    const call = calls.find((c) => c.name === 'fillText' && c.args[0] === 'Origin')!;
    expect(call.args[1]).toBeCloseTo(at[0], 6);
    expect(call.args[2]).toBeCloseTo(at[1] - 10 * scale - 12 - (26 * scale) / 2, 6);
  });
});

describe('marker label offsets', () => {
  test('marker labelOffset is screen pixels by default and labelSpace map scales', () => {
    const { frame, calls } = makeFrame();
    const at = drawMarker(frame, {
      location: [0, 0],
      label: 'Origin',
      labelOffset: [15, -40],
    });
    const call = calls.find((c) => c.name === 'fillText' && c.args[0] === 'Origin')!;
    expect(call.args[1]).toBeCloseTo(at[0] + 15, 6);
    expect(call.args[2]).toBeCloseTo(at[1] - 40, 6);

    const map = makeFrame();
    const mapAt = drawMarker(map.frame, {
      location: [0, 0],
      label: 'Origin',
      labelOffset: [15, -40],
      labelSpace: 'map',
    });
    const mapCall = map.calls.find((c) => c.name === 'fillText' && c.args[0] === 'Origin')!;
    const scale = map.frame.mapScale;
    expect(mapCall.args[1]).toBeCloseTo(mapAt[0] + 15 * scale, 6);
    expect(mapCall.args[2]).toBeCloseTo(mapAt[1] - 40 * scale, 6);
  });
});

describe('marker fill alias', () => {
  test('marker fill alias loses to canonical color', () => {
    const fillOnly = makeFrame();
    drawMarker(fillOnly.frame, { location: [0, 0], fill: '#00ff00' });
    expect(fillOnly.writes).toContainEqual({ name: 'fillStyle', value: '#00ff00' });
    const both = makeFrame();
    drawMarker(both.frame, { location: [0, 0], color: '#ff0000', fill: '#00ff00' });
    expect(both.writes).toContainEqual({ name: 'fillStyle', value: '#ff0000' });
    expect(both.writes).not.toContainEqual({ name: 'fillStyle', value: '#00ff00' });
  });
});

describe('marker and pin plates', () => {
  test('accept PlaceLabel plates auto-placed above the symbol', () => {
    const centered = { x: 2048, y: 2048, zoom: 480, rotation: 0 };
    const marker = makeFrame(0, centered);
    const markerAt = drawMarker(marker.frame, {
      location: [0, 0],
      label: { primary: 'Seoul' },
    });
    const markerScale = marker.frame.mapScale;
    const markerArgs = marker.calls.find((c) => c.name === 'fillRect')!.args as number[];
    expect(markerArgs[1]! + markerArgs[3]!).toBeCloseTo(markerAt[1] - 10 * markerScale - 12, 5);
    expect(markerArgs[3]!).toBeCloseTo(72 * markerScale, 5);

    const pin = makeFrame(0, centered);
    const pinAt = drawPin(pin.frame, {
      location: [0, 0],
      size: 80,
      label: { primary: 'Seoul' },
    });
    const pinArgs = pin.calls.find((c) => c.name === 'fillRect')!.args as number[];
    expect(pinArgs[1]! + pinArgs[3]!).toBeCloseTo(pinAt[1] - 80 - 12, 5);
    expect(pinArgs[3]!).toBeCloseTo(72, 5);
  });
});

describe('pin label placement', () => {
  test('pin label is constant screen size and auto-placed above the pin head', () => {
    const { frame, calls } = makeFrame();
    const at = drawPin(frame, { location: [0, 0], label: 'Pin', size: 80 });
    const call = calls.find((c) => c.name === 'fillText' && c.args[0] === 'Pin')!;
    expect(call.args[1]).toBeCloseTo(at[0], 6);
    expect(call.args[2]).toBeCloseTo(at[1] - 80 - 12 - 13, 6);

    const zoomed = makeFrame(0, { ...camera, zoom: 4000 });
    drawPin(zoomed.frame, { location: [0, 0], label: 'Pin', size: 80 });
    expect(zoomed.writes).toContainEqual({
      name: 'font',
      value: '500 26px "Noto Sans", "Noto Sans KR", sans-serif',
    });
    expect(zoomed.writes).toContainEqual({ name: 'lineWidth', value: 6 });
  });
});

describe('peakMarker', () => {
  test('draws a white circle with an ink triangle at a screen point', () => {
    const { ctx, calls, writes } = createMockCtx();
    const frame = new Frame(ctx, { ...viewport, time: 0, theme: lightPrintTheme });
    drawPeakMarker(frame, [100, 100]);
    const arc = calls.find((call) => call.name === 'arc')!;
    expect(arc.args.slice(0, 3)).toEqual([100, 100, 12]);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#ffffff' });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#1c2430' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 3.5 });
    const moves = calls.filter((call) => call.name === 'moveTo' || call.name === 'lineTo');
    expect(moves.map((call) => call.args)).toEqual([
      [100, 94],
      [106, 104],
      [94, 104],
    ]);
    expect(calls.some((call) => call.name === 'closePath')).toBe(true);
  });
});

describe('peakMarker options', () => {
  test('supports alpha, radius, and color overrides', () => {
    const { ctx, calls, writes } = createMockCtx();
    const frame = new Frame(ctx, { ...viewport, time: 0 });
    drawPeakMarker(frame, [50, 60], {
      alpha: 0.4,
      radius: 20,
      fill: '#000000',
      color: '#ff0000',
      lineWidth: 2,
    });
    expect(writes).toContainEqual({ name: 'globalAlpha', value: 0.4 });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#000000' });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#ff0000' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 2 });
    const moves = calls.filter((call) => call.name === 'moveTo' || call.name === 'lineTo');
    expect(moves.map((call) => call.args)).toEqual([
      [50, 50],
      [60, 60 + 20 / 3],
      [40, 60 + 20 / 3],
    ]);
  });
});

describe('peakMarker aliases', () => {
  test('size aliases radius and width aliases lineWidth; canonical wins', () => {
    const { ctx, calls, writes } = createMockCtx();
    const frame = new Frame(ctx, { ...viewport, time: 0 });
    drawPeakMarker(frame, [50, 60], { size: 18, width: 5 });
    const arc = calls.find((call) => call.name === 'arc')!;
    expect(arc.args[2]).toBe(18);
    expect(writes).toContainEqual({ name: 'lineWidth', value: 5 });
    const canonical = makeFrame();
    drawPeakMarker(canonical.frame, [50, 60], {
      radius: 20,
      size: 10,
      lineWidth: 2,
      width: 9,
    });
    expect(canonical.calls.find((call) => call.name === 'arc')!.args[2]).toBe(20);
    expect(canonical.writes).toContainEqual({ name: 'lineWidth', value: 2 });
  });
});

describe('pin', () => {
  test('drawPin anchors at the projected location and draws body, hole, pulse and label', () => {
    const { frame, calls, writes } = makeFrame();
    const at = drawPin(frame, { location: [0, 0], label: 'Pin', pulse: 0.5 });
    expect(at).toEqual(locationToScreen([0, 0], frame, camera));
    expect(calls.filter((c) => c.name === 'bezierCurveTo')).toHaveLength(2);
    expect(calls.filter((c) => c.name === 'arc')).toHaveLength(3); // pulse, head, hole
    expect(calls.filter((c) => c.name === 'fillText')).toHaveLength(1);
    expect(writes.some((w) => w.name === 'shadowBlur' && (w.value as number) > 0)).toBe(true);
  });

  test('metres scales pin height with camera zoom', () => {
    const near = makeFrame(0, { ...camera, zoom: 4 });
    drawPin(near.frame, { location: [0, 0], metres: 100 });
    const far = makeFrame(0, { ...camera, zoom: 2 });
    drawPin(far.frame, { location: [0, 0], metres: 100 });
    const nearHeight = pinHeight(near.calls);
    const farHeight = pinHeight(far.calls);
    expect(farHeight).toBeCloseTo(100 * pixelsPerMetre(camera, 0), 6);
    expect(nearHeight / farHeight).toBeCloseTo(2, 6);
  });

  test('size sets screen height and glow is opt-out', () => {
    const { frame, calls, writes } = makeFrame();
    drawPin(frame, { location: [0, 0], size: 80, glow: false });
    expect(pinHeight(calls)).toBeCloseTo(80, 6);
    expect(writes.some((w) => w.name === 'shadowBlur' && (w.value as number) > 0)).toBe(false);
  });
});

describe('pin styling', () => {
  test('ring and neutral shadow replace the colored glow', () => {
    const { frame, writes } = makeFrame();
    drawPin(frame, {
      location: [0, 0],
      size: 100,
      color: '#e8a33d',
      ring: '#ffffff',
      ringWidth: 5,
      glow: false,
      shadow: { color: 'rgba(28, 36, 48, 0.22)', blur: 14, offsetY: 4 },
    });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#ffffff' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 5 });
    expect(writes).toContainEqual({ name: 'shadowColor', value: 'rgba(28, 36, 48, 0.22)' });
    expect(writes).toContainEqual({ name: 'shadowBlur', value: 14 });
    expect(writes).toContainEqual({ name: 'shadowOffsetY', value: 4 });
    const blurWrites = writes.filter((w) => w.name === 'shadowBlur');
    expect(blurWrites[blurWrites.length - 1]!.value).toBe(0);
  });
});

describe('pin image', () => {
  test('image center-crops an avatar into the pin head and replaces the hole', () => {
    const { frame, calls } = makeFrame();
    const image = { width: 200, height: 100 } as unknown as CanvasImageSource;
    const at = drawPin(frame, { location: [0, 0], size: 100, image });
    expect(at).toEqual(locationToScreen([0, 0], frame, camera));
    const drawImage = calls.find((c) => c.name === 'drawImage');
    expect(drawImage).toBeDefined();
    const args = drawImage!.args as number[];
    expect(args.slice(1, 5)).toEqual([50, 0, 100, 100]);
    const head = calls.find((c) => c.name === 'arc')!.args as number[];
    expect(args[5]! + args[7]! / 2).toBeCloseTo(head[0]!, 6);
    expect(args[6]! + args[8]! / 2).toBeCloseTo(head[1]!, 6);
    expect(args[7]).toBeCloseTo(args[8]!, 6);
    expect(calls.some((c) => c.name === 'clip')).toBe(true);
    expect(calls.filter((c) => c.name === 'arc')).toHaveLength(3); // head, clip, ring
  });

  test('image with zero dimensions falls back to the plain pin hole', () => {
    const { frame, calls } = makeFrame();
    const image = { width: 0, height: 0 } as unknown as CanvasImageSource;
    drawPin(frame, { location: [0, 0], size: 100, image });
    expect(calls.some((c) => c.name === 'drawImage')).toBe(false);
    expect(calls.filter((c) => c.name === 'arc')).toHaveLength(2); // head + hole
  });

  test('avatar ring follows the ring option', () => {
    const { frame, writes } = makeFrame();
    const image = { width: 100, height: 100 } as unknown as CanvasImageSource;
    drawPin(frame, { location: [0, 0], size: 100, color: '#e8a33d', ring: '#ffffff', image });
    const ringWrites = writes.filter((w) => w.name === 'strokeStyle' && w.value === '#ffffff');
    expect(ringWrites.length).toBeGreaterThanOrEqual(2); // pin outline + avatar ring
  });
});
