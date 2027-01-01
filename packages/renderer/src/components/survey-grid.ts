/** @layout Survey grid component: design-bound hairline grid overlay */

import type { Component } from './types.ts';

export interface SurveyGridProps {
  readonly step?: number;
  readonly alpha?: number;
  readonly scale?: number;
}

export const surveyGrid: Component<SurveyGridProps> = ({ frame, design }, props) => {
  const tokens = design.components.surveyGrid;
  const alpha = props.alpha ?? tokens.alpha;
  const stroke = design.colour.role.grid;
  const step = (props.step ?? tokens.step) * (props.scale ?? 1);
  frame.screenSpace(() => {
    frame.withAlpha(alpha, () => {
      for (let x = step; x < frame.width; x += step) {
        frame.line([x, 0], [x, frame.height], { stroke, lineWidth: tokens.lineWidth });
      }
      for (let y = step; y < frame.height; y += step) {
        frame.line([0, y], [frame.width, y], { stroke, lineWidth: tokens.lineWidth });
      }
    });
  });
  return undefined;
};
