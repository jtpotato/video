/** @layout Frosted-glass plate backdrop for labels and callouts */

import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';
import { blurCanvasRegion } from './blur.ts';
import { type RectLike, roundedRectPath, toRect } from './shapes.ts';

export interface PlateOptions {
  radius?: number;
  blur?: number;
  filterBlur?: boolean;
  tint?: string;
  tintAlpha?: number;
  border?: string;
  borderWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetY?: number;
  alpha?: number;
}

interface PlateGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

function backdropRegion(
  frame: Frame,
  geometry: PlateGeometry,
  blur: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const { x, y, width, height } = geometry;
  const pad = Math.ceil(blur * 2);
  const sx = Math.max(0, Math.floor(x - pad));
  const sy = Math.max(0, Math.floor(y - pad));
  const ex = Math.min(frame.width, Math.ceil(x + width + pad));
  const ey = Math.min(frame.height, Math.ceil(y + height + pad));
  return { sx, sy, sw: ex - sx, sh: ey - sy };
}

function hasCanvasSource(ctx: CanvasRenderingContext2D): boolean {
  const source = ctx.canvas as unknown;
  return typeof source === 'object' && source !== null;
}

function blurBackdrop(
  frame: Frame,
  geometry: PlateGeometry,
  blur: number,
  filter: boolean,
): boolean {
  const region = backdropRegion(frame, geometry, blur);
  return blurCanvasRegion(frame.ctx, region, blur, filter ? 'filter' : 'pixels');
}

function plateDesign(frame: Frame): PlateOptions {
  return frame.design?.components.plate ?? {};
}

function pick<T>(value: T | undefined, designed: T | undefined, fallback: T): T {
  return value ?? designed ?? fallback;
}

function drawPlateBackdrop(frame: Frame, geometry: PlateGeometry, options: PlateOptions): void {
  const { ctx } = frame;
  const { x, y, width, height, radius } = geometry;
  const designed = plateDesign(frame);
  const tint = pick(options.tint, designed.tint, frame.theme.plate);
  const tintAlpha = pick(options.tintAlpha, designed.tintAlpha, 0.55);
  ctx.save();
  roundedRectPath(ctx, { x, y, width, height }, radius);
  ctx.clip();
  const blurred = blurBackdrop(
    frame,
    geometry,
    pick(options.blur, designed.blur, 16),
    pick(options.filterBlur, designed.filterBlur, false),
  );
  ctx.globalAlpha *= blurred ? tintAlpha : Math.min(1, tintAlpha + 0.22);
  ctx.fillStyle = tint;
  ctx.fillRect(x, y, width, height);
  ctx.restore();
}

function drawPlateBorder(frame: Frame, geometry: PlateGeometry, options: PlateOptions): void {
  const { ctx } = frame;
  const designed = plateDesign(frame);
  const borderWidth = pick(options.borderWidth, designed.borderWidth, 1);
  const border = pick(options.border, designed.border, frame.theme.plateBorder);
  if (borderWidth <= 0 || border === 'transparent') {
    return;
  }
  const { x, y, width, height, radius } = geometry;
  ctx.save();
  roundedRectPath(
    ctx,
    {
      x: x + borderWidth / 2,
      y: y + borderWidth / 2,
      width: width - borderWidth,
      height: height - borderWidth,
    },
    Math.max(0, radius - borderWidth / 2),
  );
  ctx.strokeStyle = border;
  ctx.lineWidth = borderWidth;
  ctx.stroke();
  ctx.restore();
}

interface ShadowSprite {
  surface: OffscreenSurface;
  margin: number;
  width: number;
  height: number;
}

const shadowSprites = new Map<string, ShadowSprite>();
const MAX_SHADOW_SPRITES = 16;

const SHADOW_SCALE = 0.5;

