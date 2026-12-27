/** @layout Canvas2D shape styles and path helpers */

import type { Vec2 } from '../core/camera.ts';

export interface ShapeStyle {
  fill?: string;
  stroke?: string;
  /** Shorter alias for `lineWidth`; `lineWidth` wins when both are set. */
  width?: number;
  lineWidth?: number;
  alpha?: number;
  lineDash?: number[];
  lineCap?: CanvasLineCap;
  lineJoin?: CanvasLineJoin;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
}

/** A style object or a bare color (fill for closed shapes, stroke for paths). */
export type Shape = string | ShapeStyle;

/** Normalize shorthand styles and the `width` alias into a full `ShapeStyle`. */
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

export function applyShapeStyle(ctx: CanvasRenderingContext2D, style: ShapeStyle = {}): void {
  if (style.alpha !== undefined) {
    ctx.globalAlpha *= style.alpha;
  }
  applyStrokeStyle(ctx, style);
  applyShadowStyle(ctx, style);
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Rectangle as `{ x, y, width, height }` or a compact `[x, y, width, height]` tuple. */
export type RectLike = Rect | [x: number, y: number, width: number, height: number];

export function toRect(rect: RectLike): Rect {
  return Array.isArray(rect)
    ? { x: rect[0]!, y: rect[1]!, width: rect[2]!, height: rect[3]! }
    : rect;
}

/** Canvas2D-compatible rounded rectangle path (no reliance on ctx.roundRect). */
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

export function tracePolyline(ctx: CanvasRenderingContext2D, points: Vec2[]): void {
  if (points.length === 0) {
    return;
  }
  ctx.beginPath();
  ctx.moveTo(points[0]![0], points[0]![1]);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i]![0], points[i]![1]);
  }
}

export function tracePolygon(ctx: CanvasRenderingContext2D, rings: Vec2[][]): void {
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

export interface ArrowOptions {
  style?: Shape;
  headSize?: number;
}

/** Draw an arrow from `from` to `to` with a triangular head. */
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
