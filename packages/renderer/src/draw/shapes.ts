/** @layout Canvas2D shape styles and path helpers */

import type { Vec2 } from '../core/camera.ts';

/** Fill, stroke, and shadow options for shapes and paths. */
export interface ShapeStyle {
  /** Fill color (closed shapes). */
  fill?: string;
  /** Stroke color (paths and outlines). */
  stroke?: string;
  /** Shorter alias for `lineWidth`; `lineWidth` wins when both are set. */
  width?: number;
  /** Stroke width in pixels (default 1). */
  lineWidth?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** Dash pattern in pixels. */
  lineDash?: number[];
  /** Line cap style (default `'round'`). */
  lineCap?: CanvasLineCap;
  /** Line join style (default `'round'`). */
  lineJoin?: CanvasLineJoin;
  /** Shadow color (default transparent). */
  shadowColor?: string;
  /** Shadow blur radius in pixels (default 0). */
  shadowBlur?: number;
  /** Shadow horizontal offset in pixels (default 0). */
  shadowOffsetX?: number;
  /** Shadow vertical offset in pixels (default 0). */
  shadowOffsetY?: number;
}

/** A style object or a bare color (fill for closed shapes, stroke for paths). */
export type Shape = string | ShapeStyle;

/**
 * Normalize shorthand styles and the `width` alias into a full `ShapeStyle`.
 *
 * @param style Style object or bare color string.
 * @param kind Whether a bare color fills closed shapes or strokes paths (default `'fill'`).
 */
export function toShapeStyle(style: Shape = {}, kind: 'fill' | 'stroke' = 'fill'): ShapeStyle {
  const base =
    typeof style === 'string' ? (kind === 'fill' ? { fill: style } : { stroke: style }) : style;
  if (base.width === undefined || base.lineWidth !== undefined) {
    return base;
  }
  return { ...base, lineWidth: base.width };
}

function applyStrokeStyle(ctx: CanvasRenderingContext2D, style: ShapeStyle): void {
  ctx.fillStyle = style.fill ?? 'transparent';
  ctx.strokeStyle = style.stroke ?? 'transparent';
  ctx.lineWidth = style.lineWidth ?? style.width ?? 1;
  ctx.lineCap = style.lineCap ?? 'round';
  ctx.lineJoin = style.lineJoin ?? 'round';
  ctx.setLineDash(style.lineDash ?? []);
}

function applyShadowStyle(ctx: CanvasRenderingContext2D, style: ShapeStyle): void {
  ctx.shadowColor = style.shadowColor ?? 'transparent';
  ctx.shadowBlur = style.shadowBlur ?? 0;
  ctx.shadowOffsetX = style.shadowOffsetX ?? 0;
  ctx.shadowOffsetY = style.shadowOffsetY ?? 0;
}

/** Apply a `ShapeStyle` to a Canvas2D context (call inside save/restore). */
export function applyShapeStyle(ctx: CanvasRenderingContext2D, style: ShapeStyle = {}): void {
  if (style.alpha !== undefined) {
    ctx.globalAlpha *= style.alpha;
  }
  applyStrokeStyle(ctx, style);
  applyShadowStyle(ctx, style);
}

/** Rectangle in pixels. */
export interface Rect {
  /** Left edge in pixels. */
  x: number;
  /** Top edge in pixels. */
  y: number;
  /** Width in pixels. */
  width: number;
  /** Height in pixels. */
  height: number;
}

/** Rectangle as `{ x, y, width, height }` or a compact `[x, y, width, height]` tuple. */
export type RectLike = Rect | [x: number, y: number, width: number, height: number];

/** Normalize a `RectLike` tuple or object into a `Rect`. */
export function toRect(rect: RectLike): Rect {
  return Array.isArray(rect)
    ? { x: rect[0]!, y: rect[1]!, width: rect[2]!, height: rect[3]! }
    : rect;
}

/**
 * Canvas2D-compatible rounded rectangle path (no reliance on ctx.roundRect).
 *
 * @param ctx Canvas2D context.
 * @param rect Rectangle in pixels.
 * @param radius Corner radius in pixels (clamped to half the rectangle size).
 */
export function roundedRectPath(ctx: CanvasRenderingContext2D, rect: Rect, radius: number): void {
  const { x, y, width, height } = rect;
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** Trace an open polyline path on a Canvas2D context. */
export function tracePolyline(ctx: CanvasRenderingContext2D, points: readonly Vec2[]): void {
  if (points.length === 0) {
    return;
  }
  ctx.beginPath();
  ctx.moveTo(points[0]![0], points[0]![1]);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i]![0], points[i]![1]);
  }
}

