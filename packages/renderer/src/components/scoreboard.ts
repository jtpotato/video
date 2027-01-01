/** @layout Scoreboard component: dark corner plate with team rows, rolling counts and progress bars */

import type { Frame } from '../core/frame.ts';
import { type ColourToken, resolveColour } from '../design/tokens.ts';
import type { DesignSystem, DesignTextStyle } from '../design/types.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import { type SlotName, slotPlacement } from '../scene/slots.ts';
import { concentricRadius } from './radius.ts';
import type { Component } from './types.ts';

export interface ScoreboardRow {
  readonly name: string;
  readonly colour: ColourToken;
  readonly value: number;
  readonly progress?: number;
}

export interface ScoreboardProps {
  readonly title?: string;
  readonly rows: readonly ScoreboardRow[];
  readonly at?: SlotName;
  readonly reveal?: number;
  readonly valueProgress?: number;
  readonly scale?: number;
}

interface RowMetrics {
  readonly name: DesignTextStyle;
  readonly value: DesignTextStyle;
  readonly width: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function scaledStyle(style: DesignTextStyle, factor: number): DesignTextStyle {
  return {
    ...style,
    fontSize: style.fontSize * factor,
    ...(style.letterSpacing === undefined ? {} : { letterSpacing: style.letterSpacing * factor }),
  };
}

function rowStyles(design: DesignSystem, factor: number): Omit<RowMetrics, 'width'> {
  const onLine = resolveColour(design, 'onLine');
  return {
    name: { ...scaledStyle(design.type.role.body, factor), color: onLine },
    value: { ...scaledStyle(design.type.role.body, factor), weight: 700, color: onLine },
  };
}

function rowWidths(frame: Frame, design: DesignSystem, props: ScoreboardProps, factor: number) {
  const tokens = design.components.scoreboard;
  const styles = rowStyles(design, factor);
  let maxName = 0;
  let maxValue = 0;
  for (const row of props.rows) {
    maxName = Math.max(maxName, frame.measureText(row.name, styles.name));
    maxValue = Math.max(maxValue, frame.measureText(String(row.value), styles.value));
  }
  const content = tokens.swatchGap * factor + maxName + tokens.valueGap * factor + maxValue;
  return {
    width: Math.max(tokens.minWidth * factor, content + tokens.padding * factor * 2),
    styles,
  };
}

function boardHeight(design: DesignSystem, props: ScoreboardProps, factor: number): number {
  const tokens = design.components.scoreboard;
  const titleHeight =
    props.title === undefined ? 0 : design.type.role.caption.fontSize * factor * tokens.titleFactor;
  return tokens.padding * factor * 2 + titleHeight + props.rows.length * tokens.rowHeight * factor;
}

function boardPlate(design: DesignSystem) {
  const tokens = design.components.scoreboard;
  return {
    ...design.components.plate,
    radius: concentricRadius(design.scale.radius.sm, tokens.padding),
    tint: resolveColour(design, 'ink'),
    tintAlpha: tokens.darkAlpha,
    border: resolveColour(design, 'plateEdge'),
  };
}

interface BoardFrameSpec {
  readonly frame: Frame;
  readonly design: DesignSystem;
  readonly props: ScoreboardProps;
  readonly box: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly factor: number;
}

function drawBoardTitle(frame: Frame, design: DesignSystem, spec: BoardFrameSpec): number {
  const { props, box, factor } = spec;
  if (props.title === undefined) {
    return 0;
  }
  const tokens = design.components.scoreboard;
  const style = {
    ...scaledStyle(design.type.role.caption, factor),
    color: resolveColour(design, 'onLine'),
  };
  frame.text(props.title, box.x + tokens.padding * factor, box.y + tokens.padding * factor, {
    ...style,
    align: 'left',
    baseline: 'top',
  });
  return style.fontSize * tokens.titleFactor;
}

interface RowSpec {
  readonly frame: Frame;
  readonly design: DesignSystem;
  readonly board: BoardFrameSpec;
  readonly row: ScoreboardRow;
  readonly rowY: number;
  readonly colour: string;
  readonly roll: number;
}

function drawRowBar(spec: RowSpec, textX: number): void {
  const { frame, design, board, row, colour, roll } = spec;
  if (row.progress === undefined) {
    return;
  }
  const { box, factor } = board;
  const tokens = design.components.scoreboard;
  const barZone = tokens.barHeight * factor + tokens.barGap * factor;
  const trackY = spec.rowY + tokens.rowHeight * factor - barZone + tokens.barGap * factor;
  const trackWidth = box.x + box.width - tokens.padding * factor - textX;
  const barHeight = tokens.barHeight * factor;
  frame.roundedRect([textX, trackY, trackWidth, barHeight], barHeight / 2, {
    fill: resolveColour(design, 'onLine'),
    alpha: tokens.trackAlpha,
  });
  const fill = clamp01(row.progress) * roll;
  if (fill <= 0) {
    return;
  }
  const width = Math.max(barHeight, trackWidth * fill);
  frame.roundedRect([textX, trackY, width, barHeight], barHeight / 2, { fill: colour });
}

function drawRow(spec: RowSpec): void {
  const { frame, design, board, row, rowY, colour, roll } = spec;
  const { box, factor } = board;
  const tokens = design.components.scoreboard;
  const styles = rowStyles(design, factor);
  const barZone = tokens.barHeight * factor + tokens.barGap * factor;
  const cy = rowY + (tokens.rowHeight * factor - barZone) / 2;
  const swatchX = box.x + tokens.padding * factor + tokens.swatchRadius * factor;
  frame.circle([swatchX, cy], tokens.swatchRadius * factor, { fill: colour });
  const textX = box.x + tokens.padding * factor + tokens.swatchGap * factor;
  frame.text(row.name, textX, cy, { ...styles.name, align: 'left', baseline: 'middle' });
  frame.text(
    String(Math.round(row.value * roll)),
    box.x + box.width - tokens.padding * factor,
    cy,
    {
      ...styles.value,
      align: 'right',
      baseline: 'middle',
    },
  );
  drawRowBar(spec, textX);
}

function drawRows(
  frame: Frame,
  design: DesignSystem,
  spec: BoardFrameSpec,
  titleHeight: number,
): void {
  const tokens = design.components.scoreboard;
  const roll = design.motion.ease.enter(clamp01(spec.props.valueProgress ?? 1));
  const startY = spec.box.y + tokens.padding * spec.factor + titleHeight;
  spec.props.rows.forEach((row, index) => {
    const rowY = startY + index * tokens.rowHeight * spec.factor;
    drawRow({
      frame,
      design,
      board: spec,
      row,
      rowY,
      colour: resolveColour(design, row.colour),
      roll,
    });
  });
}

export const scoreboard: Component<ScoreboardProps> = ({ frame, design }, props) => {
  const factor = props.scale ?? 1;
  const tokens = design.components.scoreboard;
  const reveal = props.reveal ?? 1;
  if (reveal <= 0.004 || props.rows.length === 0) {
    return undefined;
  }
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const sized = rowWidths(frame, design, props, factor);
    const size = { width: sized.width, height: boardHeight(design, props, factor) };
    const slot = props.at ?? 'top-right';
    const placed = slotPlacement(design, frame.size, slot, size);
    const box = { x: placed.x, y: placed.y, ...size };
    const slide = clamp01(reveal / tokens.slide);
    const direction = slot.endsWith('right') ? 1 : -1;
    const offset = (1 - design.motion.ease.enter(slide)) * tokens.slideOffset * factor * direction;
    const alpha = clamp01(slide * 1.6);
    const spec: BoardFrameSpec = { frame, design, props, box, factor };
    frame.withAlpha(alpha, () => {
      frame.withTransform({ translate: [offset, 0] }, () => {
        frame.plate([box.x, box.y, box.width, box.height], boardPlate(design), () => {
          const titleHeight = drawBoardTitle(frame, design, spec);
          drawRows(frame, design, spec, titleHeight);
        });
      });
    });
    footprint = { x: box.x, y: box.y, width: box.width, height: box.height, role: 'legend' };
  });
  return footprint;
};
