/** @layout House style kit: demo palette, type scale, theme, and composed title/label layers */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { ShapeStyle } from '../draw/shapes.ts';
import type { TextStyle } from '../draw/text.ts';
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
    font: options.font ?? fonts.mono,
    size: options.size ?? demoKit.type.label,
    weight: 500,
    color: options.color ?? palette.paper,
    baseline: 'middle',
    letterSpacing: options.letterSpacing ?? 1.5,
    alpha: options.alpha,
  };
}

export function labelPlate(
  f: Frame,
  text: string,
  at: Vec2,
  options: LabelPlateOptions = {},
): void {
  const style = labelPlateStyle(options);
  const size = style.fontSize ?? demoKit.type.label;
  const width = f.measureText(text, { ...style, align: 'left' });
  const plateWidth = width + size * 1.5;
  const plateHeight = size * 2;
  const x = at[0] - alignOffset(options.align ?? 'left', plateWidth);
  f.plate(
    { x, y: at[1] - plateHeight / 2, width: plateWidth, height: plateHeight },
    {
      radius: plateHeight / 2,
      tint: options.tint ?? demoKit.palette.ink,
      tintAlpha: 0.84,
      border: options.border ?? 'rgba(245, 240, 230, 0.22)',
      alpha: options.alpha,
    },
    () => {
      f.text(text, x + plateWidth / 2, at[1], { ...style, align: 'center' });
    },
  );
}
