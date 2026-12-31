/** @layout House style kit: demo palette, type scale, theme, and composed title/label layers */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, platformEpoch } from '../core/platform.ts';
import { blurCanvasRegion } from '../draw/blur.ts';
import { roundedRectPath, type ShapeStyle } from '../draw/shapes.ts';
import { drawText, type TextStyle } from '../draw/text.ts';
import type { Theme } from '../draw/theme.ts';

export const demoKit = {
  palette: {
    ink: '#0b0b0e',
    accent: '#ffb703',
    hot: '#ff5a36',
    muted: '#8e9199',
    paper: '#f5f0e6',
  },
  type: { hero: 220, title: 110, body: 44, label: 28 },
  fonts: {
    display: '"Instrument Serif", "Noto Sans", serif',
    mono: '"Noto Sans Mono", monospace',
    sans: '"Noto Sans", "Noto Sans KR", sans-serif',
  },
} as const;

const DEMO_SCALE = { heading: 64 } as const;

function demoFontSize(overrides: Partial<Theme['fontSize']> | undefined): Theme['fontSize'] {
  const { type } = demoKit;
  return {
    title: type.title,
    heading: DEMO_SCALE.heading,
    body: type.body,
    label: type.label,
    ...overrides,
  };
}

export function demoTheme(overrides: Partial<Theme> = {}): Partial<Theme> {
  const { palette, fonts } = demoKit;
  const fontSize = demoFontSize(overrides.fontSize);
  return {
    background: palette.ink,
    foreground: palette.paper,
    muted: palette.muted,
    accent: palette.accent,
    water: '#12151b',
    land: '#1a1d24',
    border: '#2e333d',
    grid: '#1e222a',
    plate: '#101116',
    plateBorder: 'rgba(245, 240, 230, 0.16)',
    fontSans: fonts.display,
    fontMono: fonts.mono,
    mapVariant: 'dark',
    ...overrides,
    fontSize,
  };
}

export function accentRule(
  f: Frame,
  rect: [number, number, number, number],
  style: ShapeStyle = {},
): void {
  f.rect(rect, { fill: demoKit.palette.accent, ...style });
}

export function heroText(f: Frame, text: string, at: Vec2, style: TextStyle = {}): void {
  const { palette, type, fonts } = demoKit;
  f.text(text, at[0], at[1], {
    font: fonts.display,
    size: type.hero,
    color: palette.paper,
    align: 'center',
    baseline: 'middle',
    ...style,
  });
}

export interface TitleBlockOptions {
  x?: number;
  y?: number;
  align?: CanvasTextAlign;
  titleSize?: number;
  subtitleSize?: number;
  color?: string;
  subtitleColor?: string;
  rule?: boolean;
  ruleColor?: string;
  alpha?: number;
}

interface TitleLayout {
  x: number;
  titleBaseline: number;
  subtitleBaseline: number;
  titleSize: number;
  subtitleSize: number;
  align: CanvasTextAlign;
}

function titleLayout(f: Frame, options: TitleBlockOptions): TitleLayout {
  const align = options.align ?? 'left';
  const titleSize = options.titleSize ?? demoKit.type.title;
  const subtitleSize = options.subtitleSize ?? demoKit.type.body;
  const titleBaseline = options.y ?? f.height * 0.55;
  const defaultX = align === 'center' ? f.width / 2 : f.width * 0.07;
  const descent = titleSize * 0.22;
  const gap = titleSize * 0.14;
  return {
    x: options.x ?? defaultX,
    titleBaseline,
    subtitleBaseline: titleBaseline + descent + gap + subtitleSize * 0.78,
    titleSize,
    subtitleSize,
    align,
  };
}

function ruleRect(layout: TitleLayout): [number, number, number, number] {
  const width = layout.titleSize * 1.25;
  const height = Math.max(6, layout.titleSize * 0.08);
  const offset =
    layout.align === 'center'
      ? width / 2
      : layout.align === 'right' || layout.align === 'end'
        ? width
        : 0;
  const y = layout.titleBaseline - layout.titleSize * 1.02 - height;
  return [layout.x - offset, y, width, height];
}

export function titleBlock(
  f: Frame,
  title: string,
  subtitle?: string,
  options: TitleBlockOptions = {},
): void {
  const layout = titleLayout(f, options);
  const { palette, fonts } = demoKit;
  if (options.rule !== false) {
    accentRule(f, ruleRect(layout), {
      fill: options.ruleColor ?? palette.accent,
      alpha: options.alpha,
    });
  }
  f.text(title, layout.x, layout.titleBaseline, {
    font: fonts.display,
    size: layout.titleSize,
    color: options.color ?? palette.paper,
    align: layout.align,
    baseline: 'alphabetic',
    alpha: options.alpha,
  });
  if (subtitle === undefined) {
    return;
  }
  f.text(subtitle, layout.x, layout.subtitleBaseline, {
    font: fonts.sans,
    size: layout.subtitleSize,
    color: options.subtitleColor ?? palette.muted,
    align: layout.align,
    baseline: 'alphabetic',
    alpha: options.alpha,
  });
}

