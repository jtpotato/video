/** @layout Place label component: design-bound frosted plate or plain stacked label */

import type { Vec2 } from '../core/camera.ts';
import type { PlaceLabelOptions, StopLabel } from '../draw/place-label.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import type { Component } from './types.ts';

export interface PlaceLabelProps {
  readonly at: Vec2;
  readonly label: StopLabel;
  readonly options?: PlaceLabelOptions;
}

export const placeLabel: Component<PlaceLabelProps> = ({ frame }, props) => {
  let rect: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const layout = frame.placeLabel(props.at, props.label, props.options ?? {});
    if (layout !== undefined) {
      rect = { ...layout, role: 'map-label', anchor: props.at };
    }
  });
  return rect;
};
