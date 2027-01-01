/** @layout Tick component: accent tick, hairline rule and eyebrow label bound to design tokens */

import type { Vec2 } from '../core/camera.ts';
import type { Component } from './types.ts';

export interface TickProps {
  readonly label: string;
  readonly at?: Vec2;
  readonly scale?: number;
}

const TICK_WIDTH = 64;
const TICK_HEIGHT = 6;
const RULE_WIDTH = 260;
const RULE_GAP = 18;
const LABEL_GAP = 30;

export const tick: Component<TickProps> = ({ frame, design }, props) => {
  const factor = props.scale ?? 1;
  const [x, y] = props.at ?? [design.space.margin, design.space.margin];
  const accent = design.colour.role.line.line4 ?? design.colour.role.accent;
  frame.screenSpace(() => {
    frame.rect([x, y, TICK_WIDTH * factor, TICK_HEIGHT * factor], { fill: accent });
    frame.rect([x, y + RULE_GAP * factor, RULE_WIDTH * factor, design.space.ruleHeight * factor], {
      fill: design.colour.role.ink,
      alpha: 0.22,
    });
    frame.text(props.label, x, y + LABEL_GAP * factor, {
      ...design.type.role.eyebrow,
      fontSize: (design.type.role.eyebrow.fontSize ?? 22) * factor,
      align: 'left',
      baseline: 'top',
    });
  });
};
