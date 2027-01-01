/** @layout Card reveal component: team-coloured envelope card flipping in over a dimmed map scrim */

import { easeOutCubic } from '../core/animation.ts';
import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ColourToken, resolveColour } from '../design/tokens.ts';
import type { DesignSystem, DesignTextStyle } from '../design/types.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import { type SlotName, slotPlacement } from '../scene/slots.ts';
import { concentricRadius } from './radius.ts';
import type { Component } from './types.ts';

export interface CardRevealProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly body?: string;
  readonly colour: ColourToken;
  readonly at?: SlotName;
  readonly progress: number;
  readonly scale?: number;
  readonly variant?: 'envelope' | 'paper';
}

interface CardPose {
  readonly alpha: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotate: number;
  readonly drop: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function scaledStyle(style: DesignTextStyle, factor: number): DesignTextStyle {
  return {
    ...style,
    fontSize: style.fontSize * factor,
    ...(style.letterSpacing === undefined ? {} : { letterSpacing: style.letterSpacing * factor }),
  };
}

function cardPose(design: DesignSystem, progress: number): CardPose {
  const tokens = design.components.cardReveal;
  const p = clamp01(progress);
  if (p < tokens.enter) {
    const eased = easeOutCubic(p / tokens.enter);
    return {
      alpha: clamp01((p / tokens.enter) * 2),
      scaleX: eased,
      scaleY: 0.86 + 0.14 * eased,
      rotate: tokens.rotate * (1 - eased),
      drop: (1 - eased) * -tokens.envelopeDrop,
    };
  }
  if (p > 1 - tokens.exit) {
    const eased = easeOutCubic((p - (1 - tokens.exit)) / tokens.exit);
    return {
      alpha: 1 - eased,
      scaleX: 1,
      scaleY: 1 - 0.05 * eased,
      rotate: 0,
      drop: eased * tokens.envelopeDrop,
    };
  }
  return { alpha: 1, scaleX: 1, scaleY: 1, rotate: 0, drop: 0 };
}

function wrapLines(frame: Frame, text: string, style: DesignTextStyle, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (current.length > 0 && frame.measureText(candidate, style) > maxWidth) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) {
    lines.push(current);
  }
  return lines;
}

interface PaperTextBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

interface PaperLayout {
  readonly height: number;
  readonly box: PaperTextBox;
  readonly titleStyle: DesignTextStyle;
  readonly titleLines: readonly string[];
  readonly bodyStyle: DesignTextStyle;
  readonly bodyLines: readonly string[];
  readonly titleLineHeight: number;
  readonly bodyLineHeight: number;
  readonly gap: number;
}

interface CardSpec {
  readonly frame: Frame;
  readonly design: DesignSystem;
  readonly props: CardRevealProps;
  readonly factor: number;
  readonly width: number;
  readonly height: number;
  readonly centre: Vec2;
  readonly paper?: PaperLayout;
}

function drawArtwork(frame: Frame, spec: CardSpec, colour: string, top: number): void {
  const { design, factor, width } = spec;
  const tokens = design.components.cardReveal;
  const pad = tokens.padding * factor;
  const artWidth = width - pad * 2;
  const artHeight = tokens.artworkHeight * factor;
  const left = -width / 2 + pad;
  frame.roundedRect([left, top, artWidth, artHeight], tokens.innerRadius * factor, {
    fill: colour,
    alpha: 0.18,
  });
  const cx = 0;
  const cy = top + artHeight / 2;
  const radius = artHeight * 0.3;
  frame.circle([cx, cy], radius, { stroke: colour, lineWidth: tokens.borderWidth * factor });
  frame.circle([cx, cy], radius * 0.5, { fill: colour });
  frame.circle([cx, cy], radius * 0.22, { fill: resolveColour(design, 'plate') });
}

