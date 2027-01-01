/** @layout Frosted-plate stacked place labels */

import { concentricRadius } from '../components/radius.ts';
import type { Vec2 } from '../core/camera.ts';
import type { LabelRecord } from '../core/diagnostics.ts';
import type { Frame } from '../core/frame.ts';
import { drawFitBox, type FitBoxLine, type FitBoxOptions, measureFitBox } from './fit-box.ts';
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

function labelContent(frame: Frame, label: PlaceLabel, layout: LabelLayout): FitBoxLine[] {
  const { styles, options, scale } = layout;
  const gap = labelMetric(options.gap, frame.design?.components.label.gap, 6, scale);
  const lines: FitBoxLine[] = [{ text: label.primary, style: styles.primary }];
  if (hasSecondary(label)) {
    lines.push({ text: label.secondary, style: styles.secondary, gap });
  }
  return lines;
}

function labelPadding(
  frame: Frame,
  options: PlaceLabelOptions,
  scale: number,
): { padX: number; padY: number } {
  const designed = frame.design?.components.label;
  return {
    padX: labelMetric(options.paddingX, designed?.paddingX, 26, scale),
    padY: labelMetric(options.paddingY, designed?.paddingY, 16, scale),
  };
}

function labelFitOptions(frame: Frame, options: PlaceLabelOptions, scale: number): FitBoxOptions {
  const { padX, padY } = labelPadding(frame, options, scale);
  return {
    paddingX: padX,
    paddingY: padY,
    plate: plateOptions(options, scale, frame),
  };
}

function clampToSafe(frame: Frame, centre: Vec2, width: number, height: number): Vec2 {
  const { safe } = frame;
  const margin = frame.design?.space.margin ?? 0;
  const left = Math.max(safe.left, margin);
  const right = Math.max(safe.right, margin);
  const top = Math.max(safe.top, margin);
  const bottom = Math.max(safe.bottom, margin);
  const minX = left + width / 2;
  const maxX = frame.width - right - width / 2;
  const minY = top + height / 2;
  const maxY = frame.height - bottom - height / 2;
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

function plateOptions(options: PlaceLabelOptions, scale: number, frame: Frame): PlateOptions {
  const { padY } = labelPadding(frame, options, scale);
  return {
    shadowColor: 'rgba(28, 36, 48, 0.18)',
    shadowBlur: 16 * scale,
    shadowOffsetY: 5 * scale,
    ...frame.design?.components.label.plate,
    ...options.plate,
    radius: concentricRadius(8 * scale, padY),
  };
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
  const content = labelContent(frame, resolved, { styles, options, scale });
  const fitOptions = labelFitOptions(frame, options, scale);
  const measured = measureFitBox(frame, content, fitOptions);
  const [cx, cy] = clampToSafe(
    frame,
    labelCenter(anchor, options, scale, measured.height),
    measured.width,
    measured.height,
  );
  const alpha = options.alpha ?? 1;
  const layout = drawFitBox(frame, [cx - measured.width / 2, cy - measured.height / 2], content, {
    ...fitOptions,
    alpha,
  });
  const rect = { x: layout.x, y: layout.y, width: layout.width, height: layout.height };
  if (alpha > 0 && options.recordLabel !== false) {
    frame.noteLabel({ text: plateLabelText(resolved), kind: 'plate', rect });
  }
  return rect;
}
