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

export const tick: Component<TickProps> = ({ frame, design }, props) => {
  const tokens = design.components.tick;
  const factor = props.scale ?? 1;
  const [x, y] = props.at ?? [design.space.margin, design.space.margin];
  const accent = resolveColour(design, 'accent');
  const style = {
    ...design.type.role.eyebrow,
    fontSize: design.type.role.eyebrow.fontSize * factor,
    align: 'left' as const,
    baseline: 'top' as const,
  };
  let footprint: LayoutFootprint | undefined;
  frame.screenSpace(() => {
    frame.rect([x, y, tokens.width * factor, tokens.height * factor], { fill: accent });
    frame.rect(
      [x, y + tokens.ruleGap * factor, tokens.ruleWidth * factor, design.space.ruleHeight * factor],
      { fill: design.colour.role.ink, alpha: tokens.ruleAlpha },
    );
    frame.text(props.label, x, y + tokens.labelGap * factor, style);
    footprint = {
      x,
      y,
      width: Math.max(tokens.ruleWidth * factor, frame.measureText(props.label, style)),
      height: tokens.labelGap * factor + style.fontSize,
      role: 'title',
    };
  });
  return footprint;
};