function drawCardText(frame: Frame, spec: CardSpec, top: number, contentWidth: number): void {
  const { design, props, factor } = spec;
  const tokens = design.components.cardReveal;
  const titleStyle = {
    ...scaledStyle(design.type.role.h3, factor * tokens.titleFactor),
    color: resolveColour(design, 'ink'),
  };
  let cursor = top + tokens.bodyGap * factor;
  frame.text(props.title, 0, cursor, { ...titleStyle, align: 'center', baseline: 'top' });
  cursor += titleStyle.fontSize;
  if (props.subtitle !== undefined) {
    const subStyle = {
      ...scaledStyle(design.type.role.caption, factor),
      color: resolveColour(design, 'muted'),
    };
    cursor += tokens.bodyGap * factor * 0.5;
    frame.text(props.subtitle, 0, cursor, { ...subStyle, align: 'center', baseline: 'top' });
    cursor += subStyle.fontSize;
  }
  if (props.body === undefined) {
    return;
  }
  const bodyStyle = {
    ...scaledStyle(design.type.role.caption, factor),
    color: resolveColour(design, 'ink'),
  };
  cursor += tokens.bodyGap * factor;
  const lineHeight = bodyStyle.fontSize * tokens.bodyLineHeight;
  wrapLines(frame, props.body, bodyStyle, contentWidth).forEach((line, index) => {
    frame.text(line, 0, cursor + index * lineHeight, {
      ...bodyStyle,
      align: 'center',
      baseline: 'top',
    });
  });
}

function drawCard(frame: Frame, spec: CardSpec, colour: string): void {
  const { design, factor, width, height } = spec;
  const tokens = design.components.cardReveal;
  const pad = tokens.padding * factor;
  frame.roundedRect(
    [-width / 2, -height / 2, width, height],
    concentricRadius(tokens.innerRadius * factor, pad),
    {
      fill: colour,
    },
  );
  frame.roundedRect(
    [-width / 2 + pad, -height / 2 + pad, width - pad * 2, height - pad * 2],
    tokens.innerRadius * factor,
    { fill: resolveColour(design, 'plate') },
  );
  const artTop = -height / 2 + pad;
  drawArtwork(frame, spec, colour, artTop);
  const textTop = artTop + tokens.artworkHeight * factor;
  drawCardText(frame, spec, textTop, width - pad * 2 - tokens.bodyGap * factor * 2);
}

function paperCornerBands(width: number, height: number, band: number): Vec2[][] {
  const hw = width / 2;
  const hh = height / 2;
  const s = band;
  return [
    [
      [-hw, -hh + s],
      [-hw + s, -hh],
      [-hw + s * 2.2, -hh],
      [-hw, -hh + s * 2.2],
    ],
    [
      [hw, hh - s],
      [hw - s, hh],
      [hw - s * 2.2, hh],
      [hw, hh - s * 2.2],
    ],
  ];
}

function drawPaperFrame(frame: Frame, spec: CardSpec): void {
  const { design, factor, width, height } = spec;
  const tokens = design.components.cardReveal;
  const paperPad = (tokens.paperPadding ?? tokens.padding) * factor;
  frame.roundedRect(
    [-width / 2, -height / 2, width, height],
    concentricRadius(tokens.paperRadius ?? tokens.innerRadius, paperPad),
    { fill: tokens.paperFrame ?? resolveColour(design, 'ink') },
  );
  for (const band of paperCornerBands(width, height, (tokens.stripeWidth ?? paperPad) * factor)) {
    frame.polygon([band], { fill: tokens.paperAccent ?? resolveColour(design, 'emphasis') });
  }
  frame.roundedRect(
    [-width / 2 + paperPad, -height / 2 + paperPad, width - paperPad * 2, height - paperPad * 2],
    concentricRadius(tokens.innerRadius * factor, 0),
    { fill: tokens.paperFill ?? resolveColour(design, 'plate') },
  );
}

function paperTextStyles(design: DesignSystem, factor: number) {
  const tokens = design.components.cardReveal;
  return {
    title: {
      ...scaledStyle(design.type.role.display, factor * tokens.titleFactor * 0.62),
      color: resolveColour(design, 'ink'),
      weight: 900,
    },
    body: {
      ...scaledStyle(design.type.role.body, factor * 0.92),
      color: resolveColour(design, 'ink'),
    },
  };
}

