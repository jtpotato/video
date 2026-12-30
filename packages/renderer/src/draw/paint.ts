/** @layout Paint values: solid colors and linear/radial gradients for shapes and text */

import type { Vec2 } from '../core/camera.ts';
import { cachedLinearGradient, cachedRadialGradient } from './cache.ts';

export type PaintStop = readonly [offset: number, color: string];

export interface LinearGradientPaint {
  kind: 'linear';
  from: Vec2;
  to: Vec2;
  stops: readonly PaintStop[];
}

export interface RadialGradientPaint {
  kind: 'radial';
  center: Vec2;
  radius: number;
  innerRadius?: number;
  stops: readonly PaintStop[];
}

export type GradientPaint = LinearGradientPaint | RadialGradientPaint;
export type Paint = string | GradientPaint;

export function createLinearPaint(
  from: Vec2,
  to: Vec2,
  stops: readonly PaintStop[],
): LinearGradientPaint {
  return { kind: 'linear', from, to, stops };
}

export function createRadialPaint(
  center: Vec2,
  radius: number,
  stops: readonly PaintStop[],
  innerRadius = 0,
): RadialGradientPaint {
  return { kind: 'radial', center, radius, innerRadius, stops };
}

function toStops(stops: readonly PaintStop[]): { offset: number; color: string }[] {
  return stops.map(([offset, color]) => ({ offset, color }));
}

export function resolvePaint(
  ctx: CanvasRenderingContext2D,
  paint: Paint | undefined,
): string | CanvasGradient {
  if (paint === undefined) {
    return 'transparent';
  }
  if (typeof paint === 'string') {
    return paint;
  }
  const stops = toStops(paint.stops);
  if (paint.kind === 'linear') {
    return cachedLinearGradient(ctx, { from: paint.from, to: paint.to, stops });
  }
  return cachedRadialGradient(ctx, {
    from: paint.center,
    innerRadius: paint.innerRadius ?? 0,
    to: paint.center,
    outerRadius: paint.radius,
    stops,
  });
}
