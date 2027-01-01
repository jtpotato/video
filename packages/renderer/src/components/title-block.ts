/** @layout Title block component: accent tick, rule, eyebrow and display title bound to design tokens */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { DesignSystem } from '../design/types.ts';
import type { TextStyle } from '../draw/text.ts';
import { type SlotName, slotPlacement } from '../scene/slots.ts';
import type { Component } from './types.ts';

export interface TitleBlockProps {
  readonly eyebrow: string;
  readonly title: string;
  readonly at?: Vec2;
  readonly slot?: SlotName;
  readonly scale?: number;
}

const TICK_WIDTH = 64;
const TICK_HEIGHT = 6;
const RULE_WIDTH = 260;
const RULE_GAP = 18;
const EYEBROW_GAP = 32;

function scaledStyle(style: TextStyle, factor: number): TextStyle {
  const fontSize = (style.fontSize ?? 24) * factor;
  return {
    ...style,
    fontSize,
    ...(style.letterSpacing === undefined ? {} : { letterSpacing: style.letterSpacing * factor }),
  };
}

function defaultAt(frame: Frame, design: DesignSystem): Vec2 {
  return [Math.max(frame.width * 0.12, design.space.margin), frame.height * 0.22];
}

function drawTitleBlock(
  frame: Frame,
  design: DesignSystem,
  props: TitleBlockProps,
  factor: number,
): void {
  const eyebrow = scaledStyle(design.type.role.eyebrow, factor);
  const display = scaledStyle(design.type.role.display, factor);
  const eyebrowSize = eyebrow.fontSize ?? 22;
  const placed =
    props.slot === undefined
      ? undefined
      : slotPlacement(design, frame.size, props.slot, {
          width: RULE_WIDTH * factor,
          height: EYEBROW_GAP * factor + eyebrowSize * 1.9 + (display.fontSize ?? 56) * factor,
        });
  const [x, y] = props.at ?? (placed ? [placed.x, placed.y] : defaultAt(frame, design));
  frame.rect([x, y, TICK_WIDTH * factor, TICK_HEIGHT * factor], {
    fill: design.colour.role.accent,
  });
  frame.rect([x, y + RULE_GAP * factor, RULE_WIDTH * factor, design.space.ruleHeight * factor], {
    fill: design.colour.role.ink,
    alpha: 0.22,
  });
  frame.text(props.eyebrow, x, y + EYEBROW_GAP * factor, {
    ...eyebrow,
    align: 'left',
    baseline: 'top',
  });
  frame.text(props.title, x, y + EYEBROW_GAP * factor + eyebrowSize * 1.9, {
    ...display,
    align: 'left',
    baseline: 'top',
  });
}

export const titleBlock: Component<TitleBlockProps> = ({ frame, design }, props) => {
  frame.screenSpace(() => {
    drawTitleBlock(frame, design, props, props.scale ?? 1);
  });
};
