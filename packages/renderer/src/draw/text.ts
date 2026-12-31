/** @layout Text style resolution and Canvas2D text drawing */

import type { Vec2 } from '../core/camera.ts';
import { createOffscreenSurface, platformEpoch } from '../core/platform.ts';
import { type Paint, resolvePaint } from './paint.ts';

export interface TextStyle {
  size?: number;
  font?: string;
  weight?: number | string;
  outline?: number;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number | string;
  fontStyle?: 'normal' | 'italic' | 'oblique';
  color?: Paint;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  maxWidth?: number;
  lineHeight?: number;
  letterSpacing?: number;
  fontVariationSettings?: string;
  fontFeatureSettings?: string;
  wordSpacing?: number | string;
  textRendering?: string;
  lang?: string;
  strokeColor?: Paint;
  strokeWidth?: number;
  alpha?: number;
  reveal?: number;
}

export type Text = number | string | TextStyle;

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
const FONT_CACHE_LIMIT = 4096;
let measureCaches = new WeakMap<CanvasRenderingContext2D, Map<string, number>>();
const fontStrings = new Map<string, string>();

export function clearMeasureCache(): void {
  measureCaches = new WeakMap();
  fontStrings.clear();
  textSprites.clear();
  textSpritePixels = 0;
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

function needsResolve(style: TextStyle): boolean {
  return (
    style.size !== undefined ||
    style.font !== undefined ||
    style.weight !== undefined ||
    style.outline !== undefined
  );
}

function resolveObjectStyle(style: TextStyle, background: string): TextStyle {
  if (!needsResolve(style)) {
    return style;
  }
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

function stylePrefix(fontStyle: string | undefined): string {
  return fontStyle && fontStyle !== 'normal' ? `${fontStyle} ` : '';
}

function fontStringFor(
  fontStyle: string | undefined,
  fontWeight: number | string | undefined,
  fontSize: number | undefined,
  fontFamily: string | undefined,
): string {
  const prefix = stylePrefix(fontStyle);
  const weight = fontWeight ?? 500;
  const size = fontSize ?? 48;
  const family = fontFamily ?? 'sans-serif';
  const key = `${prefix}${weight} ${size}px ${family}`;
  const hit = fontStrings.get(key);
  if (hit !== undefined) {
    return hit;
  }
  const value = `${prefix}${weight} ${size}px ${fontStack(family)}`;
  if (fontStrings.size >= FONT_CACHE_LIMIT) {
    const oldest = fontStrings.keys().next().value;
    if (oldest !== undefined) {
      fontStrings.delete(oldest);
    }
  }
  fontStrings.set(key, value);
  return value;
}

export function fontString(style: Text = {}): string {
  const resolved = resolveTextStyle(style);
  return fontStringFor(
    resolved.fontStyle,
    resolved.fontWeight,
    resolved.fontSize,
    resolved.fontFamily,
  );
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
    fontStringFor(style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily),
    style.letterSpacing ?? 0,
    style.wordSpacing !== undefined ? cssLength(style.wordSpacing) : '0px',
    style.fontVariationSettings ?? 'normal',
    style.fontFeatureSettings ?? 'normal',
    style.textRendering ?? 'auto',
    style.lang ?? 'inherit',
  ].join('\u0000');
}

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

interface FlatText {
  font: string;
  letterSpacing: number;
  fontVariationSettings: string | undefined;
  fontFeatureSettings: string | undefined;
  wordSpacing: number | string | undefined;
  textRendering: string | undefined;
  lang: string | undefined;
  color: Paint;
  align: CanvasTextAlign;
  baseline: CanvasTextBaseline;
  maxWidth: number | undefined;
  lineHeight: number;
  fontSize: number;
  strokeColor: Paint | undefined;
  strokeWidth: number | undefined;
  alpha: number | undefined;
  reveal: number | undefined;
}

function flattenText(style: Text): FlatText {
  const resolved = resolveTextStyle(style);
  return {
    font: fontStringFor(
      resolved.fontStyle,
      resolved.fontWeight,
      resolved.fontSize,
      resolved.fontFamily,
    ),
    letterSpacing: resolved.letterSpacing ?? 0,
    fontVariationSettings: resolved.fontVariationSettings,
    fontFeatureSettings: resolved.fontFeatureSettings,
    wordSpacing: resolved.wordSpacing,
    textRendering: resolved.textRendering,
    lang: resolved.lang,
    color: resolved.color ?? '#ffffff',
    align: resolved.align ?? 'center',
    baseline: resolved.baseline ?? 'middle',
    maxWidth: resolved.maxWidth,
    lineHeight: resolved.lineHeight ?? 1.25,
    fontSize: resolved.fontSize ?? 48,
    strokeColor: resolved.strokeColor,
    strokeWidth: resolved.strokeWidth,
    alpha: resolved.alpha,
    reveal: resolved.reveal,
  };
}

function setCtxString(ctx: CanvasRenderingContext2D, prop: string, value: string): void {
  if (!(prop in ctx)) {
    return;
  }
  const current = (ctx as unknown as Record<string, unknown>)[prop];
  if (current !== value) {
    (ctx as unknown as Record<string, unknown>)[prop] = value;
  }
}

function syncTextProps(ctx: CanvasRenderingContext2D, flat: FlatText): boolean {
  if (ctx.font !== flat.font) {
    ctx.font = flat.font;
  }
  setCtxString(ctx, 'fontVariationSettings', flat.fontVariationSettings ?? 'normal');
  setCtxString(ctx, 'fontFeatureSettings', flat.fontFeatureSettings ?? 'normal');
  setCtxString(
    ctx,
    'wordSpacing',
    flat.wordSpacing !== undefined ? cssLength(flat.wordSpacing) : '0px',
  );
  setCtxString(ctx, 'textRendering', flat.textRendering ?? 'auto');
  setCtxString(ctx, 'lang', flat.lang ?? 'inherit');
  if (!('letterSpacing' in ctx)) {
    return false;
  }
  setCtxString(ctx, 'letterSpacing', `${flat.letterSpacing}px`);
  return true;
}

function applyFlatStyle(ctx: CanvasRenderingContext2D, flat: FlatText): boolean {
  const nativeSpacing = syncTextProps(ctx, flat);
  if (ctx.textAlign !== flat.align) {
    ctx.textAlign = flat.align;
  }
  if (ctx.textBaseline !== flat.baseline) {
    ctx.textBaseline = flat.baseline;
  }
  const fill = resolvePaint(ctx, flat.color);
  if (ctx.fillStyle !== fill) {
    ctx.fillStyle = fill;
  }
  return nativeSpacing;
}

function applyTextState(ctx: CanvasRenderingContext2D, style: TextStyle): boolean {
  return syncTextProps(ctx, flattenText(style));
}

function drawLine(ctx: CanvasRenderingContext2D, line: string, [x, y]: Vec2, flat: FlatText): void {
  if (flat.strokeColor && flat.strokeWidth) {
    const stroke = resolvePaint(ctx, flat.strokeColor);
    if (ctx.strokeStyle !== stroke) {
      ctx.strokeStyle = stroke;
    }
    if (ctx.lineWidth !== flat.strokeWidth) {
      ctx.lineWidth = flat.strokeWidth;
    }
    if (ctx.lineJoin !== 'round') {
      ctx.lineJoin = 'round';
    }
    ctx.strokeText(line, x, y);
  }
  ctx.fillText(line, x, y);
}

function drawSpacedLine(
  ctx: CanvasRenderingContext2D,
  line: string,
  [x, y]: Vec2,
  flat: FlatText,
): void {
  const chars = Array.from(line);
  if (chars.length === 0) {
    return;
  }
  const spacing = flat.letterSpacing;
  const key = ctxTextKey(ctx);
  const widths = chars.map((char) => cachedMeasure(ctx, char, key));
  const total = widths.reduce((sum, width) => sum + width, 0) + spacing * chars.length;
  let cursor = x;
  if (flat.align === 'center') {
    cursor = x - total / 2;
  } else if (flat.align === 'right' || flat.align === 'end') {
    cursor = x - total;
  }
  if (ctx.textAlign !== 'left') {
    ctx.textAlign = 'left';
  }
  for (let index = 0; index < chars.length; index++) {
    drawLine(ctx, chars[index]!, [cursor, y], flat);
    cursor += widths[index]! + spacing;
  }
}

function revealedText(text: string, reveal: number | undefined): string {
  if (reveal === undefined || reveal >= 1) {
    return text;
  }
  const clamped = Math.min(1, Math.max(0, reveal));
  const chars = Array.from(text);
  return chars.slice(0, Math.ceil(chars.length * clamped)).join('');
}

function layoutLines(
  ctx: CanvasRenderingContext2D,
  visible: string,
  flat: FlatText,
  spacing: number,
): string[] {
  if (flat.maxWidth) {
    return wrapText(ctx, visible, flat.maxWidth, spacing);
  }
  return visible.indexOf('\n') === -1 ? [visible] : visible.split('\n');
}

function drawTextLines(
  ctx: CanvasRenderingContext2D,
  lines: readonly string[],
  at: Vec2,
  flat: FlatText,
): void {
  const manualSpacing = 'letterSpacing' in ctx ? 0 : flat.letterSpacing;
  const step = flat.fontSize * flat.lineHeight;
  const startY = at[1] - ((lines.length - 1) * step) / 2;
  for (let index = 0; index < lines.length; index++) {
    const point: Vec2 = [at[0], startY + index * step];
    if (manualSpacing !== 0) {
      drawSpacedLine(ctx, lines[index]!, point, flat);
    } else {
      drawLine(ctx, lines[index]!, point, flat);
    }
  }
}

interface TextSprite {
  canvas: CanvasImageSource;
  left: number;
  top: number;
  pixels: number;
}

const textSprites = new Map<string, TextSprite>();
const MAX_TEXT_SPRITES = 96;
const MAX_TEXT_PIXELS = 12_000_000;
let textSpritePixels = 0;
let textSpriteEpoch = -1;

function cacheableColor(color: Paint | undefined): boolean {
  return color === undefined || typeof color === 'string';
}

function identityTransform(ctx: CanvasRenderingContext2D): boolean {
  const reader = (
    ctx as unknown as { getTransform?: () => { a: number; b: number; c: number; d: number } }
  ).getTransform;
  if (typeof reader !== 'function') {
    return false;
  }
  const matrix = reader.call(ctx) as { a: number; b: number; c: number; d: number } | undefined;
  if (!matrix) {
    return false;
  }
  return matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1;
}

function cacheableContext(ctx: CanvasRenderingContext2D): boolean {
  if (!('letterSpacing' in ctx)) {
    return false;
  }
  if (typeof ctx.drawImage !== 'function') {
    return false;
  }
  const source = ctx.canvas as unknown;
  return typeof source === 'object' && source !== null;
}

function canCacheText(ctx: CanvasRenderingContext2D, flat: FlatText): boolean {
  if (!cacheableContext(ctx) || !identityTransform(ctx)) {
    return false;
  }
  if (!cacheableColor(flat.color) || !cacheableColor(flat.strokeColor)) {
    return false;
  }
  return flat.reveal === undefined || flat.reveal >= 1;
}

function optionalText(value: string | number | undefined): string {
  return value === undefined ? '' : String(value);
}

function paintKey(value: Paint | undefined): string {
  return typeof value === 'string' ? value : '';
}

function wordSpacingKey(value: number | string | undefined): string {
  return value === undefined ? '0px' : cssLength(value);
}

function spriteKey(text: string, flat: FlatText, at: Vec2): string {
  return [
    text,
    flat.font,
    flat.letterSpacing,
    wordSpacingKey(flat.wordSpacing),
    optionalText(flat.fontVariationSettings),
    optionalText(flat.fontFeatureSettings),
    optionalText(flat.textRendering),
    optionalText(flat.lang),
    paintKey(flat.color),
    flat.align,
    flat.baseline,
    optionalText(flat.maxWidth),
    flat.lineHeight,
    flat.fontSize,
    paintKey(flat.strokeColor),
    optionalText(flat.strokeWidth),
    at[0],
    at[1],
  ].join('\u0000');
}

interface SpriteBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function widestLine(ctx: CanvasRenderingContext2D, lines: string[], flat: FlatText): number {
  let widest = 0;
  for (const line of lines) {
    const width = measureText(ctx, line, {
      fontFamily: flat.font,
      fontSize: flat.fontSize,
      color: flat.color,
      letterSpacing: flat.letterSpacing,
    });
    if (width > widest) {
      widest = width;
    }
  }
  return widest;
}

function alignLeft(flat: FlatText, at: Vec2, widest: number): number {
  if (flat.align === 'center') {
    return at[0] - widest / 2;
  }
  if (flat.align === 'right' || flat.align === 'end') {
    return at[0] - widest;
  }
  return at[0];
}

function baselineExtent(flat: FlatText, size: number): { up: number; down: number } {
  if (flat.baseline === 'middle') {
    return { up: size * 0.8, down: size * 0.8 };
  }
  if (flat.baseline === 'top' || flat.baseline === 'hanging') {
    return { up: 0, down: size * 1.3 };
  }
  if (flat.baseline === 'bottom' || flat.baseline === 'ideographic') {
    return { up: size * 1.3, down: 0 };
  }
  return { up: size * 1.05, down: size * 0.35 };
}

function textBox(
  ctx: CanvasRenderingContext2D,
  text: string,
  at: Vec2,
  flat: FlatText,
): SpriteBox | undefined {
  const lines = layoutLines(ctx, text, flat, flat.letterSpacing);
  if (lines.length === 0) {
    return undefined;
  }
  const widest = widestLine(ctx, lines, flat);
  const size = flat.fontSize;
  const step = size * flat.lineHeight;
  const first = at[1] - ((lines.length - 1) * step) / 2;
  const last = first + (lines.length - 1) * step;
  const extent = baselineExtent(flat, size);
  const minX = alignLeft(flat, at, widest);
  const pad = Math.max(4, size * 0.2) + (flat.strokeWidth ?? 0) / 2;
  const left = Math.floor(minX - pad);
  const top = Math.floor(first - extent.up - pad);
  const width = Math.ceil(minX + widest + pad) - left;
  const height = Math.ceil(last + extent.down + pad) - top;
  if (width <= 0 || height <= 0 || width > 4096 || height > 4096) {
    return undefined;
  }
  return { left, top, width, height };
}

function drawRawText(ctx: CanvasRenderingContext2D, text: string, at: Vec2, flat: FlatText): void {
  ctx.save();
  const nativeSpacing = applyFlatStyle(ctx, flat);
  const lines = layoutLines(ctx, text, flat, nativeSpacing ? 0 : flat.letterSpacing);
  drawTextLines(ctx, lines, at, flat);
  ctx.restore();
}

function storeTextSprite(key: string, sprite: TextSprite): void {
  if (platformEpoch() !== textSpriteEpoch) {
    textSprites.clear();
    textSpritePixels = 0;
    textSpriteEpoch = platformEpoch();
  }
  while (
    textSprites.size >= MAX_TEXT_SPRITES ||
    textSpritePixels + sprite.pixels > MAX_TEXT_PIXELS
  ) {
    const oldest = textSprites.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    textSpritePixels -= textSprites.get(oldest)!.pixels;
    textSprites.delete(oldest);
  }
  textSprites.set(key, sprite);
  textSpritePixels += sprite.pixels;
}

function textSpriteFor(
  ctx: CanvasRenderingContext2D,
  text: string,
  at: Vec2,
  flat: FlatText,
): TextSprite | undefined {
  const key = spriteKey(text, flat, at);
  if (platformEpoch() !== textSpriteEpoch) {
    textSprites.clear();
    textSpritePixels = 0;
    textSpriteEpoch = platformEpoch();
  }
  const hit = textSprites.get(key);
  if (hit) {
    return hit;
  }
  const box = textBox(ctx, text, at, flat);
  if (!box) {
    return undefined;
  }
  const surface = createOffscreenSurface(box.width, box.height);
  if (!surface) {
    return undefined;
  }
  drawRawText(surface.ctx, text, [at[0] - box.left, at[1] - box.top], {
    ...flat,
    alpha: undefined,
  });
  const sprite: TextSprite = {
    canvas: surface.canvas,
    left: box.left,
    top: box.top,
    pixels: box.width * box.height,
  };
  storeTextSprite(key, sprite);
  return sprite;
}

export function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  at: Vec2,
  style: Text = {},
): void {
  const flat = flattenText(style);
  const visible = revealedText(text, flat.reveal);
  if (visible === '') {
    return;
  }
  if (canCacheText(ctx, flat)) {
    const sprite = textSpriteFor(ctx, visible, at, flat);
    if (sprite) {
      ctx.save();
      if (flat.alpha !== undefined) {
        ctx.globalAlpha *= flat.alpha;
      }
      ctx.drawImage(sprite.canvas, sprite.left, sprite.top);
      ctx.restore();
      return;
    }
  }
  ctx.save();
  if (flat.alpha !== undefined) {
    ctx.globalAlpha *= flat.alpha;
  }
  const nativeSpacing = applyFlatStyle(ctx, flat);
  const lines = layoutLines(ctx, visible, flat, nativeSpacing ? 0 : flat.letterSpacing);
  drawTextLines(ctx, lines, at, flat);
  ctx.restore();
}

export function measureText(ctx: CanvasRenderingContext2D, text: string, style: Text = {}): number {
  const resolved = resolveTextStyle(style);
  const key = textStateKey(resolved);
  const cached = lookupMeasure(ctx, key, text);
  if (cached !== undefined) {
    return cached;
  }
  ctx.save();
  const native = applyTextState(ctx, resolved);
  const spacing = resolved.letterSpacing ?? 0;
  const base = ctx.measureText(text).width;
  const width = native ? base : base + spacing * Array.from(text).length;
  ctx.restore();
  storeMeasure(ctx, key, text, width);
  return width;
}