export interface LabelPlateOptions {
  size?: number;
  align?: 'left' | 'center' | 'right';
  color?: string;
  tint?: string;
  border?: string;
  font?: string;
  letterSpacing?: number;
  alpha?: number;
}

function alignOffset(align: 'left' | 'center' | 'right', width: number): number {
  if (align === 'center') {
    return width / 2;
  }
  if (align === 'right') {
    return width;
  }
  return 0;
}

function labelPlateStyle(options: LabelPlateOptions): TextStyle {
  const { palette, fonts } = demoKit;
  return {
    fontFamily: options.font ?? fonts.mono,
    fontSize: options.size ?? demoKit.type.label,
    fontWeight: 500,
    color: options.color ?? palette.paper,
    baseline: 'middle',
    letterSpacing: options.letterSpacing ?? 1.5,
    alpha: options.alpha,
  };
}

interface PlateSprite {
  canvas: CanvasImageSource;
  margin: number;
  pixels: number;
}

const PLATE_SPRITES = new Map<string, PlateSprite>();
const MAX_PLATE_SPRITES = 64;
const MAX_PLATE_PIXELS = 8_000_000;
const PLATE_SHADOW_BLUR = 18;
const PLATE_SHADOW_OFFSET_Y = 6;
const PLATE_SHADOW_COLOR = 'rgba(0, 0, 0, 0.35)';
let plateSpritePixels = 0;
let plateSpriteEpoch = -1;
let plateBuildTime = -1;
let plateBuilds = 0;
const MAX_PLATE_BUILDS_PER_FRAME = 8;

function fontsLoaded(): boolean {
  const doc = (globalThis as { document?: { fonts?: { status?: string } } }).document;
  return doc?.fonts?.status === undefined || doc.fonts.status === 'loaded';
}

