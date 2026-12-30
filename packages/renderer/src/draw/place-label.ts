/** @layout Frosted-plate stacked place labels */

import type { Vec2 } from '../core/camera.ts';
import type { LabelRecord } from '../core/diagnostics.ts';
import type { Frame } from '../core/frame.ts';
import type { PlateOptions } from './plate.ts';
import { resolveTextStyle, type TextStyle } from './text.ts';

/** One- or two-line place name drawn inside a frosted plate. */
export interface PlaceLabel {
  /** Primary line, e.g. a local-script place name. */
  primary: string;
  /**
   * Optional secondary line, e.g. a Latin transliteration or elevation. When omitted
   * or empty, the plate draws a single centered primary line.
   */
  secondary?: string;
}

/** Coordinate space of a label offset. `'screen'` = raw screen pixels; `'map'` = multiplied by map scale. */
export type LabelSpace = 'screen' | 'map';

/**
 * Alias of `LabelSpace` kept for existing imports.
 *
 * @deprecated Use `LabelSpace`.
 */
export type LabelOffsetSpace = LabelSpace;

/** Any label slot: a plain string draws inline stroked text; a `PlaceLabel` draws a frosted plate. */
export type StopLabel = string | PlaceLabel;

/** Options for `drawPlaceLabel()` and `Frame.placeLabel()`. */
export interface PlaceLabelOptions {
  /**
   * Explicit offset from the anchor, clamped to the frame safe area. Screen pixels
   * by default; `'map'` space multiplies the offset by `scale` so the label keeps
   * its spacing relative to its scaled text and plate. Omit to place the plate
   * above the anchor with its bottom edge `offsetGap` screen pixels above it.
   */
  offset?: Vec2;
  /** Coordinate space of `offset` (default `'screen'`; `'map'` multiplies by `scale`). */
  offsetSpace?: LabelSpace;
  /** Screen-pixel gap above the anchor when `offset` is omitted (default 12). */
  offsetGap?: number;
  /** Overall opacity multiplier (default 1). */
  alpha?: number;
  /** Primary line style overrides. */
  primaryStyle?: TextStyle;
  /** Secondary line style overrides (ignored for single-line labels). */
  secondaryStyle?: TextStyle;
  /** Horizontal padding inside the plate in pixels (default 26). */
  paddingX?: number;
  /** Vertical padding inside the plate in pixels (default 16). */
  paddingY?: number;
  /** Gap between the two lines in pixels (default 6). */
  gap?: number;
  /** Plate options (radius, blur, tint, shadow, border). */
  plate?: PlateOptions;
  /** Map-scale override (default derived from the camera zoom). */
  scale?: number;
  /**
   * Record the plate label via `Frame.noteLabel()` (default true); false suppresses
   * recording when `drawLabel()` delegates a plate.
   *
   * @internal D5 recording hook.
   */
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

function labelStyles(
  frame: Frame,
  options: PlaceLabelOptions,
  scale: number,
): {
  primary: TextStyle;
  secondary: TextStyle;
} {
  const primary = mergeStyle(
    {
      fontSize: 40,
      weight: 800,
      fontFamily: '"Noto Sans KR", sans-serif',
      color: frame.theme.foreground,
    },
    options.primaryStyle,
  );
  const secondary = mergeStyle(
    {
      fontSize: 22,
      weight: 500,
      fontFamily: frame.theme.fontSans,
      color: frame.theme.muted,
      letterSpacing: 2.6,
    },
    options.secondaryStyle,
  );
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

function labelSize(
  frame: Frame,
  label: PlaceLabel,
  layout: LabelLayout,
): { width: number; height: number; gap: number } {
  const { styles, options, scale } = layout;
  const gap = (options.gap ?? 6) * scale;
  const padX = (options.paddingX ?? 26) * scale;
  const padY = (options.paddingY ?? 16) * scale;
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
  return options.offsetSpace === 'map' ? scale : 1;
}

function labelCenter(at: Vec2, options: PlaceLabelOptions, scale: number, height: number): Vec2 {
  if (options.offset !== undefined) {
    const factor = offsetFactor(options, scale);
    return [at[0] + options.offset[0] * factor, at[1] + options.offset[1] * factor];
  }
  return [at[0], at[1] - (options.offsetGap ?? 12) - height / 2];
}

/**
 * Draw a frosted-plate stacked place label centered at `at` plus the configured offset,
 * clamped inside the safe area. Text, padding, and plate scale with the camera zoom
 * (`scale`, default `frame.mapScale`); the offset uses the same scale in `'map'` space
 * (the default) or raw screen pixels in `'screen'` space (`options.offsetSpace`).
 */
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

function plateOptions(options: PlaceLabelOptions, scale: number): PlateOptions {
  return {
    radius: 16 * scale,
    shadowColor: 'rgba(28, 36, 48, 0.18)',
    shadowBlur: 16 * scale,
    shadowOffsetY: 5 * scale,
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

/**
 * Draw a frosted-plate place label centered at `at` plus the configured offset,
 * clamped inside the safe area. Text, padding, and plate scale with the camera zoom
 * (`scale`, default `frame.mapScale`); a string label draws a single primary line.
 * Omit `offset` to place the plate above `at` with its bottom edge `offsetGap`
 * screen pixels above it; explicit offsets are screen pixels unless `offsetSpace`
 * is `'map'`. Returns the drawn plate rect in screen pixels, or undefined when skipped.
 */
export function drawPlaceLabel(
  frame: Frame,
  at: Vec2,
  label: StopLabel,
  options: PlaceLabelOptions = {},
): LabelRecord['rect'] | undefined {
  if (!isOnScreen(frame, at)) {
    return undefined;
  }
  const resolved: PlaceLabel = typeof label === 'string' ? { primary: label } : label;
  const scale = options.scale ?? frame.mapScale;
  const styles = labelStyles(frame, options, scale);
  const { width, height, gap } = labelSize(frame, resolved, { styles, options, scale });
  const [cx, cy] = clampToSafe(frame, labelCenter(at, options, scale, height), width, height);
  const rect = { x: cx - width / 2, y: cy - height / 2, width, height };
  const alpha = options.alpha ?? 1;
  const draw: PlateDraw = { frame, label: resolved, styles, options, scale, cx, cy, gap };
  frame.withAlpha(alpha, () => {
    frame.plate([rect.x, rect.y, rect.width, rect.height], plateOptions(options, scale), () =>
      drawPlateContent(draw),
    );
  });
  if (alpha > 0 && options.recordLabel !== false) {
    frame.noteLabel({ text: plateLabelText(resolved), kind: 'plate', rect });
  }
  return rect;
}
