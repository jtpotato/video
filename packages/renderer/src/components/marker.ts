/** @layout Marker component: design-bound dot marker with optional pulse */

import type { Camera } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { LonLat } from '../map/projection.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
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

function markerFootprint(frame: Frame, props: MarkerProps): LayoutFootprint {
  const [x, y] = frame.screen(props.at, props.camera ?? frame.camera);
  const radius = (props.radius ?? DEFAULT_RADIUS) * (props.scale ?? 1);
  return { x: x - radius, y: y - radius, width: radius * 2, height: radius * 2, role: 'map' };
}

export const marker: Component<MarkerProps> = ({ frame, design }, props) => {
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    frame.marker(props.at, undefined, {
      ...(props.camera === undefined ? {} : { camera: props.camera }),
      radius: (props.radius ?? DEFAULT_RADIUS) * (props.scale ?? 1),
      color: props.colour ?? design.colour.role.accent,
      ...(props.pulse === undefined ? {} : { pulse: props.pulse }),
    });
    footprint = markerFootprint(frame, props);
  });
  return footprint;
};
