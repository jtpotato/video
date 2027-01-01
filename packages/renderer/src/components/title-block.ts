/** @layout Title block component: accent tick, rule and display title bound to design tokens */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { DesignSystem, DesignTextStyle } from '../design/types.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import { type SlotName, slotPlacement } from '../scene/slots.ts';
import type { Component } from './types.ts';

export interface TitleBlockProps {
  readonly title: string;
  readonly at?: Vec2;
  readonly slot?: SlotName;
  readonly scale?: number;
}

interface TitlePlacement {
  readonly x: number;
  readonly y: number;
  readonly factor: number;
  readonly display: DesignTextStyle;
  readonly gap: number;
}

function scaledStyle(style: DesignTextStyle, factor: number): DesignTextStyle {
  return {
    ...style,
    fontSize: style.fontSize * factor,
    ...(style.letterSpacing === undefined ? {} : { letterSpacing: style.letterSpacing * factor }),
  };
}

function defaultAt(frame: Frame, design: DesignSystem): Vec2 {
  return [Math.max(frame.width * 0.12, design.space.margin), frame.height * 0.22];
}

function titleFootprint(
  frame: Frame,
  design: DesignSystem,
  props: TitleBlockProps,
  placement: TitlePlacement,
): LayoutFootprint {
  const { x, y, factor, display, gap } = placement;
  const tickTokens = design.components.tick;
  const width = Math.max(
    tickTokens.width * factor,
    tickTokens.ruleWidth * factor,
    frame.measureText(props.title, { ...display, align: 'left', baseline: 'top' }),
  );
  return { x, y, width, height: gap + display.fontSize, role: 'title' };
}

function drawTickRule(frame: Frame, design: DesignSystem, placement: TitlePlacement): void {
  const { x, y, factor } = placement;
  const tickTokens = design.components.tick;
  frame.rect([x, y, tickTokens.width * factor, tickTokens.height * factor], {
    fill: design.colour.role.accent,
  });
  frame.rect(
    [
      x,
      y + tickTokens.ruleGap * factor,
      tickTokens.ruleWidth * factor,
      design.space.ruleHeight * factor,
    ],
    { fill: design.colour.role.ink, alpha: tickTokens.ruleAlpha },
  );
}

function drawTitleBlock(
  frame: Frame,
  design: DesignSystem,
  props: TitleBlockProps,
  factor: number,
): LayoutFootprint {
  const tickTokens = design.components.tick;
  const display = scaledStyle(design.type.role.display, factor);
  const gap = design.components.titleBlock.gap * factor;
  const placed =
    props.slot === undefined
      ? undefined
      : slotPlacement(design, frame.size, props.slot, {
          width: tickTokens.ruleWidth * factor,
          height: gap + display.fontSize,
        });
  const [x, y] = props.at ?? (placed ? [placed.x, placed.y] : defaultAt(frame, design));
  const placement: TitlePlacement = { x, y, factor, display, gap };
  drawTickRule(frame, design, placement);
  frame.text(props.title, x, y + gap, { ...display, align: 'left', baseline: 'top' });
  return titleFootprint(frame, design, props, placement);
}

export const titleBlock: Component<TitleBlockProps> = ({ frame, design }, props) => {
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    footprint = drawTitleBlock(frame, design, props, props.scale ?? 1);
  });
  return footprint;
};
