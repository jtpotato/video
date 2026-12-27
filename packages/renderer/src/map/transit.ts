/** @layout Rail tracks, stations, and animated trains along lon/lat paths */

import type { Easing } from '../core/animation.ts';
import type { Camera, Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { TimeRef } from '../core/scene.ts';
import type { TextStyle } from '../draw/text.ts';
import { cumulativeLengths, sampleAtLength, samplePath, trimPolyline } from './path.ts';
import { type LonLat, lonLatToWorld } from './projection.ts';

/** Project a lon/lat path to screen pixels. */
function projectPath(points: LonLat[], frame: Frame, camera: Camera): Vec2[] {
  return points.map((location) => frame.toScreen(lonLatToWorld(location), camera));
}

function locationToScreen(location: LonLat, frame: Frame, camera: Camera): Vec2 {
  return frame.toScreen(lonLatToWorld(location), camera);
}

/** Offset a polyline sideways by `offset` screen pixels along its vertex normals. */
function offsetPolyline(points: Vec2[], offset: number): Vec2[] {
  return points.map((point, i) => {
    const before = points[Math.max(0, i - 1)]!;
    const after = points[Math.min(points.length - 1, i + 1)]!;
    const angle = Math.atan2(after[1] - before[1], after[0] - before[0]);
    return [point[0] - Math.sin(angle) * offset, point[1] + Math.cos(angle) * offset];
  });
}

function drawTies(frame: Frame, points: Vec2[], color: string, options: TrackOptions): void {
  const { lengths, total } = cumulativeLengths(points);
  const step = Math.max(4, options.tieSpacing ?? 22);
  const half = (options.width ?? 12) * 0.5 + 5;
  for (let distance = step * 0.5; distance < total; distance += step) {
    const sample = sampleAtLength(points, lengths, distance);
    if (!sample) {
      continue;
    }
    const nx = -Math.sin(sample.angle) * half;
    const ny = Math.cos(sample.angle) * half;
    frame.line([sample.at[0] - nx, sample.at[1] - ny], [sample.at[0] + nx, sample.at[1] + ny], {
      stroke: color,
      lineWidth: 3,
      alpha: 0.55,
    });
  }
}

export interface TrackOptions {
  /** Ordered lon/lat waypoints along the rail line. */
  points: LonLat[];
  camera?: Camera;
  color?: string;
  /** Distance between the two rails in screen pixels (default 12). */
  width?: number;
  /** Draw cross-ties between the rails (default true). */
  ties?: boolean;
  /** Screen-pixel spacing between ties (default 22). */
  tieSpacing?: number;
  /** Fraction of the track to reveal, 0..1 (default 1). */
  progress?: number;
  alpha?: number;
  /** Soft glow behind the rails (default true). */
  glow?: boolean;
}

/** Draw a screen-space-width rail track along a lon/lat path; returns visible points. */
export function drawTrack(frame: Frame, options: TrackOptions): Vec2[] {
  const camera = options.camera ?? frame.camera;
  const visible = trimPolyline(projectPath(options.points, frame, camera), options.progress ?? 1);
  if (visible.length < 2) {
    return visible;
  }
  const color = options.color ?? frame.theme.border;
  const gauge = options.width ?? 12;
  frame.withAlpha(options.alpha ?? 1, () => {
    if (options.glow !== false) {
      frame.polyline(visible, {
        stroke: color,
        lineWidth: gauge + 10,
        alpha: 0.14,
        shadowColor: color,
        shadowBlur: 14,
      });
    }
    if (options.ties !== false) {
      drawTies(frame, visible, color, options);
    }
    for (const side of [-1, 1]) {
      frame.polyline(offsetPolyline(visible, side * gauge * 0.5), {
        stroke: color,
        lineWidth: 2.5,
        alpha: 0.95,
      });
    }
  });
  return visible;
}

function drawCodeBadge(frame: Frame, [x, y]: Vec2, options: StationOptions, color: string): void {
  const radius = options.radius ?? options.size ?? 13;
  const cx = x + radius + 34;
  const cy = y - radius - 6;
  frame.roundedRect([cx - 24, cy - 13, 48, 26], 8, { fill: color });
  frame.text(options.code!, cx, cy, { fontSize: 15, weight: 700, color: frame.theme.background });
}

function drawStationLabel(frame: Frame, [x, y]: Vec2, options: StationOptions): void {
  const [ox, oy] = options.labelOffset ?? [0, -46];
  frame.text(options.label!, x + ox, y + oy, {
    fontSize: frame.theme.fontSize.label,
    color: frame.theme.foreground,
    strokeColor: frame.theme.background,
    strokeWidth: 6,
    ...options.labelStyle,
  });
}

export interface StationOptions {
  location: LonLat;
  camera?: Camera;
  label?: string;
  /** Small line/station code badge, e.g. "408". */
  code?: string;
  color?: string;
  /** Core radius in screen pixels (default 13). */
  radius?: number;
  /** Shorter alias for `radius`. */
  size?: number;
  alpha?: number;
  /** 0..1 expanding ring progress, e.g. `f.pulse(1.8)`. */
  pulse?: number;
  labelOffset?: Vec2;
  labelStyle?: TextStyle;
}

/** Draw a transit station badge with optional pulse ring, code badge, and label. */
export function drawStation(frame: Frame, options: StationOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const at = locationToScreen(options.location, frame, camera);
  const color = options.color ?? frame.theme.accent;
  const radius = options.radius ?? options.size ?? 13;
  frame.withAlpha(options.alpha ?? 1, () => {
    if (options.pulse !== undefined) {
      const p = Math.max(0, Math.min(1, options.pulse));
      frame.circle(at, radius + p * 54, {
        stroke: color,
        lineWidth: 3 * (1 - p) + 1,
        alpha: (1 - p) * 0.75,
      });
    }
    frame.circle(at, radius * 1.9, { fill: color, alpha: 0.2 });
    frame.circle(at, radius, {
      fill: frame.theme.background,
      stroke: color,
      lineWidth: 4,
      shadowColor: color,
      shadowBlur: 16,
    });
    frame.circle(at, radius * 0.34, { fill: frame.theme.foreground });
    if (options.code) {
      drawCodeBadge(frame, at, options, color);
    }
    if (options.label) {
      drawStationLabel(frame, at, options);
    }
  });
  return at;
}

interface TrainBody {
  length: number;
  width: number;
  cars: number;
  color: string;
  glow: number;
}

function drawTrainBody(frame: Frame, body: TrainBody): void {
  const { length, width, cars, color, glow } = body;
  const halfL = length / 2;
  const halfW = width / 2;
  frame.roundedRect([-halfL, -halfW, length, width], width * 0.28, {
    fill: color,
    stroke: frame.theme.foreground,
    lineWidth: 2.5,
    shadowColor: color,
    shadowBlur: glow,
  });
  frame.roundedRect([-halfL + 8, -halfW + 5, length - 16, width - 10], width * 0.16, {
    fill: frame.theme.background,
    alpha: 0.62,
  });
  for (let i = 1; i < cars; i++) {
    const x = -halfL + (length * i) / cars;
    frame.line([x, -halfW + 2], [x, halfW - 2], {
      stroke: frame.theme.background,
      lineWidth: 3,
      alpha: 0.8,
    });
  }
  frame.roundedRect([halfL - 16, -halfW + 5, 9, width - 10], 3, {
    fill: frame.theme.foreground,
    alpha: 0.9,
  });
  frame.circle([halfL - 4, -halfW + 7], 3, { fill: '#fff6c8' });
  frame.circle([halfL - 4, halfW - 7], 3, { fill: '#fff6c8' });
}

export interface TrainOptions {
  /** Ordered lon/lat waypoints the train travels along. */
  points: LonLat[];
  camera?: Camera;
  /** Distance fraction along the path, 0..1. */
  progress: number;
  color?: string;
  /** Train length in screen pixels (default 96). */
  length?: number;
  /** Train width in screen pixels (default 32). */
  width?: number;
  /** Number of cars (default 2). */
  cars?: number;
  alpha?: number;
  /** Body glow radius in screen pixels (default 18). */
  glow?: number;
}

function resolveTrainBody(frame: Frame, options: TrainOptions): TrainBody {
  return {
    length: options.length ?? 96,
    width: options.width ?? 32,
    cars: Math.max(1, options.cars ?? 2),
    color: options.color ?? frame.theme.accent,
    glow: options.glow ?? 18,
  };
}

/** Draw a top-down train oriented along a lon/lat path; returns its screen position. */
export function drawTrain(frame: Frame, options: TrainOptions): Vec2 | undefined {
  const camera = options.camera ?? frame.camera;
  const sample = samplePath(projectPath(options.points, frame, camera), options.progress);
  if (!sample) {
    return undefined;
  }
  const body = resolveTrainBody(frame, options);
  frame.withAlpha(options.alpha ?? 1, () => {
    const { ctx } = frame;
    ctx.save();
    ctx.translate(sample.at[0], sample.at[1]);
    ctx.rotate(sample.angle);
    drawTrainBody(frame, body);
    ctx.restore();
  });
  return sample.at;
}

export interface ArrivalOptions {
  /** Ordered lon/lat waypoints from the approach to the station (last point). */
  points: LonLat[];
  /** Time when the train starts moving (seconds or a marker name). */
  start: TimeRef;
  /** Travel duration in seconds. */
  duration: number;
  ease?: Easing;
  camera?: Camera;
  label?: string;
  code?: string;
  /** Pulse period in seconds after arrival; 0 disables (default 1.8). */
  arrivalPulse?: number;
  alpha?: number;
  track?: Omit<TrackOptions, 'points' | 'camera' | 'progress'>;
  train?: Omit<TrainOptions, 'points' | 'camera' | 'progress'>;
  station?: Omit<StationOptions, 'location' | 'camera' | 'label' | 'code' | 'pulse'>;
}

function alphaScale(base: number | undefined, parent = 1): number {
  return (base ?? 1) * parent;
}

function arrivalPulse(frame: Frame, period: number, progress: number): number | undefined {
  return progress >= 1 && period > 0 ? frame.pulse(period) : undefined;
}

/** One-call transit arrival: track + station + train pulling in from the start of the path. */
export function drawArrival(frame: Frame, options: ArrivalOptions): Vec2 {
  const station = options.points[options.points.length - 1];
  if (!station) {
    throw new Error('Arrival requires at least one track point');
  }
  const progress = frame.tween(options.start, options.duration, options.ease);
  const alpha = alphaScale(options.alpha);
  const track = options.track ?? {};
  const train = options.train ?? {};
  const stop = options.station ?? {};
  drawTrack(frame, {
    ...track,
    points: options.points,
    camera: options.camera,
    alpha: alphaScale(track.alpha, alpha),
  });
  const at = drawStation(frame, {
    ...stop,
    location: station,
    camera: options.camera,
    label: options.label,
    code: options.code,
    pulse: arrivalPulse(frame, options.arrivalPulse ?? 1.8, progress),
    alpha: alphaScale(stop.alpha, alpha),
  });
  drawTrain(frame, {
    ...train,
    points: options.points,
    camera: options.camera,
    progress,
    alpha: alphaScale(train.alpha, alpha),
  });
  return at;
}
