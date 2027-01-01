/** @layout Pill strip component: design-bound card of colour-coded line pills with ink-centred labels */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { resolveColour } from '../design/tokens.ts';
import type { DesignSystem } from '../design/types.ts';
import { drawFitBox, type FitBoxOptions, measureFitBox } from '../draw/fit-box.ts';
import type { PlateOptions } from '../draw/plate.ts';
import type { TextStyle } from '../draw/text.ts';
import { type SlotName, slotPoint } from '../scene/slots.ts';
import { concentricRadius } from './radius.ts';
import type { Component } from './types.ts';

export interface PillStripEntry {
  readonly label: string;
  readonly colour: string;
}

export interface PillStripProps {
  readonly lines: readonly string[] | readonly PillStripEntry[];
  readonly at?: SlotName | Vec2;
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

function pillStyle(design: DesignSystem, scale: number): PillStripStyle {
  const tokens = design.components.pillStrip;
  const factor = tokens.sheetScale * scale;
  return {
    textStyle: {
      fontSize: Math.round(tokens.fontSize * factor),
      weight: tokens.fontWeight,
      fontFamily: tokens.fontFamily,
      color: resolveColour(design, 'onLine'),
    },
    pillHeight: Math.round(tokens.pillHeight * factor),
    pillRadius: Math.round(tokens.pillRadius * factor),
    paddingX: Math.round(tokens.paddingX * factor),
    gap: Math.round(tokens.gap * factor),
    cardPadding: Math.round(tokens.cardPadding * factor),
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
      colour: resolveColour(design, `line.${line}`),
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

function pillPlate(design: DesignSystem, style: PillStripStyle): PlateOptions {
  const tokens = design.components.pillStrip.plate;
  return {
    radius: concentricRadius(style.pillRadius, style.cardPadding),
    blur: tokens.blur,
    tint: resolveColour(design, 'plateTint'),
    tintAlpha: tokens.tintAlpha,
    border: resolveColour(design, 'plateEdge'),
    borderWidth: tokens.borderWidth,
    shadowColor: resolveColour(design, 'plateShadow'),
    shadowBlur: tokens.shadowBlur,
    shadowOffsetY: tokens.shadowOffsetY,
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
  if (Array.isArray(at)) {
    return at;
  }
  return slotPoint(design, frame, at ?? 'center', size);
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
  frame.plate([x, y, width, height], pillPlate(design, style), () => {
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
  let layout: PillStripLayout | undefined;
  frame.screenSpace(() => {
    layout = drawPillStrip(frame, design, props);
  });
  return layout === undefined ? undefined : { ...layout, role: 'pill' };
};
