/** @layout Marker component: design-bound dot marker with optional pulse */

import type { Camera } from '../core/camera.ts';
import type { LonLat } from '../map/projection.ts';
import type { Component } from './types.ts';

export interface MarkerProps {
  readonly at: LonLat;
  readonly colour?: string;
  readonly radius?: number;
  readonly scale?: number;
  readonly pulse?: number;
  readonly camera?: Camera;
}

const DEFAULT_RADIUS = 24;

export const marker: Component<MarkerProps> = ({ frame, design }, props) => {
  frame.screenSpace(() => {
    frame.marker(props.at, undefined, {
      ...(props.camera === undefined ? {} : { camera: props.camera }),
      radius: (props.radius ?? DEFAULT_RADIUS) * (props.scale ?? 1),
      color: props.colour ?? design.colour.role.accent,
      ...(props.pulse === undefined ? {} : { pulse: props.pulse }),
    });
  });
};
