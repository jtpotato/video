/** @layout Station marker component: design-bound transit station badge with optional code chip */

import type { Camera } from '../core/camera.ts';
import type { DesignSystem } from '../design/types.ts';
import type { LonLat } from '../map/projection.ts';
import type { StationCodeStyle } from '../map/transit.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import type { Component } from './types.ts';

export interface StationMarkerProps {
  readonly at: LonLat;
  readonly code?: string;
  readonly colour?: string;
  readonly scale?: number;
  readonly pulse?: number;
  readonly camera?: Camera;
}

function scaledCodeStyle(design: DesignSystem, scale: number): StationCodeStyle {
  const code = design.components.code;
  return {
    ...code,
    fontSize: (code.fontSize ?? 20) * scale,
    paddingX: (code.paddingX ?? 13) * scale,
    minWidth: (code.minWidth ?? 56) * scale,
    lineWidth: (code.lineWidth ?? 1.5) * scale,
    radius: (code.radius ?? 9) * scale,
  };
}

export const stationMarker: Component<StationMarkerProps> = ({ frame, design }, props) => {
  const factor = props.scale ?? 1;
  const station = design.components.station;
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    frame.station(props.at, undefined, {
      ...station,
      ...(props.camera === undefined ? {} : { camera: props.camera }),
      ...(props.colour === undefined ? {} : { color: props.colour }),
      radius: (station.radius ?? 14) * factor,
      ...(props.code === undefined
        ? {}
        : { code: props.code, codeStyle: scaledCodeStyle(design, factor) }),
      ...(props.pulse === undefined ? {} : { pulse: props.pulse }),
    });
    const [x, y] = frame.screen(props.at, props.camera ?? frame.camera);
    const radius = (station.radius ?? 14) * factor;
    footprint = {
      x: x - radius,
      y: y - radius,
      width: radius * 2,
      height: radius * 2,
      role: 'map',
    };
  });
  return footprint;
};
