/** @layout Marker component: design-bound dot marker with optional pulse */

import type { Camera } from '../core/camera.ts';
import type { DesignSystem } from '../design/types.ts';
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

function markerRadius(design: DesignSystem, props: MarkerProps): number {
  return (props.radius ?? design.components.marker.radius) * (props.scale ?? 1);
}

export const marker: Component<MarkerProps> = ({ frame, design }, props) => {
  const radius = markerRadius(design, props);
  frame.screenSpace(() => {
    frame.marker(props.at, undefined, {
      ...(props.camera === undefined ? {} : { camera: props.camera }),
      radius,
      color: props.colour ?? design.colour.role.accent,
      ...(props.pulse === undefined ? {} : { pulse: props.pulse }),
    });
  });
  return undefined;
};
