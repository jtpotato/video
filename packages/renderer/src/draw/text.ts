/** @layout Text style resolution and Canvas2D text drawing */

import type { Vec2 } from '../core/camera.ts';

/** Text style options; short aliases are resolved by `resolveTextStyle()`. */
export interface TextStyle {
  /** Shorter alias for `fontSize`. */
  size?: number;
  /** Shorter alias for `fontFamily`. */
  font?: string;
  /** Shorter alias for `fontWeight`. */
  weight?: number | string;
  /** Outline stroke width; `strokeColor` defaults to the theme background. */
  outline?: number;
  /** Font size in pixels (default 48). */
  fontSize?: number;
  /** CSS font family stack (default `theme.fontSans`). */
  fontFamily?: string;
  /** Font weight (default 500). */
  fontWeight?: number | string;
  /** Font style, e.g. `'italic'` for math or emphasis (default `'normal'`). */
  fontStyle?: 'normal' | 'italic' | 'oblique';
  /** Fill color (default `theme.foreground`). */
  color?: string;
  /** Horizontal alignment (default `'center'`). */
  align?: CanvasTextAlign;
  /** Vertical baseline (default `'middle'`). */
  baseline?: CanvasTextBaseline;
  /** Wrap lines to this width in pixels. */
  maxWidth?: number;
  /** Line height multiplier when wrapping (default 1.25). */
  lineHeight?: number;
  /** Extra spacing between characters in pixels (default 0). */
  letterSpacing?: number;
  /** CSS `font-variation-settings`, e.g. `"'wght" 700'` (default `'normal'`). */
  fontVariationSettings?: string;
  /** CSS `font-feature-settings`, e.g. `"'liga" 0'` (default `'normal'`). */
  fontFeatureSettings?: string;
  /** Extra spacing between words in pixels or a CSS length (default `0px`). */
  wordSpacing?: number | string;
  /** Canvas `textRendering` hint (default `'auto'`). */
  textRendering?: string;
  /** BCP 47 language tag for language-specific shaping (default `'inherit'`). */
  lang?: string;
  /** Outline stroke color (default `theme.background` when `outline` is set). */
  strokeColor?: string;
  /** Outline stroke width in pixels. */
  strokeWidth?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /**
   * Fraction of characters drawn, 0..1 (default 1). Useful for typewriter reveals;
   * affects drawing only (measureText measures the full string).
   */
  reveal?: number;
}

/** A style object, a color string, or a bare font size in pixels. */
export type Text = number | string | TextStyle;

type SpacingContext = CanvasRenderingContext2D & { letterSpacing?: string };

const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'emoji',
  'math',
  'fangsong',
]);

const SINGLE_IDENTIFIER = /^[A-Za-z_-][A-Za-z0-9_-]*$/;
const MEASURE_CACHE_LIMIT = 8192;
let measureCaches = new WeakMap<CanvasRenderingContext2D, Map<string, number>>();

/** Clear cached `measureText()` widths (call after registering new fonts). */
export function clearMeasureCache(): void {
  measureCaches = new WeakMap();
}

function cacheFor(ctx: CanvasRenderingContext2D): Map<string, number> {
  let cache = measureCaches.get(ctx);
  if (!cache) {
    cache = new Map();
    measureCaches.set(ctx, cache);
  }
  return cache;
}

function lookupMeasure(
  ctx: CanvasRenderingContext2D,
  key: string,
  text: string,
): number | undefined {
  return cacheFor(ctx).get(`${key}\u0000${text}`);
}

