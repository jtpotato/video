/** @layout Marker component: design-bound dot marker with optional pulse */

import type { Camera } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { DesignSystem } from '../design/types.ts';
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

function markerRadius(design: DesignSystem, props: MarkerProps): number {
  return (props.radius ?? design.components.marker.radius) * (props.scale ?? 1);
}

function markerFootprint(frame: Frame, radius: number, props: MarkerProps): LayoutFootprint {
  const [x, y] = frame.screen(props.at, props.camera ?? frame.camera);
  return { x: x - radius, y: y - radius, width: radius * 2, height: radius * 2, role: 'map' };
}

export const marker: Component<MarkerProps> = ({ frame, design }, props) => {
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const radius = markerRadius(design, props);
    frame.marker(props.at, undefined, {
      ...(props.camera === undefined ? {} : { camera: props.camera }),
      radius,
      color: props.colour ?? design.colour.role.accent,
      ...(props.pulse === undefined ? {} : { pulse: props.pulse }),
    });
    footprint = markerFootprint(frame, radius, props);
  });
  return footprint;
};
