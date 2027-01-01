/** @layout Station code chip component: design-bound mono code badge centred by measured ink */

import type { Vec2 } from '../core/camera.ts';
import type { DesignSystem } from '../design/types.ts';
import { drawFitBox, type FitBoxOptions, measureFitBox } from '../draw/fit-box.ts';
import type { TextStyle } from '../draw/text.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import type { Component } from './types.ts';

export interface StationChipProps {
  readonly text: string;
  readonly at?: Vec2;
  readonly colour?: string;
  readonly scale?: number;
}

interface ChipStyle {
  readonly text: TextStyle;
  readonly fill: string;
  readonly options: FitBoxOptions;
}

const DEFAULT_FONT_SIZE = 20;
const DEFAULT_PAD_X = 13;
const DEFAULT_MIN_WIDTH = 56;
const DEFAULT_HEIGHT_RATIO = 1.7;
const DEFAULT_RADIUS = 9;

function chipFill(design: DesignSystem, props: StationChipProps): string {
  const code = design.components.code;
  return props.colour ?? code.fill ?? design.components.station.color ?? design.colour.role.accent;
}

function chipText(design: DesignSystem, fontSize: number): TextStyle {
  const code = design.components.code;
  return {
    fontSize,
    weight: code.fontWeight ?? 700,
    fontFamily: code.fontFamily ?? design.type.family.mono,
    color: code.color ?? '#ffffff',
  };
}

function chipStroke(design: DesignSystem, factor: number): FitBoxOptions {
  const code = design.components.code;
  if (code.stroke === undefined) {
    return {};
  }
  return { stroke: code.stroke, lineWidth: (code.lineWidth ?? 1.5) * factor };
}

function chipOptions(
  design: DesignSystem,
  factor: number,
  fontSize: number,
  fill: string,
): FitBoxOptions {
  const code = design.components.code;
  return {
    paddingX: (code.paddingX ?? DEFAULT_PAD_X) * factor,
    minWidth: (code.minWidth ?? DEFAULT_MIN_WIDTH) * factor,
    minHeight: Math.round(fontSize * (code.heightRatio ?? DEFAULT_HEIGHT_RATIO)),
    radius: (code.radius ?? DEFAULT_RADIUS) * factor,
    fill,
    ...chipStroke(design, factor),
  };
}

function chipStyle(design: DesignSystem, props: StationChipProps): ChipStyle {
  const factor = props.scale ?? 1;
  const fontSize = (design.components.code.fontSize ?? DEFAULT_FONT_SIZE) * factor;
  const fill = chipFill(design, props);
  return {
    text: chipText(design, fontSize),
    fill,
    options: chipOptions(design, factor, fontSize, fill),
  };
}

export const stationChip: Component<StationChipProps> = ({ frame, design }, props) => {
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const style = chipStyle(design, props);
    const content = { text: props.text, style: style.text };
    const layout = measureFitBox(frame, content, style.options);
    const x = props.at?.[0] ?? (frame.width - layout.width) / 2;
    const y = props.at?.[1] ?? (frame.height - layout.height) / 2;
    drawFitBox(frame, [x, y], content, style.options);
    footprint = { x, y, width: layout.width, height: layout.height, role: 'map' };
  });
  return footprint;
};