function storeMeasure(
  ctx: CanvasRenderingContext2D,
  key: string,
  text: string,
  width: number,
): void {
  const cache = cacheFor(ctx);
  if (cache.size >= MEASURE_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(`${key}\u0000${text}`, width);
}

function cachedMeasure(ctx: CanvasRenderingContext2D, text: string, key: string): number {
  const cached = lookupMeasure(ctx, key, text);
  if (cached !== undefined) {
    return cached;
  }
  const width = ctx.measureText(text).width;
  storeMeasure(ctx, key, text, width);
  return width;
}

function setIfDefined<K extends keyof TextStyle>(
  target: TextStyle,
  key: K,
  value: TextStyle[K] | undefined,
): void {
  if (value !== undefined) {
    target[key] = value;
  }
}

function resolveObjectStyle(style: TextStyle, background: string): TextStyle {
  const { size, font, weight, outline, fontSize, fontFamily, fontWeight, ...rest } = style;
  const resolved: TextStyle = { ...rest };
  setIfDefined(resolved, 'fontSize', fontSize ?? size);
  setIfDefined(resolved, 'fontFamily', fontFamily ?? font);
  setIfDefined(resolved, 'fontWeight', fontWeight ?? weight);
  if (outline !== undefined) {
    resolved.strokeWidth = rest.strokeWidth ?? outline;
    resolved.strokeColor = rest.strokeColor ?? background;
  }
  return resolved;
}

/**
 * Resolve short aliases into a full `TextStyle`.
 *
 * @param style Style object, bare font size in pixels, or color string.
 * @param background Theme background used as the default outline color (default `'#0b1020'`).
 */
export function resolveTextStyle(style: Text = {}, background = '#0b1020'): TextStyle {
  if (typeof style === 'number') {
    return { fontSize: style };
  }
  if (typeof style === 'string') {
    return { color: style };
  }
  return resolveObjectStyle(style, background);
}

function quoteFamily(family: string): string {
  const trimmed = family.trim();
  if (trimmed === '') {
    return '';
  }
  const quoted =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"));
  if (quoted || GENERIC_FAMILIES.has(trimmed.toLowerCase()) || SINGLE_IDENTIFIER.test(trimmed)) {
    return trimmed;
  }
  return `"${trimmed.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function fontStack(fontFamily: string): string {
  return fontFamily
    .split(',')
    .map(quoteFamily)
    .filter((family) => family !== '')
    .join(', ');
}

/** Build a CSS font string from a text style (default `500 48px sans-serif`). */
export function fontString(style: Text = {}): string {
  const { fontStyle, fontWeight, fontSize, fontFamily } = resolveTextStyle(style);
  const stylePrefix = fontStyle && fontStyle !== 'normal' ? `${fontStyle} ` : '';
  return `${stylePrefix}${fontWeight ?? 500} ${fontSize ?? 48}px ${fontStack(fontFamily ?? 'sans-serif')}`;
}

function readCtxString(ctx: CanvasRenderingContext2D, prop: string): string {
  const value = (ctx as unknown as Record<string, unknown>)[prop];
  return typeof value === 'string' ? value : '';
}

function ctxTextKey(ctx: CanvasRenderingContext2D): string {
  return [
    readCtxString(ctx, 'font'),
    readCtxString(ctx, 'letterSpacing'),
    readCtxString(ctx, 'wordSpacing'),
    readCtxString(ctx, 'fontVariationSettings'),
    readCtxString(ctx, 'fontFeatureSettings'),
    readCtxString(ctx, 'textRendering'),
    readCtxString(ctx, 'lang'),
  ].join('\u0000');
}

function cssLength(value: number | string): string {
  return typeof value === 'number' ? `${value}px` : value;
}

function textStateKey(style: TextStyle): string {
  return [
    fontString(style),
    style.letterSpacing ?? 0,
    style.wordSpacing !== undefined ? cssLength(style.wordSpacing) : '0px',
    style.fontVariationSettings ?? 'normal',
    style.fontFeatureSettings ?? 'normal',
    style.textRendering ?? 'auto',
    style.lang ?? 'inherit',
  ].join('\u0000');
}

/**
 * Word-wrap text to `maxWidth`, preserving explicit newlines.
 *
 * @param ctx Canvas2D context used for measuring.
 * @param text Text to wrap.
 * @param maxWidth Maximum line width in pixels.
 * @param letterSpacing Extra spacing between characters in pixels (default 0).
 */
export function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  letterSpacing = 0,
): string[] {
  const lines: string[] = [];
  const key = ctxTextKey(ctx);
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/(\s+)/);
    let line = '';
    for (const word of words) {
      const candidate = line + word;
      const width = cachedMeasure(ctx, candidate, key) + letterSpacing * candidate.length;
      if (line !== '' && width > maxWidth) {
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

function hasNativeLetterSpacing(ctx: CanvasRenderingContext2D): boolean {
  return 'letterSpacing' in ctx;
}

function setNativeLetterSpacing(ctx: CanvasRenderingContext2D, spacing: number): void {
  (ctx as SpacingContext).letterSpacing = `${spacing}px`;
}

function setTextProperty(
  ctx: CanvasRenderingContext2D,
  prop: string,
  value: string | undefined,
): void {
  if (value === undefined || !(prop in ctx)) {
    return;
  }
  (ctx as unknown as Record<string, unknown>)[prop] = value;
}

function applyTextState(ctx: CanvasRenderingContext2D, style: TextStyle): void {
  ctx.font = fontString(style);
  setTextProperty(ctx, 'fontVariationSettings', style.fontVariationSettings ?? 'normal');
  setTextProperty(ctx, 'fontFeatureSettings', style.fontFeatureSettings ?? 'normal');
  setTextProperty(
    ctx,
    'wordSpacing',
    style.wordSpacing !== undefined ? cssLength(style.wordSpacing) : '0px',
  );
  setTextProperty(ctx, 'textRendering', style.textRendering ?? 'auto');
  setTextProperty(ctx, 'lang', style.lang ?? 'inherit');
  if (hasNativeLetterSpacing(ctx)) {
    setNativeLetterSpacing(ctx, style.letterSpacing ?? 0);
  }
}

function applyTextStyle(ctx: CanvasRenderingContext2D, style: TextStyle): boolean {
  applyTextState(ctx, style);
  ctx.textAlign = style.align ?? 'center';
  ctx.textBaseline = style.baseline ?? 'middle';
  ctx.fillStyle = style.color ?? '#ffffff';
  if (style.alpha !== undefined) {
    ctx.globalAlpha *= style.alpha;
  }
  return hasNativeLetterSpacing(ctx);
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

function drawSpacedLine(
  ctx: CanvasRenderingContext2D,
  line: string,
  [x, y]: Vec2,
  style: TextStyle,
): void {
  const chars = Array.from(line);
  if (chars.length === 0) {
    return;
  }
  const spacing = style.letterSpacing ?? 0;
  const key = ctxTextKey(ctx);
  const widths = chars.map((char) => cachedMeasure(ctx, char, key));
  const total = widths.reduce((sum, width) => sum + width, 0) + spacing * chars.length;
  const align = style.align ?? 'center';
  let cursor = x;
  if (align === 'center') {
    cursor = x - total / 2;
  } else if (align === 'right' || align === 'end') {
    cursor = x - total;
  }
  ctx.textAlign = 'left';
  chars.forEach((char, index) => {
    drawLine(ctx, char, [cursor, y], style);
    cursor += widths[index]! + spacing;
  });
}

function revealedText(text: string, reveal: number | undefined): string {
  if (reveal === undefined || reveal >= 1) {
    return text;
  }
  const clamped = Math.min(1, Math.max(0, reveal));
  const chars = Array.from(text);
  return chars.slice(0, Math.ceil(chars.length * clamped)).join('');
}

/**
 * Draw (optionally wrapped) text at `(x, y)` using Canvas2D text options.
 *
 * @param ctx Canvas2D context.
 * @param text Text to draw; `\n` creates explicit line breaks.
 * @param at Anchor position `[x, y]` in pixels.
 * @param style Text style, bare font size in pixels, or color string.
 */
export function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  [x, y]: Vec2,
  style: Text = {},
): void {
  const resolved = resolveTextStyle(style);
  const visible = revealedText(text, resolved.reveal);
  if (visible === '') {
    return;
  }
  ctx.save();
  const nativeSpacing = applyTextStyle(ctx, resolved);
  const manualSpacing = nativeSpacing ? 0 : (resolved.letterSpacing ?? 0);
  const lines = resolved.maxWidth
    ? wrapText(ctx, visible, resolved.maxWidth, manualSpacing)
    : visible.split('\n');
  const step = (resolved.fontSize ?? 48) * (resolved.lineHeight ?? 1.25);
  const startY = y - ((lines.length - 1) * step) / 2;
  lines.forEach((line, index) => {
    const at: Vec2 = [x, startY + index * step];
    if (manualSpacing !== 0) {
      drawSpacedLine(ctx, line, at, resolved);
    } else {
      drawLine(ctx, line, at, resolved);
    }
  });
  ctx.restore();
}

/**
 * Measure single-line text width, including `letterSpacing` when set.
 *
 * Results are cached by text, font, and text-state options; call
 * `clearMeasureCache()` after registering new fonts.
 *
 * @param ctx Canvas2D context used for measuring.
 * @param text Text to measure.
 * @param style Text style, bare font size in pixels, or color string.
 */
export function measureText(ctx: CanvasRenderingContext2D, text: string, style: Text = {}): number {
  const resolved = resolveTextStyle(style);
  const key = textStateKey(resolved);
  const cached = lookupMeasure(ctx, key, text);
  if (cached !== undefined) {
    return cached;
  }
  ctx.save();
  applyTextState(ctx, resolved);
  const spacing = resolved.letterSpacing ?? 0;
  const base = ctx.measureText(text).width;
  const width = hasNativeLetterSpacing(ctx) ? base : base + spacing * Array.from(text).length;
  ctx.restore();
  storeMeasure(ctx, key, text, width);
  return width;
}
