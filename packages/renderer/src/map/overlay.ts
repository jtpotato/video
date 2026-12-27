/** @layout Routes, markers, and callouts in lon/lat or screen space */

import type { Camera, Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { TextStyle } from '../draw/text.ts';
import { type LonLat, lonLatToWorld } from './projection.ts';

/** Screen-space position of a lon/lat location under `camera`. */
export function locationToScreen(
  location: LonLat,
  frame: Frame,
  camera: Camera = frame.camera,
): Vec2 {
  return frame.toScreen(lonLatToWorld(location), camera);
}

export interface MarkerOptions {
  location: LonLat;
  camera?: Camera;
  label?: string;
  color?: string;
  /** Marker radius in screen pixels (default 10). */
  radius?: number;
  /** Shorter alias for `radius`. */
  size?: number;
  alpha?: number;
  /** 0..1 expanding ring progress, e.g. `pulse(time, 2)`. */
  pulse?: number;
  /** Screen-pixel offset for the label (default [0, -34]). */
  labelOffset?: Vec2;
  labelStyle?: TextStyle;
}

/** Draw a crisp screen-space marker (with optional pulse ring and label). */
export function drawMarker(frame: Frame, options: MarkerOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const [x, y] = locationToScreen(options.location, frame, camera);
  const color = options.color ?? frame.theme.accent;
  const radius = options.radius ?? options.size ?? 10;
  const alpha = options.alpha ?? 1;

  frame.withAlpha(alpha, () => {
    if (options.pulse !== undefined) {
      const p = Math.max(0, Math.min(1, options.pulse));
      frame.circle([x, y], radius + p * 48, {
        stroke: color,
        lineWidth: 3 * (1 - p) + 1,
        alpha: (1 - p) * 0.7,
      });
    }
    frame.circle([x, y], radius * 1.9, { fill: color, alpha: 0.22 });
    frame.circle([x, y], radius, {
      fill: color,
      stroke: frame.theme.foreground,
      lineWidth: 3,
      shadowColor: color,
      shadowBlur: 18,
    });
    if (options.label) {
      const [ox, oy] = options.labelOffset ?? [0, -34];
      frame.text(options.label, x + ox, y + oy, {
        fontSize: frame.theme.fontSize.label,
        color: frame.theme.foreground,
        strokeColor: frame.theme.background,
        strokeWidth: 6,
        ...options.labelStyle,
      });
    }
  });
  return [x, y];
}

export interface RouteOptions {
  /** Ordered lon/lat waypoints. */
  points: LonLat[];
  camera?: Camera;
  /** Fraction of the route to reveal, 0..1 (default 1). */
  progress?: number;
  color?: string;
  /** Stroke width in screen pixels (default 6). */
  width?: number;
  alpha?: number;
  lineDash?: number[];
  /** Draw a glowing dot at the leading edge. */
  head?: boolean;
}

function projectRoute(points: LonLat[], frame: Frame, camera: Camera): Vec2[] {
  return points.map((p) => locationToScreen(p, frame, camera));
}

function cumulativeLengths(points: Vec2[]): { lengths: number[]; total: number } {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]![0] - points[i - 1]![0];
    const dy = points[i]![1] - points[i - 1]![1];
    lengths.push(lengths[i - 1]! + Math.hypot(dx, dy));
  }
  return { lengths, total: lengths[lengths.length - 1] ?? 0 };
}

function fractionBetween(lengths: number[], index: number, target: number): number {
  const segment = lengths[index]! - lengths[index - 1]!;
  return segment > 0 ? (target - lengths[index - 1]!) / segment : 0;
}

function segmentPoint(a: Vec2, b: Vec2, k: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

/** Trim a projected polyline to a fraction of its total length. */
function trimPolyline(points: Vec2[], progress: number): Vec2[] {
  if (points.length < 2 || progress <= 0) {
    return [];
  }
  const { lengths, total } = cumulativeLengths(points);
  if (total <= 0) {
    return [];
  }
  const target = Math.min(1, progress) * total;
  const result: Vec2[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    if (lengths[i]! > target) {
      const k = fractionBetween(lengths, i, target);
      result.push(segmentPoint(points[i - 1]!, points[i]!, k));
      return result;
    }
    result.push(points[i]!);
  }
  return result;
}

/** Interpolate a lon/lat position along a route by distance fraction (0..1). */
export function pointAlongRoute(points: LonLat[], progress: number): LonLat {
  if (points.length === 0) {
    return [0, 0];
  }
  if (points.length === 1 || progress <= 0) {
    return points[0]!;
  }
  const { lengths, total } = cumulativeLengths(points.map((p) => lonLatToWorld(p)));
  const target = Math.min(1, progress) * total;
  for (let i = 1; i < points.length; i++) {
    if (lengths[i]! >= target) {
      const k = fractionBetween(lengths, i, target);
      return segmentPoint(points[i - 1]!, points[i]!, k);
    }
  }
  return points[points.length - 1]!;
}

/** Draw an animated screen-space route between lon/lat waypoints. */
export function drawRoute(frame: Frame, options: RouteOptions): void {
  const camera = options.camera ?? frame.camera;
  const visible = trimPolyline(projectRoute(options.points, frame, camera), options.progress ?? 1);
  if (visible.length < 2) {
    return;
  }
  const color = options.color ?? frame.theme.accent;
  const width = options.width ?? 6;
  const alpha = options.alpha ?? 1;

  frame.withAlpha(alpha, () => {
    frame.polyline(visible, {
      stroke: color,
      lineWidth: width + 8,
      alpha: 0.18,
      shadowColor: color,
      shadowBlur: 20,
    });
    frame.polyline(visible, {
      stroke: color,
      lineWidth: width,
      lineDash: options.lineDash,
    });
    if (options.head) {
      const head = visible[visible.length - 1]!;
      frame.circle(head, width * 1.5, {
        fill: frame.theme.foreground,
        stroke: color,
        lineWidth: 4,
        shadowColor: color,
        shadowBlur: 24,
      });
    }
  });
}

export interface CalloutOptions {
  /** Anchor point in screen pixels. */
  at: Vec2;
  text: string;
  /** Screen-pixel offset of the callout box from the anchor (default [0, -110]). */
  offset?: Vec2;
  color?: string;
  alpha?: number;
  fontSize?: number;
  /** Shorter alias for `fontSize`. */
  size?: number;
}

/** Draw a screen-space label box connected to an anchor with a leader line. */
export function drawCallout(frame: Frame, options: CalloutOptions): void {
  const [ax, ay] = options.at;
  const [ox, oy] = options.offset ?? [0, -110];
  const fontSize = options.fontSize ?? options.size ?? frame.theme.fontSize.label;
  const color = options.color ?? frame.theme.accent;
  const paddingX = 18;
  const paddingY = 12;
  const width = frame.measureText(options.text, { fontSize }) + paddingX * 2;
  const height = fontSize + paddingY * 2;
  const cx = ax + ox;
  const cy = ay + oy;
  const x = cx - width / 2;
  const y = cy - height / 2;

  frame.withAlpha(options.alpha ?? 1, () => {
    frame.line([ax, ay], [cx, oy < 0 ? y + height : y], {
      stroke: color,
      lineWidth: 2,
      alpha: 0.8,
    });
    frame.circle([ax, ay], 4, { fill: color });
    frame.roundedRect({ x, y, width, height }, 10, {
      fill: frame.theme.background,
      stroke: color,
      lineWidth: 2,
      alpha: 0.94,
    });
    frame.text(options.text, cx, cy, {
      fontSize,
      color: frame.theme.foreground,
    });
  });
}
