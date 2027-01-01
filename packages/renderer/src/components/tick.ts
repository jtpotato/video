/** @layout Tick component: accent tick, hairline rule and eyebrow label bound to design tokens */

import type { Vec2 } from '../core/camera.ts';
import { resolveColour } from '../design/tokens.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import type { Component } from './types.ts';

export interface TickProps {
  readonly label: string;
  readonly at?: Vec2;
  readonly scale?: number;
}

export const TICK_WIDTH = 64;
export const TICK_HEIGHT = 6;
export const RULE_WIDTH = 260;
export const RULE_GAP = 18;
const LABEL_GAP = 30;

export const tick: Component<TickProps> = ({ frame, design }, props) => {
  const factor = props.scale ?? 1;
  const [x, y] = props.at ?? [design.space.margin, design.space.margin];
  const accent = resolveColour(design, 'accent');
  const style = {
    ...design.type.role.eyebrow,
    fontSize: (design.type.role.eyebrow.fontSize ?? 22) * factor,
    align: 'left' as const,
    baseline: 'top' as const,
  };
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    frame.rect([x, y, TICK_WIDTH * factor, TICK_HEIGHT * factor], { fill: accent });
    frame.rect([x, y + RULE_GAP * factor, RULE_WIDTH * factor, design.space.ruleHeight * factor], {
      fill: design.colour.role.ink,
      alpha: 0.22,
    });
    frame.text(props.label, x, y + LABEL_GAP * factor, style);
    footprint = {
      x,
      y,
      width: Math.max(RULE_WIDTH * factor, frame.measureText(props.label, style)),
      height: LABEL_GAP * factor + (style.fontSize ?? 22),
      role: 'title',
    };
  });
  return footprint;
};
