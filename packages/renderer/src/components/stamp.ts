/** @layout Stamp component: rotated impact stamp with burst lines, timer chip and camera shake hint */

import { easeOutCubic } from '../core/animation.ts';
import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ColourToken, resolveColour } from '../design/tokens.ts';
import type { DesignSystem } from '../design/types.ts';
import { drawFitBox, measureFitBox } from '../draw/fit-box.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import { type SlotName, slotPoint } from '../scene/slots.ts';
import { concentricRadius } from './radius.ts';
import type { Component } from './types.ts';

export interface StampProps {
  readonly text: string;
  readonly sublabel?: string;
  readonly colour: ColourToken;
  readonly at: SlotName | Vec2;
  readonly progress: number;
  readonly scale?: number;
  readonly variant?: 'plate' | 'outline';
}

interface StampPose {
  readonly scale: number;
  readonly alpha: number;
  readonly rotate: number;
}

interface StampBox {
  readonly width: number;
  readonly height: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function stampPose(design: DesignSystem, progress: number): StampPose {
  const tokens = design.components.stamp;
  const p = clamp01(progress);
  if (p < tokens.slam) {
    const eased = easeOutCubic(p / tokens.slam);
    return {
      scale: tokens.overshoot + (1 - tokens.overshoot) * eased,
      alpha: clamp01(p / (tokens.slam * 0.5)),
      rotate: tokens.tilt * (1.6 - 0.6 * eased),
    };
  }
  if (p > 1 - tokens.exit) {
    const eased = easeOutCubic((p - (1 - tokens.exit)) / tokens.exit);
    return { scale: 1 - 0.18 * eased, alpha: 1 - eased, rotate: tokens.tilt };
  }
  return { scale: 1, alpha: 1, rotate: tokens.tilt };
}

export function stampShake(design: DesignSystem, progress: number): Vec2 {
  const tokens = design.components.stamp;
  const t = clamp01(progress / tokens.shakeDecay);
  if (t >= 1) {
    return [0, 0];
  }
  const amp = tokens.shakePixels * (1 - t) ** 2;
  return [amp * Math.cos(t * Math.PI * 3), amp * Math.sin(t * Math.PI * 2) * 0.6];
}

function wordStyle(design: DesignSystem, factor: number) {
  const tokens = design.components.stamp;
  return {
    fontSize: tokens.fontSize * factor,
    weight: tokens.fontWeight,
    fontFamily: tokens.fontFamily,
    color: resolveColour(design, 'onLine'),
    letterSpacing: tokens.letterSpacing * factor,
  };
}

function chipStyle(design: DesignSystem, factor: number) {
  const tokens = design.components.stamp;
  return {
    fontSize: tokens.sublabelFontSize * factor,
    weight: tokens.sublabelFontWeight,
    fontFamily: tokens.fontFamily,
    color: resolveColour(design, 'onLine'),
  };
}

function boxSize(frame: Frame, design: DesignSystem, props: StampProps, factor: number): StampBox {
  const tokens = design.components.stamp;
  const textWidth = frame.measureText(props.text, wordStyle(design, factor));
  return {
    width: textWidth + tokens.paddingX * factor * 2,
    height: tokens.fontSize * factor * 1.12 + tokens.paddingY * factor * 2,
  };
}

function resolveCentre(
  frame: Frame,
  design: DesignSystem,
  at: SlotName | Vec2,
  size: { width: number; height: number },
): Vec2 {
  if (Array.isArray(at)) {
    return at;
  }
  const [x, y] = slotPoint(design, frame, at, size);
  return [x + size.width / 2, y + size.height / 2];
}

function drawBurst(frame: Frame, design: DesignSystem, props: StampProps, box: StampBox): void {
  const tokens = design.components.stamp;
  const factor = props.scale ?? 1;
  const colour = resolveColour(design, props.colour);
  const phase = clamp01(clamp01(props.progress) / (tokens.slam * 2.4));
  const halfDiagonal = Math.hypot(box.width, box.height) / 2;
  const inner = halfDiagonal * (1.04 + 0.12 * phase);
  const outer = inner + tokens.burstLength * factor * easeOutCubic(phase);
  const alpha = (1 - phase) * 0.9;
  for (let index = 0; index < tokens.burstCount; index++) {
    const angle = (index / tokens.burstCount) * Math.PI * 2 + (index % 2) * 0.1;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    frame.line([dx * inner, dy * inner], [dx * outer, dy * outer], {
      stroke: colour,
      lineWidth: tokens.burstWidth * factor,
      alpha,
    });
  }
}

function drawStampBody(frame: Frame, design: DesignSystem, props: StampProps, box: StampBox): void {
  const tokens = design.components.stamp;
  const factor = props.scale ?? 1;
  const colour = resolveColour(design, props.colour);
  const halfW = box.width / 2;
  const halfH = box.height / 2;
  const outerPad = tokens.borderWidth * factor * 1.6;
  frame.roundedRect(
    [-halfW - outerPad, -halfH - outerPad, box.width + outerPad * 2, box.height + outerPad * 2],
    concentricRadius(tokens.radius * factor, outerPad),
    { stroke: colour, lineWidth: tokens.borderWidth * factor },
  );
  frame.roundedRect([-halfW, -halfH, box.width, box.height], tokens.radius * factor, {
    fill: colour,
    stroke: colour,
    lineWidth: tokens.borderWidth * factor,
  });
  const inset = tokens.innerGap * factor;
  frame.roundedRect(
    [-halfW + inset, -halfH + inset, box.width - inset * 2, box.height - inset * 2],
    concentricRadius(tokens.radius * factor, 0),
    { stroke: resolveColour(design, 'onLine'), lineWidth: tokens.borderWidth * factor * 0.4 },
  );
  frame.text(props.text, 0, 0, {
    ...wordStyle(design, factor),
    align: 'center',
    baseline: 'middle',
  });
}

function drawSublabel(frame: Frame, design: DesignSystem, props: StampProps, box: StampBox): void {
  if (props.sublabel === undefined) {
    return;
  }
  const tokens = design.components.stamp;
  const factor = props.scale ?? 1;
  const style = chipStyle(design, factor);
  const options = {
    paddingX: tokens.sublabelPaddingX * factor,
    minHeight: tokens.sublabelFontSize * factor * tokens.sublabelHeightRatio,
    radius: tokens.sublabelRadius * factor,
    fill: resolveColour(design, 'ink'),
  };
  const chip = measureFitBox(frame, { text: props.sublabel, style }, options);
  const top = box.height / 2 + tokens.sublabelGap * factor;
  drawFitBox(frame, [-chip.width / 2, top], { text: props.sublabel, style }, options);
}

function stampExtent(design: DesignSystem, props: StampProps, box: StampBox): number {
  const tokens = design.components.stamp;
  const factor = props.scale ?? 1;
  const subHeight =
    props.sublabel === undefined
      ? 0
      : tokens.sublabelGap * factor + tokens.sublabelFontSize * factor * tokens.sublabelHeightRatio;
  const halfHeight = (box.height + subHeight) / 2;
  return Math.hypot(box.width / 2, halfHeight) + tokens.burstLength * factor + tokens.borderWidth;
}

function outlineStyle(design: DesignSystem, factor: number) {
  const tokens = design.components.stamp;
  return {
    fontSize: (tokens.outlineFontSize ?? tokens.fontSize) * factor,
    weight: tokens.fontWeight,
    fontFamily: tokens.fontFamily,
    color: resolveColour(design, 'onLine'),
    strokeColor: resolveColour(design, 'accent'),
    strokeWidth: (tokens.outlineStrokeWidth ?? tokens.borderWidth) * factor,
    letterSpacing: tokens.letterSpacing * factor,
  };
}

function drawOutlineStamp(
  frame: Frame,
  design: DesignSystem,
  ctx: { props: StampProps; centre: Vec2; factor: number },
): LayoutFootprint {
  const { props, centre, factor } = ctx;
  const tokens = design.components.stamp;
  const colour = resolveColour(design, props.colour);
  const style = { ...outlineStyle(design, factor), strokeColor: colour };
  const lines = props.text.split('\n');
  const lineHeight = style.fontSize * (tokens.outlineLineHeight ?? 1);
  const pose = stampPose(design, props.progress);
  frame.withAlpha(pose.alpha, () => {
    frame.withTransform(
      { translate: centre, scale: pose.scale, rotate: pose.rotate, origin: [0, 0] },
      () => {
        lines.forEach((line, index) => {
          const y = (index - (lines.length - 1) / 2) * lineHeight;
          frame.text(line, 0, y, { ...style, align: 'center', baseline: 'middle' });
        });
      },
    );
  });
  const width =
    Math.max(...lines.map((line) => frame.measureText(line, style))) + style.strokeWidth * 2;
  const height = lines.length * lineHeight + style.strokeWidth * 2;
  return {
    x: centre[0] - width / 2,
    y: centre[1] - height / 2,
    width,
    height,
    role: 'callout',
  };
}

export const stamp: Component<StampProps> = ({ frame, design }, props) => {
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const factor = props.scale ?? 1;
    if (props.variant === 'outline') {
      const centre = Array.isArray(props.at)
        ? props.at
        : resolveCentre(frame, design, props.at, { width: factor, height: factor });
      footprint = drawOutlineStamp(frame, design, { props, centre, factor });
      return;
    }
    const box = boxSize(frame, design, props, factor);
    const extent = stampExtent(design, props, box);
    const centre = resolveCentre(frame, design, props.at, {
      width: extent * 2,
      height: extent * 2,
    });
    const pose = stampPose(design, props.progress);
    frame.withAlpha(pose.alpha, () => {
      frame.withTransform(
        { translate: centre, scale: pose.scale, rotate: pose.rotate, origin: [0, 0] },
        () => {
          drawBurst(frame, design, props, box);
          drawStampBody(frame, design, props, box);
          drawSublabel(frame, design, props, box);
        },
      );
    });
    footprint = {
      x: centre[0] - extent,
      y: centre[1] - extent,
      width: extent * 2,
      height: extent * 2,
      role: 'callout',
    };
  });
  return footprint;
};
