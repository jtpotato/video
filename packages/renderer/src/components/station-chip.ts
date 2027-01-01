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

function chipFill(design: DesignSystem, props: StationChipProps): string {
  const code = design.components.code;
  return props.colour ?? code.fill ?? design.components.station.color ?? design.colour.role.accent;
}

function chipText(design: DesignSystem, fontSize: number): TextStyle {
  const code = design.components.code;
  return {
    fontSize,
    weight: code.fontWeight,
    fontFamily: code.fontFamily,
    color: code.color,
  };
}

function chipStroke(design: DesignSystem, factor: number): FitBoxOptions {
  const code = design.components.code;
  if (code.stroke === undefined) {
    return {};
  }
  return { stroke: code.stroke, lineWidth: code.lineWidth * factor };
}

function chipOptions(
  design: DesignSystem,
  factor: number,
  fontSize: number,
  fill: string,
): FitBoxOptions {
  const code = design.components.code;
  return {
    paddingX: code.paddingX * factor,
    minWidth: code.minWidth * factor,
    minHeight: Math.round(fontSize * code.heightRatio),
    radius: code.radius * factor,
    fill,
    ...chipStroke(design, factor),
  };
}

function chipStyle(design: DesignSystem, props: StationChipProps): ChipStyle {
  const factor = props.scale ?? 1;
  const fontSize = design.components.code.fontSize * factor;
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
    footprint = { x, y, width: layout.width, height: layout.height, role: 'chip' };
  });
  return footprint;
};
