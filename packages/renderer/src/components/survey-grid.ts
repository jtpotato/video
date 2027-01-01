/** @layout Survey grid component: design-bound hairline grid overlay */

import type { Component } from './types.ts';

export interface SurveyGridProps {
  readonly step?: number;
  readonly alpha?: number;
  readonly scale?: number;
}

const DEFAULT_STEP = 120;

export const surveyGrid: Component<SurveyGridProps> = ({ frame, design }, props) => {
  const alpha = props.alpha ?? Number(design.components.marker.surveyGridAlpha ?? 0.35);
  const stroke = design.colour.role.grid;
  const step = (props.step ?? DEFAULT_STEP) * (props.scale ?? 1);
  frame.screenSpace(() => {
    frame.withAlpha(alpha, () => {
      for (let x = step; x < frame.width; x += step) {
        frame.line([x, 0], [x, frame.height], { stroke, lineWidth: 1 });
      }
      for (let y = step; y < frame.height; y += step) {
        frame.line([0, y], [frame.width, y], { stroke, lineWidth: 1 });
      }
    });
  });
  return undefined;
};
