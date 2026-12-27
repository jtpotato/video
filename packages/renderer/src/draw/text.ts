import type { Vec2 } from '../core/camera.ts';

export interface TextStyle {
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

export function fontString(style: TextStyle): string {
  const weight = style.fontWeight ?? 500;
  const size = style.fontSize ?? 48;
  const family = style.fontFamily ?? 'sans-serif';
  return `${weight} ${size}px ${family}`;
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
  style: TextStyle = {},
): void {
  ctx.save();
  applyTextStyle(ctx, style);
  const lines = style.maxWidth ? wrapText(ctx, text, style.maxWidth) : text.split('\n');
  const step = (style.fontSize ?? 48) * (style.lineHeight ?? 1.25);
  const startY = y - ((lines.length - 1) * step) / 2;
  lines.forEach((line, i) => drawLine(ctx, line, [x, startY + i * step], style));
  ctx.restore();
}