/**
 * Stroke a polyline using a prebuilt `Path2D` when available, falling back to tracing
 * `points` on the context. Applies `style` inside save/restore like `Frame.polyline()`.
 *
 * @param ctx Canvas2D context.
 * @param points Ordered points in pixels (used for the fallback path).
 * @param style Stroke style or bare color string.
 * @param path Optional cached `Path2D` for `points`.
 */
export function strokePolyline(
  ctx: CanvasRenderingContext2D,
  points: readonly Vec2[],
  style: Shape = {},
  path?: Path2D,
): void {
  const s = toShapeStyle(style, 'stroke');
  if (!s.stroke || s.stroke === 'transparent') {
    return;
  }
  ctx.save();
  applyShapeStyle(ctx, s);
  if (path) {
    ctx.stroke(path);
  } else {
    tracePolyline(ctx, points);
    ctx.stroke();
  }
  ctx.restore();
}

/** Trace one or more closed polygon rings (first outer, rest holes). */
export function tracePolygon(
  ctx: CanvasRenderingContext2D,
  rings: readonly (readonly Vec2[])[],
): void {
  ctx.beginPath();
  for (const ring of rings) {
    if (ring.length === 0) {
      continue;
    }
    ctx.moveTo(ring[0]![0], ring[0]![1]);
    for (let i = 1; i < ring.length; i++) {
      ctx.lineTo(ring[i]![0], ring[i]![1]);
    }
    ctx.closePath();
  }
}

/** Options for `drawArrow()`. */
export interface ArrowOptions {
  /** Arrow style (default stroke `#ffffff`). */
  style?: Shape;
  /** Arrowhead length in pixels (default 16). */
  headSize?: number;
}

/**
 * Draw an arrow from `from` to `to` with a triangular head.
 *
 * @param ctx Canvas2D context.
 * @param from Tail point `[x, y]` in pixels.
 * @param to Tip point `[x, y]` in pixels.
 * @param options Style and arrowhead size.
 */
export function drawArrow(
  ctx: CanvasRenderingContext2D,
  from: Vec2,
  to: Vec2,
  options: ArrowOptions = {},
): void {
  const style = toShapeStyle(options.style, 'stroke');
  const headSize = options.headSize ?? 16;
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const headBase: Vec2 = [to[0] - Math.cos(angle) * headSize, to[1] - Math.sin(angle) * headSize];
  tracePolyline(ctx, [from, headBase]);
  if (style.stroke && style.stroke !== 'transparent') {
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.moveTo(to[0], to[1]);
  ctx.lineTo(
    headBase[0] + Math.sin(angle) * headSize * 0.45,
    headBase[1] - Math.cos(angle) * headSize * 0.45,
  );
  ctx.lineTo(
    headBase[0] - Math.sin(angle) * headSize * 0.45,
    headBase[1] + Math.cos(angle) * headSize * 0.45,
  );
  ctx.closePath();
  ctx.fillStyle = style.stroke ?? style.fill ?? '#ffffff';
  ctx.fill();
}

/**
 * Total arc length of an open polyline in pixels.
 *
 * @param points Ordered points in pixels.
 */
export function polylineLength(points: readonly Vec2[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(
      points[index]![0] - points[index - 1]![0],
      points[index]![1] - points[index - 1]![1],
    );
  }
  return total;
}

function pointAtLength(points: readonly Vec2[], target: number): Vec2 | undefined {
  let remaining = target;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (remaining < length) {
      const ratio = length === 0 ? 0 : remaining / length;
      return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio];
    }
    remaining -= length;
  }
  return undefined;
}

function walkPrefix(points: readonly Vec2[], target: number): Vec2[] {
  const out: Vec2[] = [];
  let walked = 0;
  for (const point of points) {
    if (out.length > 0) {
      const previous = out[out.length - 1]!;
      walked += Math.hypot(point[0] - previous[0], point[1] - previous[1]);
    }
    if (walked > target) {
      break;
    }
    out.push(point);
  }
  const tip = pointAtLength(points, target);
  const last = out[out.length - 1];
  if (tip && last && (tip[0] !== last[0] || tip[1] !== last[1])) {
    out.push(tip);
  }
  return out;
}

/**
 * Clip an open polyline to the first `progress` fraction of its arc length.
 *
 * @param points Ordered points in pixels.
 * @param progress Fraction of the arc length to keep, 0..1 (default 1).
 */
export function slicePolyline(points: readonly Vec2[], progress = 1): Vec2[] {
  const clamped = Math.min(1, Math.max(0, progress));
  if (clamped <= 0 || points.length === 0) {
    return [];
  }
  if (clamped >= 1) {
    return [...points];
  }
  return walkPrefix(points, polylineLength(points) * clamped);
}
