/** @layout Featured callout component: plate with stop name and design-bound code chip above a pin */

import type { Frame } from '../core/frame.ts';
import type { DesignSystem } from '../design/types.ts';
import { drawFitBox, type FitBoxOptions, inkBaseline, measureFitBox } from '../draw/fit-box.ts';
import type { PlateOptions } from '../draw/plate.ts';
import type { TextStyle } from '../draw/text.ts';
import { type LonLat, lonLatToWorld } from '../map/projection.ts';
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
  const chip = design.components.callout.chip;
  return {
    fontSize: chip.fontSize,
    weight: chip.fontWeight,
    fontFamily: code.fontFamily,
    color: code.color,
  };
}

function chipOptions(design: DesignSystem, colour: string): FitBoxOptions {
  const chip = design.components.callout.chip;
  return {
    paddingX: chip.paddingX,
    minHeight: Math.round(chip.fontSize * chip.heightRatio),
    radius: chip.radius,
    fill: colour,
  };
}

function calloutMetrics(
  frame: Frame,
  design: DesignSystem,
  options: FeaturedCalloutProps,
): CalloutMetrics {
  const tokens = design.components.callout;
  const nameStyle = design.type.role.h3;
  const nameInk = frame.measureTextInk(options.name, nameStyle);
  const chip = measureFitBox(
    frame,
    { text: options.code, style: chipStyle(design) },
    chipOptions(design, options.colour),
  );
  const width = nameInk.width + tokens.chipGap + chip.width + tokens.paddingX * 2;
  const height = Math.max(nameInk.height, chip.height) + tokens.paddingY * 2;
  return { nameStyle, nameInk, chip, width, height };
}

function calloutPlate(design: DesignSystem): PlateOptions {
  const tokens = design.components.callout;
  return {
    ...design.components.plate,
    ...tokens.plate,
    radius: concentricRadius(tokens.chip.radius, Math.min(tokens.paddingX, tokens.paddingY)),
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
  const tokens = design.components.callout;
  const cy = box.y + box.height / 2;
  frame.text(options.name, box.x + tokens.paddingX, inkBaseline(metrics.nameInk, cy), {
    ...metrics.nameStyle,
    align: 'left',
    baseline: 'alphabetic',
  });
  const chipX = box.x + tokens.paddingX + metrics.nameInk.width + tokens.chipGap;
  drawFitBox(
    frame,
    [chipX, cy - metrics.chip.height / 2],
    { text: options.code, style: chipStyle(design) },
    chipOptions(design, options.colour),
  );
}

interface CalloutFrame {
  frame: Frame;
  design: DesignSystem;
  options: FeaturedCalloutProps;
  alpha: number;
  scale: number;
}

function drawScaledCallout(spec: CalloutFrame): LayoutFootprint {
  const { frame, design, options, alpha, scale } = spec;
  const tokens = design.components.callout;
  const anchor = frame.mapPoint(lonLatToWorld(options.at), 0);
  const metrics = calloutMetrics(frame, design, options);
  const box: CalloutBox = {
    x: -metrics.width / 2,
    y: -tokens.pinClearance - metrics.height,
    width: metrics.width,
    height: metrics.height,
  };
  const { ctx } = frame;
  ctx.save();
  ctx.translate(anchor.x, anchor.y);
  ctx.scale(scale, scale);
  frame.withAlpha(alpha, () => {
    frame.plate([box.x, box.y, box.width, box.height], calloutPlate(design), () => {
      drawCalloutContent(frame, { design, options, box, metrics });
    });
  });
  ctx.restore();
  return {
    x: anchor.x + box.x * scale,
    y: anchor.y + box.y * scale,
    width: box.width * scale,
    height: box.height * scale,
    role: 'callout',
  };
}

export const featuredCallout: Component<FeaturedCalloutProps> = ({ frame, design }, options) => {
  const revealAt = options.revealAt ?? 0;
  const alpha = ramp((frame.time - revealAt) / design.motion.duration.fade);
  const scale = frame.mapLabelScale(0, options.referenceZoom);
  if (alpha <= 0.004 || !(scale > 0)) {
    return undefined;
  }
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    footprint = drawScaledCallout({ frame, design, options, alpha, scale });
  });
  return footprint;
};
