/** @layout Frosted-plate stacked place labels */

import type { Vec2 } from '../core/camera.ts';
import type { LabelRecord } from '../core/diagnostics.ts';
import type { Frame } from '../core/frame.ts';
import type { PlateOptions } from './plate.ts';
import { resolveTextStyle, type TextStyle } from './text.ts';

export interface PlaceLabel {
  primary: string;
  secondary?: string;
}

export type LabelSpace = 'screen' | 'map';

export type LabelOffsetSpace = LabelSpace;

export type LabelMode = 'screen' | 'camera' | 'world';

export interface LabelWorldOptions {
  mode?: LabelMode;
  height?: number;
  referenceZoom?: number;
}

export function isWorldLabel(options: LabelWorldOptions): boolean {
  return options.mode === 'world' || options.mode === 'camera';
}

export function worldLabelHeight(options: LabelWorldOptions): number {
  return options.mode === 'world' ? (options.height ?? 0) : 0;
}

export function worldLabelLift(frame: Frame, options: LabelWorldOptions): number {
  const height = worldLabelHeight(options);
  return height === 0 ? 0 : height * frame.mapScaleAt(height);
}

export function worldLabelFactor(frame: Frame, options: LabelWorldOptions): number {
  return frame.mapLabelScale(worldLabelHeight(options), options.referenceZoom);
}

export type StopLabel = string | PlaceLabel;

export interface PlaceLabelOptions extends LabelWorldOptions {
  offset?: Vec2;
  offsetSpace?: LabelSpace;
  offsetGap?: number;
  alpha?: number;
  primaryStyle?: TextStyle;
  secondaryStyle?: TextStyle;
  paddingX?: number;
  paddingY?: number;
  gap?: number;
  plate?: PlateOptions;
  scale?: number;
  recordLabel?: boolean;
}

function scaleStyle(style: TextStyle, scale: number): TextStyle {
  return {
    ...style,
    fontSize: (style.fontSize ?? 40) * scale,
    ...(style.letterSpacing === undefined ? {} : { letterSpacing: style.letterSpacing * scale }),
  };
}

function mergeStyle(base: TextStyle, override: TextStyle | undefined): TextStyle {
  return { ...base, ...resolveTextStyle(override) };
}

function defaultLabelStyles(frame: Frame): { primary: TextStyle; secondary: TextStyle } {
  const designed = frame.design?.components.label;
  return {
    primary: designed?.primaryStyle ?? {
      fontSize: 40,
      weight: 800,
      fontFamily: '"Noto Sans KR", sans-serif',
      color: frame.theme.foreground,
    },
    secondary: designed?.secondaryStyle ?? {
      fontSize: 22,
      weight: 500,
      fontFamily: frame.theme.fontSans,
      color: frame.theme.muted,
      letterSpacing: 2.6,
    },
  };
}

function labelStyles(
  frame: Frame,
  options: PlaceLabelOptions,
  scale: number,
): {
  primary: TextStyle;
  secondary: TextStyle;
} {
  const defaults = defaultLabelStyles(frame);
  const primary = mergeStyle(defaults.primary, options.primaryStyle);
  const secondary = mergeStyle(defaults.secondary, options.secondaryStyle);
  return { primary: scaleStyle(primary, scale), secondary: scaleStyle(secondary, scale) };
}

interface LabelLayout {
  styles: { primary: TextStyle; secondary: TextStyle };
  options: PlaceLabelOptions;
  scale: number;
}

function hasSecondary(label: PlaceLabel): label is PlaceLabel & { secondary: string } {
  return label.secondary !== undefined && label.secondary.length > 0;
}

function labelMetric(
  value: number | undefined,
  designed: number | undefined,
  fallback: number,
  scale: number,
): number {
  return (value ?? designed ?? fallback) * scale;
}

function labelSize(
  frame: Frame,
  label: PlaceLabel,
  layout: LabelLayout,
): { width: number; height: number; gap: number } {
  const { styles, options, scale } = layout;
  const designed = frame.design?.components.label;
  const gap = labelMetric(options.gap, designed?.gap, 6, scale);
  const padX = labelMetric(options.paddingX, designed?.paddingX, 26, scale);
  const padY = labelMetric(options.paddingY, designed?.paddingY, 16, scale);
  const primarySize = styles.primary.fontSize ?? 40 * scale;
  const secondarySize = styles.secondary.fontSize ?? 22 * scale;
  const primaryWidth = frame.measureText(label.primary, styles.primary);
  if (!hasSecondary(label)) {
    return { width: primaryWidth + padX * 2, height: primarySize + padY * 2, gap: 0 };
  }
  const width =
    Math.max(primaryWidth, frame.measureText(label.secondary, styles.secondary)) + padX * 2;
  return { width, height: primarySize + gap + secondarySize + padY * 2, gap };
}

