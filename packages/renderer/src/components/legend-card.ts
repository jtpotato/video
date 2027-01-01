/** @layout Legend card component: frosted plate with colour swatches and design-bound row type */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { DesignSystem, DesignTextStyle } from '../design/types.ts';
import { drawFitBox, measureFitBox } from '../draw/fit-box.ts';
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

function scaledStyle(style: DesignTextStyle, factor: number): DesignTextStyle {
  return {
    ...style,
    fontSize: style.fontSize * factor,
    ...(style.letterSpacing === undefined ? {} : { letterSpacing: style.letterSpacing * factor }),
  };
}

function titleStyle(design: DesignSystem, factor: number): DesignTextStyle {
  return scaledStyle(design.type.role.h3, factor);
}

function rowLabelStyle(design: DesignSystem, factor: number): DesignTextStyle {
  return { ...scaledStyle(design.type.role.body, factor), color: design.colour.role.ink };
}

function rowValueStyle(design: DesignSystem, factor: number): DesignTextStyle {
  return { ...scaledStyle(design.type.role.body, factor), color: design.colour.role.muted };
}

function cardHeight(design: DesignSystem, rows: number, factor: number): number {
  const tokens = design.components.legendCard;
  const titleSize = titleStyle(design, factor).fontSize;
  return (
    tokens.padding * factor * 2 + titleSize * tokens.titleFactor + rows * tokens.rowHeight * factor
  );
}

function rowContent(frame: Frame, design: DesignSystem, row: LegendRow, factor: number) {
  const label = rowLabelStyle(design, factor);
  if (row.value === undefined) {
    return { text: row.label, style: label };
  }
  return [
    { text: row.label, style: label },
    {
      text: row.value,
      style: rowValueStyle(design, factor),
      gap: design.components.legendCard.valueGap * factor,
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
  const tokens = design.components.legendCard;
  const titleSize = titleStyle(design, factor).fontSize;
  let rowY = origin[1] + tokens.padding * factor + titleSize * tokens.titleFactor;
  for (const row of rows) {
    const height = tokens.rowHeight * factor;
    const content = rowContent(frame, design, row, factor);
    const measured = measureFitBox(frame, content, {});
    const alpha = highlight === undefined || highlight === row.label ? 1 : tokens.dimAlpha;
    const swatchX = origin[0] + tokens.padding * factor + tokens.swatchRadius * factor;
    const textX = origin[0] + tokens.padding * factor + tokens.swatchGap * factor;
    frame.withAlpha(alpha, () => {
      frame.circle([swatchX, rowY + height / 2], tokens.swatchRadius * factor, {
        fill: row.colour,
      });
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
  const tokens = design.components.legendCard;
  const title = titleStyle(design, factor);
  const titleWidth = props.title === undefined ? 0 : frame.measureText(props.title, title);
  const naturalWidth =
    Math.max(titleWidth, tokens.swatchGap * factor + rowWidth(frame, design, props.rows, factor)) +
    tokens.padding * factor * 2;
  const width = Math.max(tokens.minWidth * factor, naturalWidth);
  const height = cardHeight(design, props.rows.length, factor);
  const [x, y] = resolveAt(frame, design, props, { width, height });
  const plate = {
    ...design.components.plate,
    radius: concentricRadius(design.components.plate.radius, tokens.padding * factor),
  };
  frame.plate([x, y, width, height], plate, () => {
    if (props.title !== undefined) {
      frame.text(props.title, x + tokens.padding * factor, y + tokens.padding * factor, {
        ...title,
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
