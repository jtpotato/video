/** @layout Featured callout component: plate with stop name and design-bound code chip above a pin */

import type { Frame } from '../core/frame.ts';
import type { DesignSystem } from '../design/types.ts';
import { drawFitBox, type FitBoxOptions, inkBaseline, measureFitBox } from '../draw/fit-box.ts';
import type { PlateOptions } from '../draw/plate.ts';
import type { TextStyle } from '../draw/text.ts';
import type { LonLat } from '../map/projection.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import { concentricRadius } from './radius.ts';
import type { Component } from './types.ts';

export interface FeaturedCalloutProps {
  readonly at: LonLat;
  readonly name: string;
  readonly code: string;
  readonly colour: string;
  readonly referenceZoom: number;
  readonly revealAt?: number;
}

const PAD_X = 14;
const PAD_Y = 10;
const PIN_CLEARANCE = 40;
const CHIP_GAP = 10;
const DEFAULT_CHIP_SIZE = 18;
const DEFAULT_HEIGHT_RATIO = 1.6;
const DEFAULT_CHIP_PAD_X = 9;
const DEFAULT_CHIP_RADIUS = 14;

interface CalloutMetrics {
  readonly nameStyle: TextStyle;
  readonly nameInk: ReturnType<Frame['measureTextInk']>;
  readonly chip: ReturnType<typeof measureFitBox>;
  readonly width: number;
  readonly height: number;
}

interface CalloutBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function ramp(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function chipStyle(design: DesignSystem): TextStyle {
  const code = design.components.code;
  return {
    fontSize: code.fontSize ?? DEFAULT_CHIP_SIZE,
    weight: code.fontWeight ?? 700,
    fontFamily: code.fontFamily ?? design.type.family.mono,
    color: code.color ?? '#ffffff',
  };
}

function chipOptions(design: DesignSystem, colour: string): FitBoxOptions {
  const code = design.components.code;
  const size = code.fontSize ?? DEFAULT_CHIP_SIZE;
  return {
    paddingX: code.paddingX ?? DEFAULT_CHIP_PAD_X,
    minHeight: Math.round(size * (code.heightRatio ?? DEFAULT_HEIGHT_RATIO)),
    radius: code.radius ?? DEFAULT_CHIP_RADIUS,
    fill: colour,
  };
}

function calloutMetrics(
  frame: Frame,
  design: DesignSystem,
  options: FeaturedCalloutProps,
): CalloutMetrics {
  const nameStyle = design.type.role.h3;
  const nameInk = frame.measureTextInk(options.name, nameStyle);
  const chip = measureFitBox(
    frame,
    { text: options.code, style: chipStyle(design) },
    chipOptions(design, options.colour),
  );
  const width = nameInk.width + CHIP_GAP + chip.width + PAD_X * 2;
  const height = Math.max(nameInk.height, chip.height) + PAD_Y * 2;
  return { nameStyle, nameInk, chip, width, height };
}

function calloutPlate(design: DesignSystem): PlateOptions {
  const chipRadius = design.components.code.radius ?? DEFAULT_CHIP_RADIUS;
  const padding = Math.min(PAD_X, PAD_Y);
  return {
    ...design.components.plate,
    radius: concentricRadius(chipRadius, padding),
    shadowBlur: 14,
    shadowOffsetY: 4,
  };
}

interface CalloutContentSpec {
  readonly design: DesignSystem;
  readonly options: FeaturedCalloutProps;
  readonly box: CalloutBox;
  readonly metrics: CalloutMetrics;
}

function drawCalloutContent(frame: Frame, spec: CalloutContentSpec): void {
  const { design, options, box, metrics } = spec;
  const cy = box.y + box.height / 2;
  frame.text(options.name, box.x + PAD_X, inkBaseline(metrics.nameInk, cy), {
    ...metrics.nameStyle,
    align: 'left',
    baseline: 'alphabetic',
  });
  const chipX = box.x + PAD_X + metrics.nameInk.width + CHIP_GAP;
  drawFitBox(
    frame,
    [chipX, cy - metrics.chip.height / 2],
    { text: options.code, style: chipStyle(design) },
    chipOptions(design, options.colour),
  );
}

export const featuredCallout: Component<FeaturedCalloutProps> = ({ frame, design }, options) => {
  const revealAt = options.revealAt ?? 0;
  const alpha = ramp((frame.time - revealAt) / design.motion.duration.fade);
  if (alpha <= 0.004) {
    return undefined;
  }
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const [x, y] = frame.screen(options.at, frame.camera);
    const metrics = calloutMetrics(frame, design, options);
    const box: CalloutBox = {
      x: x - metrics.width / 2,
      y: y - PIN_CLEARANCE - metrics.height,
      width: metrics.width,
      height: metrics.height,
    };
    frame.withAlpha(alpha, () => {
      frame.plate([box.x, box.y, box.width, box.height], calloutPlate(design), () => {
        drawCalloutContent(frame, { design, options, box, metrics });
      });
    });
    footprint = { ...box, role: 'callout' };
  });
  return footprint;
};
