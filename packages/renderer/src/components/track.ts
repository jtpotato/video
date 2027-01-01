/** @layout Track component: design-bound route track with casing and progress */

import type { Camera } from '../core/camera.ts';
import type { DesignSystem } from '../design/types.ts';
import type { LonLat } from '../map/projection.ts';
import type { TrackCasing } from '../map/transit.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import type { Component } from './types.ts';

export interface TrackProps {
  readonly points: readonly LonLat[];
  readonly colour?: string;
  readonly width?: number;
  readonly casing?: boolean | TrackCasing;
  readonly progress?: number;
  readonly dashed?: boolean;
  readonly camera?: Camera;
  readonly scale?: number;
}

function lineColour(design: DesignSystem): string {
  const first = Object.values(design.colour.role.line)[0];
  return first ?? design.colour.role.route;
}

function casingOf(
  design: DesignSystem,
  casing: TrackProps['casing'],
  factor: number,
): boolean | TrackCasing {
  if (casing === false) {
    return false;
  }
  if (typeof casing === 'object') {
    return casing;
  }
  const token = design.components.track.casing;
  if (token === undefined) {
    return false;
  }
  return { color: token.color, width: token.width * factor };
}

export const track: Component<TrackProps> = ({ frame, design }, props) => {
  const factor = props.scale ?? 1;
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const dash = props.dashed ? design.components.track.dash : undefined;
    frame.track([...props.points], {
      ...(props.camera === undefined ? {} : { camera: props.camera }),
      color: props.colour ?? lineColour(design),
      width: (props.width ?? design.components.track.width) * factor,
      casing: casingOf(design, props.casing, factor),
      progress: props.progress ?? 1,
      ...(dash === undefined ? {} : { lineDash: [...dash] }),
    });
    const screen = props.points.map((point) => frame.screen(point, props.camera ?? frame.camera));
    if (screen.length > 0) {
      const xs = screen.map((point) => point[0]);
      const ys = screen.map((point) => point[1]);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      footprint = {
        x: minX,
        y: minY,
        width: Math.max(...xs) - minX,
        height: Math.max(...ys) - minY,
        role: 'map',
      };
    }
  });
  return footprint;
};