function buildShadowSprite(
  geometry: PlateGeometry,
  blur: number,
  offsetY: number,
  color: string,
): ShadowSprite | undefined {
  const margin = Math.ceil(blur * 2 + Math.abs(offsetY)) + 2;
  const width = Math.ceil(geometry.width) + margin * 2;
  const height = Math.ceil(geometry.height) + margin * 2;
  const spriteWidth = Math.max(1, Math.ceil(width * SHADOW_SCALE));
  const spriteHeight = Math.max(1, Math.ceil(height * SHADOW_SCALE));
  const surface = createOffscreenSurface(spriteWidth, spriteHeight);
  if (!surface) {
    return undefined;
  }
  const sctx = surface.ctx;
  const scaleX = spriteWidth / width;
  const scaleY = spriteHeight / height;
  sctx.scale(scaleX, scaleY);
  const rect = { x: margin, y: margin, width: geometry.width, height: geometry.height };
  sctx.shadowColor = color;
  sctx.shadowBlur = blur * scaleX;
  sctx.shadowOffsetY = offsetY * scaleY;
  sctx.fillStyle = '#000000';
  roundedRectPath(sctx, rect, geometry.radius);
  sctx.fill();
  sctx.shadowColor = 'transparent';
  sctx.shadowBlur = 0;
  sctx.shadowOffsetY = 0;
  sctx.globalCompositeOperation = 'destination-out';
  roundedRectPath(sctx, rect, geometry.radius);
  sctx.fill();
  return { surface, margin, width, height };
}

function cachedShadowSprite(
  geometry: PlateGeometry,
  blur: number,
  offsetY: number,
  color: string,
): ShadowSprite | undefined {
  const key = `${geometry.width}|${geometry.height}|${geometry.radius}|${blur}|${offsetY}|${color}`;
  const hit = shadowSprites.get(key);
  if (hit) {
    return hit;
  }
  const sprite = buildShadowSprite(geometry, blur, offsetY, color);
  if (!sprite) {
    return undefined;
  }
  shadowSprites.set(key, sprite);
  if (shadowSprites.size > MAX_SHADOW_SPRITES) {
    const oldest = shadowSprites.keys().next().value;
    if (oldest !== undefined) {
      shadowSprites.delete(oldest);
    }
  }
  return sprite;
}

interface ShadowStyle {
  blur: number;
  offsetY: number;
  color: string;
}

function drawDirectShadow(
  frame: Frame,
  geometry: PlateGeometry,
  options: PlateOptions,
  shadow: ShadowStyle,
): void {
  const { ctx } = frame;
  const { x, y, width, height, radius } = geometry;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur;
  ctx.shadowOffsetY = shadow.offsetY;
  ctx.fillStyle = options.tint ?? frame.theme.plate;
  roundedRectPath(ctx, { x, y, width, height }, radius);
  ctx.fill();
  ctx.restore();
}

function drawPlateShadow(frame: Frame, geometry: PlateGeometry, options: PlateOptions): void {
  const designed = plateDesign(frame);
  const shadowBlur = pick(options.shadowBlur, designed.shadowBlur, 18);
  if (shadowBlur <= 0) {
    return;
  }
  const shadow = {
    blur: shadowBlur,
    offsetY: pick(options.shadowOffsetY, designed.shadowOffsetY, 6),
    color: pick(options.shadowColor, designed.shadowColor, 'rgba(0, 0, 0, 0.35)'),
  };
  if (!hasCanvasSource(frame.ctx)) {
    drawDirectShadow(frame, geometry, options, shadow);
    return;
  }
  const sprite = cachedShadowSprite(geometry, shadow.blur, shadow.offsetY, shadow.color);
  if (!sprite) {
    drawDirectShadow(frame, geometry, options, shadow);
    return;
  }
  const { ctx } = frame;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(
    sprite.surface.canvas,
    geometry.x - sprite.margin,
    geometry.y - sprite.margin,
    sprite.width,
    sprite.height,
  );
  ctx.restore();
}

export function drawPlate(
  frame: Frame,
  rect: RectLike,
  options: PlateOptions = {},
  draw?: () => void,
): void {
  const { ctx } = frame;
  const { x, y, width, height } = toRect(rect);
  if (width <= 0 || height <= 0) {
    return;
  }
  const designed = plateDesign(frame);
  const geometry: PlateGeometry = {
    x,
    y,
    width,
    height,
    radius: pick(options.radius, designed.radius, 14),
  };
  ctx.save();
  if (options.alpha !== undefined) {
    ctx.globalAlpha *= options.alpha;
  }
  drawPlateShadow(frame, geometry, options);
  drawPlateBackdrop(frame, geometry, options);
  drawPlateBorder(frame, geometry, options);
  ctx.restore();
  draw?.();
}
