/** @layout Frosted-glass plate backdrop for labels and callouts */

import type { Frame } from '../core/frame.ts';
import { type RectLike, roundedRectPath, toRect } from './shapes.ts';

/** Options for `drawPlate()` / `frame.plate()`. */
export interface PlateOptions {
  /** Corner radius in pixels (default 14). */
  radius?: number;
  /** Backdrop blur radius in pixels (default 16); 0 disables the blur. */
  blur?: number;
  /** Neutral tint color (default `theme.plate`). */
  tint?: string;
  /** Tint opacity over the blurred backdrop (default 0.55). */
  tintAlpha?: number;
  /** Hairline border color (default `theme.plateBorder`); `transparent` hides it. */
  border?: string;
  /** Hairline border width in pixels (default 1). */
  borderWidth?: number;
  /** Shadow color (default `rgba(0, 0, 0, 0.35)`). */
  shadowColor?: string;
  /** Shadow blur radius in pixels (default 18); 0 disables the shadow. */
  shadowBlur?: number;
  /** Shadow vertical offset in pixels (default 6). */
  shadowOffsetY?: number;
  /** Overall opacity multiplier (default 1). */
  alpha?: number;
}

type FilterContext = CanvasRenderingContext2D & { filter?: string };

interface PlateGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

function blurBackdrop(frame: Frame, geometry: PlateGeometry, blur: number): boolean {
  const { ctx } = frame;
  if (blur <= 0 || !('filter' in ctx)) {
    return false;
  }
  const { x, y, width, height } = geometry;
  const pad = Math.ceil(blur * 2);
  const sx = Math.max(0, x - pad);
  const sy = Math.max(0, y - pad);
  const sw = Math.min(frame.width, x + width + pad) - sx;
  const sh = Math.min(frame.height, y + height + pad) - sy;
  if (sw <= 0 || sh <= 0) {
    return false;
  }
  const filterCtx = ctx as FilterContext;
  filterCtx.filter = `blur(${blur}px)`;
  ctx.drawImage(ctx.canvas, sx, sy, sw, sh, sx, sy, sw, sh);
  filterCtx.filter = 'none';
  return true;
}

function drawPlateBackdrop(frame: Frame, geometry: PlateGeometry, options: PlateOptions): void {
  const { ctx } = frame;
  const { x, y, width, height, radius } = geometry;
  const tint = options.tint ?? frame.theme.plate;
  const tintAlpha = options.tintAlpha ?? 0.55;
  ctx.save();
  roundedRectPath(ctx, { x, y, width, height }, radius);
  ctx.clip();
  const blurred = blurBackdrop(frame, geometry, options.blur ?? 16);
  ctx.globalAlpha *= blurred ? tintAlpha : Math.min(1, tintAlpha + 0.22);
  ctx.fillStyle = tint;
  ctx.fillRect(x, y, width, height);
  ctx.restore();
}

function drawPlateBorder(frame: Frame, geometry: PlateGeometry, options: PlateOptions): void {
  const { ctx } = frame;
  const borderWidth = options.borderWidth ?? 1;
  const border = options.border ?? frame.theme.plateBorder;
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

function drawPlateShadow(frame: Frame, geometry: PlateGeometry, options: PlateOptions): void {
  const shadowBlur = options.shadowBlur ?? 18;
  if (shadowBlur <= 0) {
    return;
  }
  const { ctx } = frame;
  const { x, y, width, height, radius } = geometry;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-over';
  ctx.shadowColor = options.shadowColor ?? 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = shadowBlur;
  ctx.shadowOffsetY = options.shadowOffsetY ?? 6;
  ctx.fillStyle = options.tint ?? frame.theme.plate;
  roundedRectPath(ctx, { x, y, width, height }, radius);
  ctx.fill();
  ctx.restore();
}

/**
 * Draw a frosted-glass plate over the current canvas, then optional content on top.
 *
 * @param frame Current frame.
 * @param rect Plate rectangle as `{ x, y, width, height }` or `[x, y, width, height]`.
 * @param options Plate styling options.
 * @param draw Optional callback that draws content on top of the plate.
 */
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
  const geometry: PlateGeometry = { x, y, width, height, radius: options.radius ?? 14 };
  ctx.save();
  if (options.alpha !== undefined) {
    ctx.globalAlpha *= options.alpha;
  }
  drawPlateBackdrop(frame, geometry, options);
  drawPlateBorder(frame, geometry, options);
  drawPlateShadow(frame, geometry, options);
  ctx.restore();
  draw?.();
}