interface PlateBox {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

function paintPlateShadow(ctx: CanvasRenderingContext2D, box: PlateBox, margin: number): void {
  const rect = { x: margin, y: margin, width: box.width, height: box.height };
  ctx.save();
  ctx.shadowColor = PLATE_SHADOW_COLOR;
  ctx.shadowBlur = PLATE_SHADOW_BLUR;
  ctx.shadowOffsetY = PLATE_SHADOW_OFFSET_Y;
  ctx.fillStyle = '#000000';
  roundedRectPath(ctx, rect, box.radius);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.globalCompositeOperation = 'destination-out';
  roundedRectPath(ctx, rect, box.radius);
  ctx.fill();
  ctx.restore();
}

function paintPlateChrome(
  ctx: CanvasRenderingContext2D,
  box: PlateBox,
  margin: number,
  options: LabelPlateOptions,
): void {
  const tint = options.tint ?? demoKit.palette.ink;
  const border = options.border ?? 'rgba(245, 240, 230, 0.22)';
  ctx.save();
  roundedRectPath(ctx, { x: margin, y: margin, width: box.width, height: box.height }, box.radius);
  ctx.clip();
  ctx.globalAlpha = 0.84;
  ctx.fillStyle = tint;
  ctx.fillRect(margin, margin, box.width, box.height);
  ctx.restore();
  ctx.save();
  roundedRectPath(
    ctx,
    {
      x: margin + 0.5,
      y: margin + 0.5,
      width: box.width - 1,
      height: box.height - 1,
    },
    Math.max(0, box.radius - 0.5),
  );
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function plateSpriteKey(
  text: string,
  style: TextStyle,
  box: PlateBox,
  options: LabelPlateOptions,
): string {
  return [
    text,
    style.fontFamily ?? '',
    style.fontSize ?? '',
    style.fontWeight ?? '',
    typeof style.color === 'string' ? style.color : '',
    style.letterSpacing ?? '',
    box.width.toFixed(2),
    box.height,
    box.radius,
    options.tint ?? '',
    options.border ?? '',
  ].join('\u0000');
}

interface PlateJob {
  key: string;
  text: string;
  style: TextStyle;
  box: PlateBox;
  options: LabelPlateOptions;
}

function buildPlateSprite(job: PlateJob): PlateSprite | undefined {
  const { box, options } = job;
  const margin = Math.ceil(PLATE_SHADOW_BLUR * 2 + Math.abs(PLATE_SHADOW_OFFSET_Y)) + 2;
  const width = Math.ceil(box.width) + margin * 2;
  const height = Math.ceil(box.height) + margin * 2;
  if (width > 2048 || height > 2048) {
    return undefined;
  }
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    return undefined;
  }
  const ctx = surface.ctx;
  paintPlateShadow(ctx, box, margin);
  paintPlateChrome(ctx, box, margin, options);
  drawText(ctx, job.text, [margin + box.width / 2, margin + box.height / 2], {
    ...job.style,
    align: 'center',
    alpha: undefined,
  });
  const sprite: PlateSprite = { canvas: surface.canvas, margin, pixels: width * height };
  storePlateSprite(job.key, sprite);
  return sprite;
}

function storePlateSprite(key: string, sprite: PlateSprite): void {
  while (
    PLATE_SPRITES.size >= MAX_PLATE_SPRITES ||
    plateSpritePixels + sprite.pixels > MAX_PLATE_PIXELS
  ) {
    const oldest = PLATE_SPRITES.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    plateSpritePixels -= PLATE_SPRITES.get(oldest)!.pixels;
    PLATE_SPRITES.delete(oldest);
  }
  PLATE_SPRITES.set(key, sprite);
  plateSpritePixels += sprite.pixels;
}

interface PlateQuery {
  time: number;
  text: string;
  style: TextStyle;
  box: PlateBox;
  options: LabelPlateOptions;
}

function plateSprite(query: PlateQuery): PlateSprite | undefined {
  const { time, text, style, box, options } = query;
  if (platformEpoch() !== plateSpriteEpoch) {
    PLATE_SPRITES.clear();
    plateSpritePixels = 0;
    plateSpriteEpoch = platformEpoch();
  }
  const key = plateSpriteKey(text, style, box, options);
  const hit = PLATE_SPRITES.get(key);
  if (hit) {
    PLATE_SPRITES.delete(key);
    PLATE_SPRITES.set(key, hit);
    return hit;
  }
  if (time === plateBuildTime) {
    if (plateBuilds >= MAX_PLATE_BUILDS_PER_FRAME) {
      return undefined;
    }
    plateBuilds++;
  } else {
    plateBuildTime = time;
    plateBuilds = 1;
  }
  return buildPlateSprite({ key, text, style, box, options });
}

function canvasPlate(frame: Frame): boolean {
  const ctx = frame.ctx;
  if (typeof ctx.drawImage !== 'function' || typeof ctx.clip !== 'function') {
    return false;
  }
  const source = ctx.canvas as unknown;
  return typeof source === 'object' && source !== null;
}

function blurPlateBackdrop(frame: Frame, box: PlateBox): void {
  const { ctx } = frame;
  const pad = Math.ceil(16 * 2);
  const sx = Math.max(0, Math.floor(box.x - pad));
  const sy = Math.max(0, Math.floor(box.y - pad));
  const ex = Math.min(frame.width, Math.ceil(box.x + box.width + pad));
  const ey = Math.min(frame.height, Math.ceil(box.y + box.height + pad));
  ctx.save();
  roundedRectPath(ctx, box, box.radius);
  ctx.clip();
  blurCanvasRegion(ctx, { sx, sy, sw: ex - sx, sh: ey - sy }, 16);
  ctx.restore();
}

interface PlateSpec {
  style: TextStyle;
  align: 'left' | 'center' | 'right';
}

function plateGeometry(f: Frame, text: string, at: Vec2, spec: PlateSpec): PlateBox {
  const size = spec.style.fontSize ?? demoKit.type.label;
  const width = f.measureText(text, { ...spec.style, align: 'left' });
  const plateWidth = width + size * 1.5;
  const plateHeight = size * 2;
  return {
    x: at[0] - alignOffset(spec.align, plateWidth),
    y: at[1] - plateHeight / 2,
    width: plateWidth,
    height: plateHeight,
    radius: plateHeight / 2,
  };
}

function blitPlateSprite(
  f: Frame,
  sprite: PlateSprite,
  box: PlateBox,
  alpha: number | undefined,
): void {
  const { ctx } = f;
  ctx.save();
  if (alpha !== undefined) {
    ctx.globalAlpha *= alpha;
  }
  ctx.drawImage(
    sprite.canvas,
    Math.round(box.x - sprite.margin),
    Math.round(box.y - sprite.margin),
  );
  ctx.restore();
}

interface FallbackPlate {
  f: Frame;
  text: string;
  at: Vec2;
  box: PlateBox;
  style: TextStyle;
  options: LabelPlateOptions;
}

function fallbackPlate(job: FallbackPlate): void {
  const { f, box, options } = job;
  f.plate(
    box,
    {
      radius: box.radius,
      tint: options.tint ?? demoKit.palette.ink,
      tintAlpha: 0.84,
      border: options.border ?? 'rgba(245, 240, 230, 0.22)',
      alpha: options.alpha,
    },
    () => {
      f.text(job.text, box.x + box.width / 2, job.at[1], { ...job.style, align: 'center' });
    },
  );
}

export function labelPlate(
  f: Frame,
  text: string,
  at: Vec2,
  options: LabelPlateOptions = {},
): void {
  const style = labelPlateStyle(options);
  const box = plateGeometry(f, text, at, { style, align: options.align ?? 'left' });
  const sprite =
    canvasPlate(f) && fontsLoaded()
      ? plateSprite({ time: f.time, text, style, box, options })
      : undefined;
  if (!sprite) {
    fallbackPlate({ f, text, at, box, style, options });
    return;
  }
  if (f.record) {
    f.text(text, box.x + box.width / 2, at[1], { ...style, alpha: 0 });
  }
  blurPlateBackdrop(f, box);
  blitPlateSprite(f, sprite, box, options.alpha);
}
