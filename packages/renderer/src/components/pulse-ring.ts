/** @layout Pulse ring component: expanding concentric rings anchored to a map point or screen point */

import { easeOutCubic } from '../core/animation.ts';
import type { Camera, Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ColourToken, resolveColour } from '../design/tokens.ts';
import type { DesignSystem } from '../design/types.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import type { Component } from './types.ts';

export interface PulseRingProps {
  readonly at: Vec2;
  readonly colour: ColourToken;
  readonly progress: number;
  readonly rings?: number;
  readonly anchor?: 'map' | 'screen';
  readonly camera?: Camera;
  readonly scale?: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function anchorPoint(frame: Frame, props: PulseRingProps): Vec2 {
  if (props.anchor === 'screen') {
    return props.at;
  }
  const point = frame.mapPoint(props.at, 0, props.camera);
  return [point.x, point.y];
}

function ringPhase(progress: number, index: number, count: number, period: number): number {
  const base = progress / period;
  return (((base + index / count) % 1) + 1) % 1;
}

function drawRings(frame: Frame, design: DesignSystem, props: PulseRingProps, centre: Vec2): void {
  const tokens = design.components.pulseRing;
  const count = props.rings ?? tokens.rings;
  const colour = resolveColour(design, props.colour);
  const factor = props.scale ?? 1;
  const baseRadius = tokens.radius * factor;
  for (let index = 0; index < count; index++) {
    const phase = ringPhase(props.progress, index, count, tokens.period);
    const radius = baseRadius * (1 + (tokens.maxScale - 1) * easeOutCubic(phase));
    const alpha = tokens.startAlpha * (1 - phase) ** 2;
    frame.circle(centre, radius, {
      stroke: colour,
      lineWidth: tokens.lineWidth * factor,
      alpha,
    });
  }
}

export const pulseRing: Component<PulseRingProps> = ({ frame, design }, props) => {
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const tokens = design.components.pulseRing;
    const centre = anchorPoint(frame, props);
    drawRings(frame, design, props, centre);
    const extent = tokens.radius * tokens.maxScale * (props.scale ?? 1);
    footprint = {
      x: centre[0] - extent,
      y: centre[1] - extent,
      width: extent * 2,
      height: extent * 2,
      role: 'marker',
      anchor: centre,
    };
  });
  return footprint;
};