function measurePaper(
  frame: Frame,
  design: DesignSystem,
  props: CardRevealProps,
  factor: number,
): PaperLayout {
  const tokens = design.components.cardReveal;
  const pad = (tokens.paperPadding ?? tokens.padding) * factor;
  const width = tokens.width * factor;
  const contentWidth = width - pad * 3.6;
  const { title: titleStyle, body: bodyStyle } = paperTextStyles(design, factor);
  const titleLines = wrapLines(frame, props.title, titleStyle, contentWidth);
  const titleLineHeight = titleStyle.fontSize * 1.02;
  const bodyLines =
    props.body === undefined ? [] : wrapLines(frame, props.body, bodyStyle, contentWidth);
  const bodyLineHeight = bodyStyle.fontSize * tokens.bodyLineHeight;
  const gap = bodyLines.length === 0 ? 0 : tokens.bodyGap * factor;
  const height =
    titleLines.length * titleLineHeight + gap + bodyLines.length * bodyLineHeight + pad * 1.8 * 2;
  return {
    height,
    box: { left: -width / 2 + pad * 1.8, top: -height / 2 + pad * 1.8, width: contentWidth },
    titleStyle,
    titleLines,
    bodyStyle,
    bodyLines,
    titleLineHeight,
    bodyLineHeight,
    gap,
  };
}

function drawPaperText(frame: Frame, layout: PaperLayout): void {
  const { box, titleStyle, titleLines, bodyStyle, bodyLines } = layout;
  titleLines.forEach((line, index) => {
    frame.text(line, box.left, box.top + index * layout.titleLineHeight, {
      ...titleStyle,
      align: 'left',
      baseline: 'top',
    });
  });
  const bodyTop = box.top + titleLines.length * layout.titleLineHeight + layout.gap;
  bodyLines.forEach((line, index) => {
    frame.text(line, box.left, bodyTop + index * layout.bodyLineHeight, {
      ...bodyStyle,
      align: 'left',
      baseline: 'top',
    });
  });
}

function drawPaperCard(frame: Frame, spec: CardSpec): void {
  drawPaperFrame(frame, spec);
  if (spec.paper !== undefined) {
    drawPaperText(frame, spec.paper);
  }
}

function drawCardPose(frame: Frame, spec: CardSpec, colour: string, pose: CardPose): void {
  const centreX = spec.centre[0];
  const centreY = spec.centre[1] + pose.drop;
  frame.withAlpha(pose.alpha, () => {
    frame.withTransform(
      {
        translate: [centreX, centreY],
        scale: [pose.scaleX * pose.scaleY, pose.scaleY],
        rotate: pose.rotate,
        origin: [0, 0],
      },
      () => {
        if (spec.props.variant === 'paper') {
          drawPaperCard(frame, spec);
        } else {
          drawCard(frame, spec, colour);
        }
      },
    );
  });
}

export const cardReveal: Component<CardRevealProps> = ({ frame, design }, props) => {
  const factor = props.scale ?? 1;
  const tokens = design.components.cardReveal;
  if (props.progress <= 0) {
    return undefined;
  }
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    const colour = resolveColour(design, props.colour);
    const pose = cardPose(design, props.progress);
    frame.withAlpha(tokens.scrimAlpha * pose.alpha, () => {
      frame.rect([0, 0, frame.width, frame.height], { fill: resolveColour(design, 'ink') });
    });
    const width = tokens.width * factor;
    const paper =
      props.variant === 'paper' ? measurePaper(frame, design, props, factor) : undefined;
    const height = paper === undefined ? tokens.height * factor : paper.height;
    const placed = slotPlacement(design, frame.size, props.at ?? 'center', { width, height });
    const spec: CardSpec = {
      frame,
      design,
      props,
      factor,
      width,
      height,
      centre: [placed.x + width / 2, placed.y + height / 2],
      ...(paper === undefined ? {} : { paper }),
    };
    drawCardPose(frame, spec, colour, pose);
    footprint = { x: placed.x, y: placed.y, width, height, role: 'callout' };
  });
  return footprint;
};
