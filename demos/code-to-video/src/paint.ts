/** @layout Demo: code-to-video — cached gradient and panel surfaces drawn as direct blits */

import {
  createOffscreenSurface,
  type Frame,
  type OffscreenSurface,
  type PaintStop,
  platformEpoch,
  type Vec2,
} from '@video/renderer';

export type RectTuple = [number, number, number, number];

export interface GradientPaintSpec {
  from?: Vec2;
  to?: Vec2;
  center?: Vec2;
  radius?: number;
  innerRadius?: number;
  stops: readonly PaintStop[];
  blend?: GlobalCompositeOperation;
}

export interface CachedPaint {
  key: string;
  rect: RectTuple;
  paint: (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
  alpha?: number;
}

interface CachedSurface {
  surface: OffscreenSurface;
  x: number;
  y: number;
}

const CACHE_LIMIT = 40;
const surfaces = new Map<string, CachedSurface>();
let epoch = -1;

export interface RoundBox {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

export function roundedRectPath(ctx: CanvasRenderingContext2D, box: RoundBox): void {
  const { x, y, w: width, h: height } = box;
  const r = Math.max(0, Math.min(box.r, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

export function paintLinear(
  ctx: CanvasRenderingContext2D,
  rect: RectTuple,
  spec: GradientPaintSpec,
): void {
  const from = spec.from ?? [rect[0], rect[1]];
  const to = spec.to ?? [rect[0] + rect[2], rect[1] + rect[3]];
  const gradient = ctx.createLinearGradient(from[0], from[1], to[0], to[1]);
  for (const [offset, color] of spec.stops) {
    gradient.addColorStop(offset, color);
  }
  ctx.save();
  if (spec.blend !== undefined) {
    ctx.globalCompositeOperation = spec.blend;
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(rect[0], rect[1], rect[2], rect[3]);
  ctx.restore();
}

export function paintRadial(
  ctx: CanvasRenderingContext2D,
  rect: RectTuple,
  spec: GradientPaintSpec,
): void {
  const center = spec.center ?? [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2];
  const radius = spec.radius ?? Math.hypot(rect[2], rect[3]) / 2;
  const gradient = ctx.createRadialGradient(
    center[0],
    center[1],
    spec.innerRadius ?? 0,
    center[0],
    center[1],
    radius,
  );
  for (const [offset, color] of spec.stops) {
    gradient.addColorStop(offset, color);
  }
  ctx.save();
  if (spec.blend !== undefined) {
    ctx.globalCompositeOperation = spec.blend;
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(rect[0], rect[1], rect[2], rect[3]);
  ctx.restore();
}

function cachedSurface(
  key: string,
  rect: RectTuple,
  paint: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
): CachedSurface | undefined {
  if (epoch !== platformEpoch()) {
    surfaces.clear();
    epoch = platformEpoch();
  }
  const hit = surfaces.get(key);
  if (hit) {
    return hit;
  }
  const width = Math.max(1, Math.ceil(rect[2]));
  const height = Math.max(1, Math.ceil(rect[3]));
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    return undefined;
  }
  paint(surface.ctx, width, height);
  const entry: CachedSurface = { surface, x: rect[0], y: rect[1] };
  while (surfaces.size >= CACHE_LIMIT) {
    const oldest = surfaces.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    surfaces.delete(oldest);
  }
  surfaces.set(key, entry);
  return entry;
}

export function blitCached(f: Frame, spec: CachedPaint): void {
  const entry = cachedSurface(spec.key, spec.rect, spec.paint);
  if (!entry) {
    spec.paint(f.ctx, Math.ceil(spec.rect[2]), Math.ceil(spec.rect[3]));
    return;
  }
  const { ctx } = f;
  ctx.save();
  if (spec.alpha !== undefined) {
    ctx.globalAlpha *= Math.max(0, Math.min(1, spec.alpha));
  }
  ctx.drawImage(entry.surface.canvas, entry.x, entry.y);
  ctx.restore();
}

export function fillLinear(
  f: Frame,
  rect: RectTuple,
  spec: GradientPaintSpec & { alpha?: number },
): void {
  const key = `l|${rect.join(',')}|${spec.from?.join(',') ?? ''}|${spec.to?.join(',') ?? ''}|${spec.stops.map(([o, c]) => `${o}:${c}`).join(';')}`;
  blitCached(f, {
    key,
    rect,
    paint: (ctx, width, height) => {
      const local: RectTuple = [0, 0, width, height];
      const from = spec.from
        ? ([spec.from[0] - rect[0], spec.from[1] - rect[1]] as Vec2)
        : undefined;
      const to = spec.to ? ([spec.to[0] - rect[0], spec.to[1] - rect[1]] as Vec2) : undefined;
      paintLinear(ctx, local, { ...spec, from, to });
    },
    alpha: spec.alpha,
  });
}
