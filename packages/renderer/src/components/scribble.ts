/** @layout Scribble component: deterministic hand-drawn underline revealed by progress */

import { easeOutCubic } from '../core/animation.ts';
import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ColourToken, resolveColour } from '../design/tokens.ts';
import type { DesignSystem } from '../design/types.ts';
import { slicePolyline } from '../draw/shapes.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import type { Component } from './types.ts';

export interface ScribbleLineProps {
  readonly at: Vec2;
  readonly width: number;
  readonly colour: ColourToken;
  readonly progress: number;
  readonly seed?: number;
  readonly amplitude?: number;
  readonly lineWidth?: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ScribbleShape {
  readonly amplitude: number;
  readonly segments: number;
  readonly seed: number;
}

function scribblePoints(at: Vec2, width: number, shape: ScribbleShape): Vec2[] {
  const random = seededRandom(shape.seed);
  const points: Vec2[] = [];
  for (let index = 0; index <= shape.segments; index++) {
    const ratio = index / shape.segments;
    const jitter = (random() * 2 - 1) * shape.amplitude;
    const sway = Math.sin(ratio * Math.PI * 3) * shape.amplitude * 0.5;
    const lift = Math.sin(ratio * Math.PI) * shape.amplitude * 0.6;
    points.push([at[0] + ratio * width, at[1] + jitter + sway - lift]);
  }
  return points;
}

function strokeScribble(
  frame: Frame,
  design: DesignSystem,
  props: ScribbleLineProps,
): LayoutFootprint {
  const tokens = design.components.scribble;
  const amplitude = props.amplitude ?? tokens.amplitude;
  const lineWidth = props.lineWidth ?? tokens.lineWidth;
  const colour = resolveColour(design, props.colour);
  const points = scribblePoints(props.at, props.width, {
    amplitude,
    segments: tokens.segments,
    seed: props.seed ?? 7,
  });
  const revealed = slicePolyline(points, easeOutCubic(clamp01(props.progress)) * tokens.overshoot);
  if (revealed.length > 1) {
    frame.polyline(revealed, { stroke: colour, lineWidth, lineCap: 'round', lineJoin: 'round' });
  }
  return {
    x: props.at[0],
    y: props.at[1] - amplitude * 2,
    width: props.width,
    height: amplitude * 4 + lineWidth,
    role: 'other',
  };
}

export const scribbleLine: Component<ScribbleLineProps> = ({ frame, design }, props) => {
  if (props.progress <= 0) {
    return undefined;
  }
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    footprint = strokeScribble(frame, design, props);
  });
  return footprint;
};
