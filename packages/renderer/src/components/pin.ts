/** @layout Pin component: design-bound map pin with optional label, pulse and glow */

import type { Camera } from '../core/camera.ts';
import type { PinStyle } from '../map/overlay.ts';
import type { LonLat } from '../map/projection.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import type { Component } from './types.ts';

export interface PinProps {
  readonly at: LonLat;
  readonly label?: string;
  readonly style?: Partial<PinStyle>;
  readonly scale?: number;
  readonly pulse?: number;
  readonly glow?: boolean;
  readonly camera?: Camera;
}

const DEFAULT_PIN_SIZE = 96;

export const pin: Component<PinProps> = ({ frame, design }, props) => {
  const style: PinStyle = { ...design.components.pin, ...props.style };
  delete style.metres;
  const size = (style.size ?? DEFAULT_PIN_SIZE) * (props.scale ?? 1);
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    frame.pin(props.at, props.label, {
      ...style,
      size,
      ...(props.camera === undefined ? {} : { camera: props.camera }),
      ...(props.pulse === undefined ? {} : { pulse: props.pulse }),
      ...(props.glow === undefined ? {} : { glow: props.glow }),
    });
    const [x, y] = frame.screen(props.at, props.camera ?? frame.camera);
    footprint = { x: x - size / 2, y: y - size, width: size, height: size, role: 'map' };
  });
  return footprint;
};