function clampToSafe(frame: Frame, centre: Vec2, width: number, height: number): Vec2 {
  const { safe } = frame;
  const minX = safe.left + width / 2;
  const maxX = frame.width - safe.right - width / 2;
  const minY = safe.top + height / 2;
  const maxY = frame.height - safe.bottom - height / 2;
  const clamp = (value: number, lo: number, hi: number) =>
    lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, value));
  return [clamp(centre[0], minX, maxX), clamp(centre[1], minY, maxY)];
}

function isOnScreen(frame: Frame, at: Vec2): boolean {
  return at[0] >= 0 && at[0] <= frame.width && at[1] >= 0 && at[1] <= frame.height;
}

function offsetFactor(options: PlaceLabelOptions, scale: number): number {
  return options.offsetSpace === 'map' || isWorldLabel(options) ? scale : 1;
}

function labelCenter(at: Vec2, options: PlaceLabelOptions, scale: number, height: number): Vec2 {
  if (options.offset !== undefined) {
    const factor = offsetFactor(options, scale);
    return [at[0] + options.offset[0] * factor, at[1] + options.offset[1] * factor];
  }
  const gap = (options.offsetGap ?? 12) * (isWorldLabel(options) ? scale : 1);
  return [at[0], at[1] - gap - height / 2];
}

interface PlateDraw {
  frame: Frame;
  label: PlaceLabel;
  styles: { primary: TextStyle; secondary: TextStyle };
  options: PlaceLabelOptions;
  scale: number;
  cx: number;
  cy: number;
  gap: number;
}

function plateOptions(options: PlaceLabelOptions, scale: number, frame: Frame): PlateOptions {
  return {
    radius: 16 * scale,
    shadowColor: 'rgba(28, 36, 48, 0.18)',
    shadowBlur: 16 * scale,
    shadowOffsetY: 5 * scale,
    ...frame.design?.components.label.plate,
    ...options.plate,
  };
}

function drawPlateContent(draw: PlateDraw): void {
  const { frame, label, styles, scale, cx, cy, gap } = draw;
  const primarySize = styles.primary.fontSize ?? 40 * scale;
  const secondarySize = styles.secondary.fontSize ?? 22 * scale;
  const twoLines = hasSecondary(label);
  frame.text(label.primary, cx, twoLines ? cy - (secondarySize + gap) / 2 : cy, styles.primary);
  if (twoLines) {
    frame.text(label.secondary, cx, cy + (primarySize + gap) / 2, styles.secondary);
  }
}

function plateLabelText(label: PlaceLabel): string {
  return hasSecondary(label) ? `${label.primary} / ${label.secondary}` : label.primary;
}

function placeLabelScale(frame: Frame, options: PlaceLabelOptions, world: boolean): number {
  if (options.scale !== undefined) {
    return options.scale;
  }
  return world ? worldLabelFactor(frame, options) : frame.mapScale;
}

function placeLabelAnchorY(frame: Frame, at: Vec2, options: PlaceLabelOptions): number {
  return at[1] - (isWorldLabel(options) ? worldLabelLift(frame, options) : 0);
}

export function drawPlaceLabel(
  frame: Frame,
  at: Vec2,
  label: StopLabel,
  options: PlaceLabelOptions = {},
): LabelRecord['rect'] | undefined {
  const world = isWorldLabel(options);
  const anchor: Vec2 = [at[0], placeLabelAnchorY(frame, at, options)];
  if (!isOnScreen(frame, anchor)) {
    return undefined;
  }
  const resolved: PlaceLabel = typeof label === 'string' ? { primary: label } : label;
  const scale = placeLabelScale(frame, options, world);
  const styles = labelStyles(frame, options, scale);
  const { width, height, gap } = labelSize(frame, resolved, { styles, options, scale });
  const [cx, cy] = clampToSafe(frame, labelCenter(anchor, options, scale, height), width, height);
  const rect = { x: cx - width / 2, y: cy - height / 2, width, height };
  const alpha = options.alpha ?? 1;
  const draw: PlateDraw = { frame, label: resolved, styles, options, scale, cx, cy, gap };
  frame.withAlpha(alpha, () => {
    frame.plate(
      [rect.x, rect.y, rect.width, rect.height],
      plateOptions(options, scale, frame),
      () => drawPlateContent(draw),
    );
  });
  if (alpha > 0 && options.recordLabel !== false) {
    frame.noteLabel({ text: plateLabelText(resolved), kind: 'plate', rect });
  }
  return rect;
}
