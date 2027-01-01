/** @layout Text label component: design-default map text drawn in screen space */

import type { Vec2 } from '../core/camera.ts';
import type { TextStyle } from '../draw/text.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import type { Component } from './types.ts';

export interface TextLabelProps {
  readonly text: string;
  readonly at: Vec2;
  readonly style?: TextStyle;
  readonly alpha?: number;
}

export const textLabel: Component<TextLabelProps> = ({ frame, design }, props) => {
  const style = {
    ...design.type.role.h2,
    ...props.style,
    ...(props.alpha === undefined ? {} : { alpha: props.alpha }),
  };
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    frame.text(props.text, props.at[0], props.at[1], style);
    const ink = frame.measureTextInk(props.text, style);
    footprint = {
      x: props.at[0] - ink.width / 2,
      y: props.at[1] - ink.height / 2,
      width: ink.width,
      height: ink.height,
      role: 'map',
    };
  });
  return footprint;
};
