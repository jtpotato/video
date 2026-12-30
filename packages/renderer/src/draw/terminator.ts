/** @layout Solar terminator math and globe night-side overlay */

import type { Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import type { LonLat } from '../map/projection.ts';
import {
  type CapBand,
  fillCap,
  type GlobeView,
  type GlobeViewOptions,
  resolveGlobeView,
  viewToScreen,
  viewVector,
  visibleRuns,
} from './globe.ts';

const DEG = Math.PI / 180;
const MS_PER_DAY = 86400000;
const CIRCLE_STEPS = 96;
const BAND_COUNT = 4;
const BAND_ALPHA = 0.32;

export function solarDeclination(day: number): number {
  return -23.44 * Math.cos(DEG * (360 / 365) * (day + 10));
}

export function equationOfTime(day: number): number {
  const b = DEG * (360 / 365) * (day - 81);
  return 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
}

function dayOfYear(date: Date): number {
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  return 1 + (date.getTime() - start) / MS_PER_DAY;
}

function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function subsolarPoint(date: Date): LonLat {
  const day = dayOfYear(date);
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const lon = 15 * (12 - hours - equationOfTime(day) / 60);
  return [wrapLon(lon), solarDeclination(day)];
}

export function terminatorDate(at: string, time: number, speed: number): Date {
  return new Date(Date.parse(at) + time * 1000 * speed);
}

function nightBands(softness: number, color: string): CapBand[] {
  if (softness <= 0) {
    return [{ altitude: 0, alpha: 1, color }];
  }
  const bands: CapBand[] = [];
  for (let index = 0; index < BAND_COUNT; index++) {
    bands.push({
      altitude: -(softness * index) / (BAND_COUNT - 1),
      alpha: BAND_ALPHA,
      color,
    });
  }
  return bands;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length < 1e-9 ? [1, 0, 0] : [v[0] / length, v[1] / length, v[2] / length];
}

function terminatorCircle(dir: Vec3): Vec3[] {
  const axis: Vec3 = Math.abs(dir[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = normalize(cross(dir, axis));
  const v = cross(dir, u);
  const points: Vec3[] = [];
  for (let index = 0; index < CIRCLE_STEPS; index++) {
    const angle = (index / CIRCLE_STEPS) * Math.PI * 2;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    points.push([u[0] * cosA + v[0] * sinA, u[1] * cosA + v[1] * sinA, u[2] * cosA + v[2] * sinA]);
  }
  return points;
}

function drawSunriseLine(frame: Frame, view: GlobeView, dir: Vec3, color: string): void {
  const { ctx } = frame;
  const circle = terminatorCircle(dir);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  for (const run of visibleRuns(circle)) {
    ctx.beginPath();
    run.forEach((index, position) => {
      const [x, y] = viewToScreen(circle[index]!, view);
      if (position === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
  }
  ctx.restore();
}

export interface TerminatorDrawOptions extends GlobeViewOptions {
  at: string;
  speed?: number;
  night?: string;
  day?: string;
  line?: string | false;
  lineWidth?: number;
  softness?: number;
}

function clipToDisc(ctx: CanvasRenderingContext2D, view: GlobeView): void {
  ctx.beginPath();
  ctx.arc(view.position[0], view.position[1], view.radius, 0, Math.PI * 2);
  ctx.clip();
}

export function drawTerminator(frame: Frame, options: TerminatorDrawOptions): void {
  const view = resolveGlobeView(frame, options);
  const date = terminatorDate(options.at, frame.time, options.speed ?? 3600);
  const sun = subsolarPoint(date);
  const dir = viewVector(sun[0], sun[1], view.center);
  const { ctx } = frame;
  ctx.save();
  clipToDisc(ctx, view);
  if (options.day !== undefined) {
    fillCap(frame, view, [-dir[0], -dir[1], -dir[2]], {
      altitude: 0,
      alpha: 1,
      color: options.day,
    });
  }
  const night = options.night ?? 'rgba(2, 6, 18, 0.72)';
  for (const band of nightBands(options.softness ?? 6, night)) {
    fillCap(frame, view, dir, band);
  }
  ctx.restore();
  if (options.line !== false) {
    drawSunriseLine(frame, view, dir, options.line ?? 'rgba(244, 247, 255, 0.35)');
  }
}
