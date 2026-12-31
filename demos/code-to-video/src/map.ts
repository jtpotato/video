/** @layout Demo: code-to-video — lit basemap, route, city stops, arrival pulse, and map title */

import type { WorldMap } from '@video/data';
import { type Frame, pointAlongRoute, progress, route, worldLayer } from '@video/renderer';

import { drawMapLight, MAP, MONO, palette, PREVIEW, SERIF } from './stage.ts';
import { clamp01, cues, ramp, ROUTE_DUR } from './timeline.ts';

export const ROUTE: [number, number][] = [
  [-0.1276, 51.5072],
  [2.3522, 48.8566],
  [8.5417, 47.3769],
  [12.4964, 41.9028],
];

interface StopSpec {
  name: string;
  at: [number, number];
  delay: number;
  dx: number;
  align: CanvasTextAlign;
}

const STOPS: StopSpec[] = [
  { name: 'London', at: ROUTE[0]!, delay: 0, dx: -20, align: 'right' },
  { name: 'Paris', at: ROUTE[1]!, delay: 0.7, dx: -22, align: 'right' },
  { name: 'Zurich', at: ROUTE[2]!, delay: 1.5, dx: 22, align: 'left' },
  { name: 'Rome', at: ROUTE[3]!, delay: 2.2, dx: 22, align: 'left' },
];

function drawWorld(f: Frame, world: WorldMap): void {
  worldLayer(world, {
    grid: false,
    land: { fill: MAP.land },
    borders: { stroke: MAP.coast, width: 1 },
    alpha: 0.22 + 0.78 * f.tween('map', 1.2),
  })(f);
}

function drawRoute(f: Frame): void {
  route(ROUTE, {
    progress: progress('route', ROUTE_DUR),
    width: 4,
    color: palette.accent,
    head: true,
  }).draw(f);
}

function drawStop(f: Frame, stop: StopSpec, chrome: number): void {
  const appear = clamp01((f.time - cues.route - stop.delay) / 0.25) * chrome;
  if (appear <= 0) {
    return;
  }
  const [x, y] = f.screen(stop.at);
  f.circle([x, y], 8, { fill: palette.paper, stroke: palette.ink, lineWidth: 3, alpha: appear });
  f.text(stop.name, x + stop.dx, y + 1, {
    align: stop.align,
    font: MONO,
    size: 26,
    weight: 600,
    color: palette.paper,
    strokeColor: palette.ink,
    strokeWidth: 6,
    baseline: 'middle',
    alpha: appear,
  });
}

function drawArrival(f: Frame, chrome: number): void {
  const start = cues.route + ROUTE_DUR;
  if (f.time < start || chrome <= 0) {
    return;
  }
  const fade = chrome;
  const [x, y] = f.screen(ROUTE[ROUTE.length - 1]!);
  const phase = ((f.time - start) / 2.2) % 1;
  f.circle([x, y], 14 + phase * 44, {
    stroke: palette.accent,
    width: 2.5,
    alpha: (1 - phase) * 0.55 * fade,
  });
}

function drawPulse(f: Frame, chrome: number): void {
  const p = f.tween('route', ROUTE_DUR);
  if (p <= 0 || p >= 1) {
    drawArrival(f, chrome);
    return;
  }
  const [x, y] = f.screen(pointAlongRoute(ROUTE, p));
  const phase = (f.time * 1.5) % 1;
  f.circle([x, y], 12 + phase * 28, {
    stroke: palette.accent,
    width: 2.5,
    alpha: (1 - phase) * 0.65 * chrome,
  });
}

function drawMapTitle(f: Frame, chrome: number): void {
  const alpha = ramp(f.time, cues.plate, 0.45) * chrome;
  if (alpha <= 0) {
    return;
  }
  const x = PREVIEW.x + 36;
  const y = PREVIEW.y + PREVIEW.h - 60;
  f.withAlpha(alpha, () => {
    f.rect([x, y - 46, 54, 3], palette.accent);
    f.text('London to Rome', x, y, {
      align: 'left',
      font: SERIF,
      size: 64,
      color: palette.paper,
      baseline: 'middle',
    });
  });
}

export function drawMap(f: Frame, world: WorldMap, focus: number, chrome: number): void {
  drawWorld(f, world);
  drawMapLight(f, focus, chrome);
  drawRoute(f);
  for (const stop of STOPS) {
    drawStop(f, stop, chrome);
  }
  drawPulse(f, chrome);
  drawMapTitle(f, chrome);
}
