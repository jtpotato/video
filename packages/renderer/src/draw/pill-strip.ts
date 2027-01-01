/** @layout Line pill strip: card-backed row of colour-coded pills with ink-centred labels */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { drawFitBox, type FitBoxOptions, measureFitBox } from './fit-box.ts';
import type { PlateOptions } from './plate.ts';
import type { TextStyle } from './text.ts';

export interface PillStripEntry {
  readonly label: string;
  readonly colour: string;
}

export interface PillStripStyle {
  readonly fontFamily: string;
  readonly fontWeight?: number | string;
  readonly fontSize: number;
  readonly textColor?: string;
  readonly pillHeight: number;
  readonly pillRadius: number;
  readonly paddingX: number;
  readonly gap: number;
  readonly cardPadding: number;
  readonly plate?: PlateOptions;
}

export interface PillStripLayout {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const PILL_STRIP_PLATE: PlateOptions = {
  radius: 16,
  blur: 0,
  tint: '#ffffff',
  tintAlpha: 1,
  border: 'rgba(16, 21, 28, 0.16)',
  borderWidth: 1,
  shadowColor: 'rgba(16, 21, 28, 0.16)',
  shadowBlur: 18,
  shadowOffsetY: 6,
};

function pillTextStyle(style: PillStripStyle): TextStyle {
  return {
    fontSize: style.fontSize,
    weight: style.fontWeight ?? 700,
    fontFamily: style.fontFamily,
    color: style.textColor ?? '#ffffff',
  };
}

function pillFitOptions(style: PillStripStyle, colour: string): FitBoxOptions {
  return {
    paddingX: style.paddingX,
    minHeight: style.pillHeight,
    radius: style.pillRadius,
    fill: colour,
  };
}

export function measurePillStrip(
  frame: Frame,
  entries: readonly PillStripEntry[],
  style: PillStripStyle,
): { width: number; height: number } {
  const textStyle = pillTextStyle(style);
  const widths = entries.map(
    (entry) =>
      measureFitBox(
        frame,
        { text: entry.label, style: textStyle },
        pillFitOptions(style, entry.colour),
      ).width,
  );
  const total =
    widths.reduce((sum, width) => sum + width, 0) + style.gap * Math.max(0, entries.length - 1);
  return {
    width: total + style.cardPadding * 2,
    height: style.pillHeight + style.cardPadding * 2,
  };
}

export function drawPillStrip(
  frame: Frame,
  entries: readonly PillStripEntry[],
  style: PillStripStyle,
  at?: Vec2,
): PillStripLayout {
  const { width, height } = measurePillStrip(frame, entries, style);
  const x = at?.[0] ?? (frame.width - width) / 2;
  const y = at?.[1] ?? (frame.height - height) / 2;
  const textStyle = pillTextStyle(style);
  frame.plate([x, y, width, height], style.plate ?? PILL_STRIP_PLATE, () => {
    let cursor = x + style.cardPadding;
    for (const entry of entries) {
      const drawn = drawFitBox(
        frame,
        [cursor, y + style.cardPadding],
        { text: entry.label, style: textStyle },
        pillFitOptions(style, entry.colour),
      );
      cursor += drawn.width + style.gap;
    }
  });
  return { x, y, width, height };
}
