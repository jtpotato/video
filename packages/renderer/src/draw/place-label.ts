/** @layout Frosted-plate stacked place labels */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { PlateOptions } from './plate.ts';
import { resolveTextStyle, type TextStyle } from './text.ts';

/** Two-line place name lockup drawn inside a frosted plate. */
export interface PlaceLabel {
  /** Primary line, e.g. a local-script place name. */
  primary: string;
  /** Secondary line, e.g. a Latin transliteration or elevation. */
  secondary: string;
}

/** Coordinate space of a place label offset. */
export type LabelOffsetSpace = 'map' | 'screen';

/** Options for `drawPlaceLabel()` and `Frame.placeLabel()`. */
export interface PlaceLabelOptions {
  /**
   * Offset from the anchor point (default `[0, -120]`), clamped to the frame safe area.
   * Scaled by `scale` (default `frame.mapScale`) in `'map'` space so the label keeps its
   * spacing relative to its scaled text and plate; raw screen pixels in `'screen'` space.
   */
  offset?: Vec2;
  /**
   * Coordinate space of `offset` (default `'map'`): `'map'` multiplies the offset by
   * `scale` with the label; `'screen'` uses unscaled screen pixels.
   */
  offsetSpace?: LabelOffsetSpace;
  /** Overall opacity multiplier (default 1). */
  alpha?: number;
  /** Primary line style overrides. */
  primaryStyle?: TextStyle;
  /** Secondary line style overrides. */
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
  const width =
    Math.max(
      frame.measureText(label.primary, styles.primary),
      frame.measureText(label.secondary, styles.secondary),
    ) +
    padX * 2;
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
  return (options.offsetSpace ?? 'map') === 'screen' ? 1 : scale;
}

/**
 * Draw a frosted-plate stacked place label centered at `at` plus the configured offset,
 * clamped inside the safe area. Text, padding, and plate scale with the camera zoom
 * (`scale`, default `frame.mapScale`); the offset uses the same scale in `'map'` space
 * (the default) or raw screen pixels in `'screen'` space (`options.offsetSpace`).
 */
export function drawPlaceLabel(
  frame: Frame,
  at: Vec2,
  label: PlaceLabel,
  options: PlaceLabelOptions = {},
): void {
  if (!isOnScreen(frame, at)) {
    return;
  }
  const scale = options.scale ?? frame.mapScale;
  const styles = labelStyles(frame, options, scale);
  const { width, height, gap } = labelSize(frame, label, { styles, options, scale });
  const [ox, oy] = options.offset ?? [0, -120];
  const factor = offsetFactor(options, scale);
  const [cx, cy] = clampToSafe(frame, [at[0] + ox * factor, at[1] + oy * factor], width, height);
  const primarySize = styles.primary.fontSize ?? 40 * scale;
  const secondarySize = styles.secondary.fontSize ?? 22 * scale;
  frame.withAlpha(options.alpha ?? 1, () => {
    frame.plate(
      [cx - width / 2, cy - height / 2, width, height],
      {
        radius: 16 * scale,
        shadowColor: 'rgba(28, 36, 48, 0.18)',
        shadowBlur: 16 * scale,
        shadowOffsetY: 5 * scale,
        ...options.plate,
      },
      () => {
        frame.text(label.primary, cx, cy - (secondarySize + gap) / 2, styles.primary);
        frame.text(label.secondary, cx, cy + (primarySize + gap) / 2, styles.secondary);
      },
    );
  });
}
