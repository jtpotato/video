/** @layout Pill strip component: design-bound card of colour-coded line pills with ink-centred labels */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { DesignSystem } from '../design/types.ts';
import { drawFitBox, type FitBoxOptions, measureFitBox } from '../draw/fit-box.ts';
import type { PlateOptions } from '../draw/plate.ts';
import type { TextStyle } from '../draw/text.ts';
import { concentricRadius } from './radius.ts';
import type { Component } from './types.ts';

export interface PillStripEntry {
  readonly label: string;
  readonly colour: string;
}

export interface PillStripProps {
  readonly lines: readonly string[] | readonly PillStripEntry[];
  readonly at?: 'top-left' | 'top-right' | Vec2;
  readonly scale?: number;
}

export interface PillStripLayout {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface PillStripStyle {
  readonly textStyle: TextStyle;
  readonly pillHeight: number;
  readonly pillRadius: number;
  readonly paddingX: number;
  readonly gap: number;
  readonly cardPadding: number;
}

const SHEET_SCALE = 1.3;
const PILL_PAD_X = 18;
const PILL_GAP = 10;
const CARD_PAD = 12;
const DEFAULT_PILL_HEIGHT = 44;
const DEFAULT_PILL_RADIUS = 22;
const DEFAULT_FONT_SIZE = 20;

export const PILL_STRIP_PLATE: PlateOptions = {
  radius: concentricRadius(
    Math.round(DEFAULT_PILL_RADIUS * SHEET_SCALE),
    Math.round(CARD_PAD * SHEET_SCALE),
  ),
  blur: 0,
  tint: '#ffffff',
  tintAlpha: 1,
  border: 'rgba(16, 21, 28, 0.16)',
  borderWidth: 1,
  shadowColor: 'rgba(16, 21, 28, 0.16)',
  shadowBlur: 18,
  shadowOffsetY: 6,
};

function metric(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function pillStyle(design: DesignSystem, scale: number): PillStripStyle {
  const code = design.type.role.code;
  const marker = design.components.marker;
  const factor = SHEET_SCALE * scale;
  return {
    textStyle: {
      fontSize: Math.round(DEFAULT_FONT_SIZE * factor),
      weight: code.weight ?? 700,
      fontFamily: code.fontFamily ?? design.type.family.mono,
      color: '#ffffff',
    },
    pillHeight: Math.round(metric(marker.pillHeight, DEFAULT_PILL_HEIGHT) * factor),
    pillRadius: Math.round(metric(marker.pillRadius, DEFAULT_PILL_RADIUS) * factor),
    paddingX: Math.round(PILL_PAD_X * factor),
    gap: Math.round(PILL_GAP * factor),
    cardPadding: Math.round(CARD_PAD * factor),
  };
}

export interface PillStripGeometry {
  readonly pillRadius: number;
  readonly cardPadding: number;
  readonly cardRadius: number;
}

export function pillStripGeometry(design: DesignSystem, scale = 1): PillStripGeometry {
  const style = pillStyle(design, scale);
  return {
    pillRadius: style.pillRadius,
    cardPadding: style.cardPadding,
    cardRadius: concentricRadius(style.pillRadius, style.cardPadding),
  };
}

function resolveEntries(
  design: DesignSystem,
  lines: PillStripProps['lines'],
): readonly PillStripEntry[] {
  return lines.map((line) => {
    if (typeof line !== 'string') {
      return line;
    }
    return {
      label: line.toUpperCase(),
      colour: design.colour.role.line[line] ?? design.colour.role.muted,
    };
  });
}

function fitOptions(style: PillStripStyle, colour: string): FitBoxOptions {
  return {
    paddingX: style.paddingX,
    minHeight: style.pillHeight,
    radius: style.pillRadius,
    fill: colour,
  };
}

export function measurePillStrip(
  frame: Frame,
  design: DesignSystem,
  props: PillStripProps,
): { width: number; height: number } {
  const style = pillStyle(design, props.scale ?? 1);
  const entries = resolveEntries(design, props.lines);
  const widths = entries.map(
    (entry) =>
      measureFitBox(
        frame,
        { text: entry.label, style: style.textStyle },
        fitOptions(style, entry.colour),
      ).width,
  );
  const total =
    widths.reduce((sum, width) => sum + width, 0) + style.gap * Math.max(0, entries.length - 1);
  return {
    width: total + style.cardPadding * 2,
    height: style.pillHeight + style.cardPadding * 2,
  };
}

function resolveAt(
  frame: Frame,
  design: DesignSystem,
  at: PillStripProps['at'],
  size: { width: number; height: number },
): Vec2 {
  if (at === 'top-left') {
    return [design.space.margin, design.space.margin];
  }
  if (at === 'top-right') {
    return [frame.width - design.space.margin - size.width, design.space.margin];
  }
  if (Array.isArray(at)) {
    return at;
  }
  return [(frame.width - size.width) / 2, (frame.height - size.height) / 2];
}

export function drawPillStrip(
  frame: Frame,
  design: DesignSystem,
  props: PillStripProps,
): PillStripLayout {
  const style = pillStyle(design, props.scale ?? 1);
  const entries = resolveEntries(design, props.lines);
  const { width, height } = measurePillStrip(frame, design, props);
  const [x, y] = resolveAt(frame, design, props.at, { width, height });
  const plate = {
    ...PILL_STRIP_PLATE,
    radius: concentricRadius(style.pillRadius, style.cardPadding),
  };
  frame.plate([x, y, width, height], plate, () => {
    let cursor = x + style.cardPadding;
    for (const entry of entries) {
      const drawn = drawFitBox(
        frame,
        [cursor, y + style.cardPadding],
        { text: entry.label, style: style.textStyle },
        fitOptions(style, entry.colour),
      );
      cursor += drawn.width + style.gap;
    }
  });
  return { x, y, width, height };
}

export const pillStrip: Component<PillStripProps> = ({ frame, design }, props) => {
  frame.screenSpace(() => {
    drawPillStrip(frame, design, props);
  });
};
