/** @layout Legend card component: frosted plate with colour swatches and design-bound row type */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { DesignSystem } from '../design/types.ts';
import { drawFitBox, measureFitBox } from '../draw/fit-box.ts';
import type { TextStyle } from '../draw/text.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import { concentricRadius } from './radius.ts';
import type { Component } from './types.ts';

export interface LegendRow {
  readonly label: string;
  readonly colour: string;
  readonly value?: string;
}

export type LegendCardPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface LegendCardProps {
  readonly rows: readonly LegendRow[];
  readonly title?: string;
  readonly position?: LegendCardPosition;
  readonly at?: Vec2;
  readonly highlight?: string;
  readonly scale?: number;
}

const CARD_MIN_WIDTH = 360;
const ROW_HEIGHT = 46;
const PAD = 24;
const SWATCH_RADIUS = 9;
const SWATCH_GAP = 30;
const TITLE_FACTOR = 1.6;
const VALUE_GAP = 2;

function scaledStyle(style: TextStyle, factor: number): TextStyle {
  const fontSize = (style.fontSize ?? 24) * factor;
  return {
    ...style,
    fontSize,
    ...(style.letterSpacing === undefined ? {} : { letterSpacing: style.letterSpacing * factor }),
  };
}

function cardHeight(design: DesignSystem, rows: number, factor: number): number {
  const titleSize = (design.type.role.eyebrow.fontSize ?? 20) * factor;
  return PAD * factor * 2 + titleSize * TITLE_FACTOR + rows * ROW_HEIGHT * factor;
}

function rowContent(frame: Frame, design: DesignSystem, row: LegendRow, factor: number) {
  const label = scaledStyle(design.type.role.caption, factor);
  if (row.value === undefined) {
    return { text: row.label, style: label };
  }
  return [
    { text: row.label, style: label },
    {
      text: row.value,
      style: scaledStyle(design.type.role.caption, factor),
      gap: VALUE_GAP * factor,
    },
  ];
}

function rowWidth(
  frame: Frame,
  design: DesignSystem,
  rows: readonly LegendRow[],
  factor: number,
): number {
  let width = 0;
  for (const row of rows) {
    const measured = measureFitBox(frame, rowContent(frame, design, row, factor), {});
    width = Math.max(width, measured.width);
  }
  return width;
}

function resolveAt(
  frame: Frame,
  design: DesignSystem,
  props: LegendCardProps,
  size: { width: number; height: number },
): Vec2 {
  if (props.at !== undefined) {
    return props.at;
  }
  const margin = design.space.margin;
  const position = props.position;
  if (position === undefined) {
    return [(frame.width - size.width) / 2, (frame.height - size.height) / 2];
  }
  const x = position.endsWith('right') ? frame.width - margin - size.width : margin;
  const y = position.startsWith('top') ? margin : frame.height - margin - size.height;
  return [x, y];
}

interface LegendRowsSpec {
  readonly design: DesignSystem;
  readonly rows: readonly LegendRow[];
  readonly origin: Vec2;
  readonly factor: number;
  readonly highlight?: string;
}

function drawLegendRows(frame: Frame, spec: LegendRowsSpec): void {
  const { design, rows, origin, factor, highlight } = spec;
  const titleSize = (design.type.role.eyebrow.fontSize ?? 20) * factor;
  let rowY = origin[1] + PAD * factor + titleSize * TITLE_FACTOR;
  for (const row of rows) {
    const height = ROW_HEIGHT * factor;
    const content = rowContent(frame, design, row, factor);
    const measured = measureFitBox(frame, content, {});
    const alpha = highlight === undefined || highlight === row.label ? 1 : 0.5;
    const swatchX = origin[0] + PAD * factor + SWATCH_RADIUS * factor;
    const textX = origin[0] + PAD * factor + SWATCH_GAP * factor;
    frame.withAlpha(alpha, () => {
      frame.circle([swatchX, rowY + height / 2], SWATCH_RADIUS * factor, { fill: row.colour });
      drawFitBox(frame, [textX, rowY + (height - measured.height) / 2], content, {});
    });
    rowY += height;
  }
}

function drawLegendCard(
  frame: Frame,
  design: DesignSystem,
  props: LegendCardProps,
  factor: number,
): LayoutFootprint {
  const titleStyle = scaledStyle(design.type.role.eyebrow, factor);
  const titleWidth = props.title === undefined ? 0 : frame.measureText(props.title, titleStyle);
  const naturalWidth =
    Math.max(titleWidth, SWATCH_GAP * factor + rowWidth(frame, design, props.rows, factor)) +
    PAD * factor * 2;
  const width = Math.max(CARD_MIN_WIDTH * factor, naturalWidth);
  const height = cardHeight(design, props.rows.length, factor);
  const [x, y] = resolveAt(frame, design, props, { width, height });
  const plate = {
    ...design.components.plate,
    radius: concentricRadius(design.components.plate.radius ?? 0, PAD * factor),
  };
  frame.plate([x, y, width, height], plate, () => {
    if (props.title !== undefined) {
      frame.text(props.title, x + PAD * factor, y + PAD * factor, {
        ...titleStyle,
        align: 'left',
        baseline: 'top',
      });
    }
    drawLegendRows(frame, {
      design,
      rows: props.rows,
      origin: [x, y],
      factor,
      ...(props.highlight === undefined ? {} : { highlight: props.highlight }),
    });
  });
  return { x, y, width, height, role: 'legend' };
}

export const legendCard: Component<LegendCardProps> = ({ frame, design }, props) => {
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    footprint = drawLegendCard(frame, design, props, props.scale ?? 1);
  });
  return footprint;
};
