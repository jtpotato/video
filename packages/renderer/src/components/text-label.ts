/** @layout Text label component: design-default map text drawn in screen space */

import type { Vec2 } from '../core/camera.ts';
import type { TextStyle } from '../draw/text.ts';
import type { Component } from './types.ts';

export interface TextLabelProps {
  readonly text: string;
  readonly at: Vec2;
  readonly style?: TextStyle;
  readonly alpha?: number;
}

export const textLabel: Component<TextLabelProps> = ({ frame, design }, props) => {
  frame.screenSpace(() => {
    frame.text(props.text, props.at[0], props.at[1], {
      ...design.type.role.labelPrimary,
      ...props.style,
      ...(props.alpha === undefined ? {} : { alpha: props.alpha }),
    });
  });
};
