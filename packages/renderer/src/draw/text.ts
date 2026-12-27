/** @layout Text style resolution and Canvas2D text drawing */

import type { Vec2 } from '../core/camera.ts';

export interface TextStyle {
  /** Shorter alias for `fontSize`. */
  size?: number;
  /** Shorter alias for `fontFamily`. */
  font?: string;
  /** Shorter alias for `fontWeight`. */
  weight?: number | string;
  /** Outline stroke width; `strokeColor` defaults to the theme background. */
  outline?: number;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number | string;
  color?: string;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  /** Wrap lines to this width in pixels. */
  maxWidth?: number;
  /** Line height multiplier when wrapping (default 1.25). */
  lineHeight?: number;
  strokeColor?: string;
  strokeWidth?: number;
  alpha?: number;
}

/** A style object, a color string, or a bare font size in pixels. */
export type Text = number | string | TextStyle;

function resolveObjectStyle(style: TextStyle, background: string): TextStyle {
  const { size, font, weight, outline, ...rest } = style;
  const resolved: TextStyle = {
    ...rest,
    fontSize: rest.fontSize ?? size,
    fontFamily: rest.fontFamily ?? font,
    fontWeight: rest.fontWeight ?? weight,
  };
  if (outline !== undefined) {
    resolved.strokeWidth = rest.strokeWidth ?? outline;
    resolved.strokeColor = rest.strokeColor ?? background;
  }
  return resolved;
}

/** Resolve short aliases into a full `TextStyle`. */
export function resolveTextStyle(style: Text = {}, background = '#0b1020'): TextStyle {
  if (typeof style === 'number') {
    return { fontSize: style };
  }
  if (typeof style === 'string') {
    return { color: style };
  }
  return resolveObjectStyle(style, background);
}

export function fontString(style: Text = {}): string {
  const { fontWeight, fontSize, fontFamily } = resolveTextStyle(style);
  return `${fontWeight ?? 500} ${fontSize ?? 48}px ${fontFamily ?? 'sans-serif'}`;
}

/** Word-wrap text to `maxWidth`, preserving explicit newlines. */
export function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/(\s+)/);
    let line = '';
    for (const word of words) {
      const candidate = line + word;
      if (line !== '' && ctx.measureText(candidate).width > maxWidth) {
        lines.push(line.trimEnd());
        line = word.trimStart();
      } else {
        line = candidate;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

function applyTextStyle(ctx: CanvasRenderingContext2D, style: TextStyle): void {
  ctx.font = fontString(style);
  ctx.textAlign = style.align ?? 'center';
  ctx.textBaseline = style.baseline ?? 'middle';
  ctx.fillStyle = style.color ?? '#ffffff';
  if (style.alpha !== undefined) {
    ctx.globalAlpha *= style.alpha;
  }
}

function drawLine(
  ctx: CanvasRenderingContext2D,
  line: string,
  [x, y]: Vec2,
  style: TextStyle,
): void {
  if (style.strokeColor && style.strokeWidth) {
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = style.strokeWidth;
    ctx.lineJoin = 'round';
    ctx.strokeText(line, x, y);
  }
  ctx.fillText(line, x, y);
}

/** Draw (optionally wrapped) text at `(x, y)` using Canvas2D text options. */
export function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  [x, y]: Vec2,
  style: Text = {},
): void {
  const resolved = resolveTextStyle(style);
  ctx.save();
  applyTextStyle(ctx, resolved);
  const lines = resolved.maxWidth ? wrapText(ctx, text, resolved.maxWidth) : text.split('\n');
  const step = (resolved.fontSize ?? 48) * (resolved.lineHeight ?? 1.25);
  const startY = y - ((lines.length - 1) * step) / 2;
  lines.forEach((line, i) => drawLine(ctx, line, [x, startY + i * step], resolved));
  ctx.restore();
}
