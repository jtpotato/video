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

/** Options for `drawPlaceLabel()` and `Frame.placeLabel()`. */
export interface PlaceLabelOptions {
  /** Screen-pixel offset from the anchor point (default `[0, -120]`). */
  offset?: Vec2;
  /** Overall opacity multiplier (default 1). */
  alpha?: number;
  /** Primary line style overrides. */
  primaryStyle?: TextStyle;
  /** Secondary line style overrides. */
  secondaryStyle?: TextStyle;
  /** Horizontal padding inside the plate in pixels (default 28). */
  paddingX?: number;
  /** Vertical padding inside the plate in pixels (default 18). */
  paddingY?: number;
  /** Gap between the two lines in pixels (default 8). */
  gap?: number;
  /** Plate options (radius, blur, tint, shadow, border). */
  plate?: PlateOptions;
}

function mergeStyle(base: TextStyle, override: TextStyle | undefined): TextStyle {
  return { ...base, ...resolveTextStyle(override) };
}

function labelStyles(
  frame: Frame,
  options: PlaceLabelOptions,
): {
  primary: TextStyle;
  secondary: TextStyle;
} {
  const primary = mergeStyle(
    {
      fontSize: 46,
      weight: 800,
      fontFamily: '"Noto Sans KR", sans-serif',
      color: frame.theme.foreground,
    },
    options.primaryStyle,
  );
  const secondary = mergeStyle(
    {
      fontSize: 24,
      weight: 500,
      fontFamily: frame.theme.fontSans,
      color: frame.theme.muted,
      letterSpacing: 2.6,
    },
    options.secondaryStyle,
  );
  return { primary, secondary };
}

function labelSize(
  frame: Frame,
  label: PlaceLabel,
  styles: { primary: TextStyle; secondary: TextStyle },
  options: PlaceLabelOptions,
): { width: number; height: number; gap: number } {
  const gap = options.gap ?? 8;
  const padX = options.paddingX ?? 28;
  const padY = options.paddingY ?? 18;
  const primarySize = styles.primary.fontSize ?? 46;
  const secondarySize = styles.secondary.fontSize ?? 24;
  const width =
    Math.max(
      frame.measureText(label.primary, styles.primary),
      frame.measureText(label.secondary, styles.secondary),
    ) +
    padX * 2;
  return { width, height: primarySize + gap + secondarySize + padY * 2, gap };
}

/** Draw a frosted-plate stacked place label centered at `at` plus the configured offset. */
export function drawPlaceLabel(
  frame: Frame,
  at: Vec2,
  label: PlaceLabel,
  options: PlaceLabelOptions = {},
): void {
  const styles = labelStyles(frame, options);
  const { width, height, gap } = labelSize(frame, label, styles, options);
  const [ox, oy] = options.offset ?? [0, -120];
  const cx = at[0] + ox;
  const cy = at[1] + oy;
  const primarySize = styles.primary.fontSize ?? 46;
  const secondarySize = styles.secondary.fontSize ?? 24;
  frame.withAlpha(options.alpha ?? 1, () => {
    frame.plate(
      [cx - width / 2, cy - height / 2, width, height],
      {
        radius: 16,
        shadowColor: 'rgba(28, 36, 48, 0.18)',
        shadowBlur: 16,
        shadowOffsetY: 5,
        ...options.plate,
      },
      () => {
        frame.text(label.primary, cx, cy - (secondarySize + gap) / 2, styles.primary);
        frame.text(label.secondary, cx, cy + (primarySize + gap) / 2, styles.secondary);
      },
    );
  });
}
