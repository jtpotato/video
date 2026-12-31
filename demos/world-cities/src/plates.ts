/** @layout Demo helper: cached dark glass plate sprites for world-cities callouts */

import { createOffscreenSurface, type Frame, roundedRectPath } from '@video/renderer';

export interface PlateStyle {
  radius?: number;
  tint?: string;
  tintAlpha?: number;
  border?: string;
  shadowBlur?: number;
  shadowOffsetY?: number;
}

interface PlateSprite {
  canvas: CanvasImageSource;
  margin: number;
}

const sprites = new Map<string, PlateSprite | null>();

function plateKey(width: number, height: number, style: PlateStyle): string {
  return [
    width,
    height,
    style.radius ?? 14,
    style.tint ?? '',
    style.tintAlpha ?? 0.86,
    style.border ?? '',
    style.shadowBlur ?? 20,
    style.shadowOffsetY ?? 6,
  ].join('|');
}

function plateMargin(style: PlateStyle): number {
  return Math.ceil((style.shadowBlur ?? 20) * 1.3 + Math.abs(style.shadowOffsetY ?? 6)) + 2;
}

function paintPlate(
  ctx: CanvasRenderingContext2D,
  box: [number, number, number],
  style: PlateStyle,
): void {
  const [margin, width, height] = box;
  const rect = { x: margin, y: margin, width, height };
  const radius = style.radius ?? 14;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = style.shadowBlur ?? 20;
  ctx.shadowOffsetY = style.shadowOffsetY ?? 6;
  ctx.fillStyle = style.tint ?? '#060910';
  roundedRectPath(ctx, rect, radius);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = style.tintAlpha ?? 0.86;
  ctx.fillStyle = style.tint ?? '#060910';
  roundedRectPath(ctx, rect, radius);
  ctx.fill();
  ctx.restore();
  if (style.border) {
    ctx.save();
    ctx.strokeStyle = style.border;
    ctx.lineWidth = 1;
    roundedRectPath(
      ctx,
      { x: rect.x + 0.5, y: rect.y + 0.5, width: width - 1, height: height - 1 },
      Math.max(0, radius - 0.5),
    );
    ctx.stroke();
    ctx.restore();
  }
}

function buildPlate(width: number, height: number, style: PlateStyle): PlateSprite | undefined {
  const margin = plateMargin(style);
  const surface = createOffscreenSurface(
    Math.ceil(width) + margin * 2,
    Math.ceil(height) + margin * 2,
  );
  if (!surface) {
    return undefined;
  }
  paintPlate(surface.ctx, [margin, width, height], style);
  return { canvas: surface.canvas, margin };
}

export function drawPlate(
  f: Frame,
  rect: [number, number, number, number],
  style: PlateStyle = {},
): void {
  const [x, y, width, height] = rect;
  const key = plateKey(width, height, style);
  let sprite = sprites.get(key);
  if (sprite === undefined) {
    sprite = buildPlate(width, height, style) ?? null;
    sprites.set(key, sprite);
  }
  if (!sprite) {
    return;
  }
  f.ctx.drawImage(sprite.canvas, x - sprite.margin, y - sprite.margin);
}
