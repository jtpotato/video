/** @layout Legend card component: frosted plate with colour swatches and design-bound row type */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { DesignSystem } from '../design/types.ts';
import type { TextStyle } from '../draw/text.ts';
import type { Component } from './types.ts';

export interface LegendRow {
  readonly label: string;
  readonly colour: string;
}

export interface LegendCardProps {
  readonly rows: readonly LegendRow[];
  readonly title?: string;
  readonly at?: Vec2;
  readonly scale?: number;
}

const CARD_WIDTH = 360;
const ROW_HEIGHT = 46;
const PAD = 24;
const SWATCH_RADIUS = 9;
const SWATCH_GAP = 30;
const TITLE_FACTOR = 1.6;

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

interface LegendRowsSpec {
  readonly design: DesignSystem;
  readonly rows: readonly LegendRow[];
  readonly origin: Vec2;
  readonly factor: number;
}

function drawLegendRows(frame: Frame, spec: LegendRowsSpec): void {
  const { design, rows, origin, factor } = spec;
  const rowStyle = scaledStyle(design.type.role.caption, factor);
  const titleSize = (design.type.role.eyebrow.fontSize ?? 20) * factor;
  let rowY = origin[1] + PAD * factor + titleSize * TITLE_FACTOR + (ROW_HEIGHT * factor) / 2;
  for (const row of rows) {
    frame.circle(
      [origin[0] + PAD * factor + SWATCH_RADIUS * factor, rowY],
      SWATCH_RADIUS * factor,
      {
        fill: row.colour,
      },
    );
    frame.text(row.label, origin[0] + PAD * factor + SWATCH_GAP * factor, rowY, {
      ...rowStyle,
      align: 'left',
      baseline: 'middle',
    });
    rowY += ROW_HEIGHT * factor;
  }
}

function drawLegendCard(
  frame: Frame,
  design: DesignSystem,
  props: LegendCardProps,
  factor: number,
): void {
  const width = CARD_WIDTH * factor;
  const height = cardHeight(design, props.rows.length, factor);
  const x = props.at?.[0] ?? (frame.width - width) / 2;
  const y = props.at?.[1] ?? (frame.height - height) / 2;
  const titleStyle = scaledStyle(design.type.role.eyebrow, factor);
  frame.plate([x, y, width, height], design.components.plate, () => {
    if (props.title !== undefined) {
      frame.text(props.title, x + PAD * factor, y + PAD * factor, {
        ...titleStyle,
        align: 'left',
        baseline: 'top',
      });
    }
    drawLegendRows(frame, { design, rows: props.rows, origin: [x, y], factor });
  });
}

export const legendCard: Component<LegendCardProps> = ({ frame, design }, props) => {
  frame.screenSpace(() => {
    drawLegendCard(frame, design, props, props.scale ?? 1);
  });
};
