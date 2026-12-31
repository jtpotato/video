/** @layout South-korea signature devices: survey grid and Line 4 blue tick rule */

import type { Draw, Frame } from '@video/renderer';

import { design } from './design.ts';

const GRID_STEP = 120;
const TICK_WIDTH = 64;
const TICK_HEIGHT = 6;
const RULE_WIDTH = 260;
const EYEBROW = 'LINE 4 · SEOUL METRO';

function surveyGridDraw(frame: Frame): void {
  const alpha = Number(design.components.marker.surveyGridAlpha ?? 0.35);
  const stroke = design.colour.role.grid;
  frame.withAlpha(alpha, () => {
    for (let x = GRID_STEP; x < frame.width; x += GRID_STEP) {
      frame.line([x, 0], [x, frame.height], { stroke, lineWidth: 1 });
    }
    for (let y = GRID_STEP; y < frame.height; y += GRID_STEP) {
      frame.line([0, y], [frame.width, y], { stroke, lineWidth: 1 });
    }
  });
}

function blueTickDraw(frame: Frame): void {
  const x = design.space.margin;
  const y = design.space.margin;
  const tick = design.colour.role.line.line4 ?? design.colour.role.accent;
  frame.rect([x, y, TICK_WIDTH, TICK_HEIGHT], { fill: tick });
  frame.rect([x, y + 18, RULE_WIDTH, design.space.ruleHeight], {
    fill: design.colour.role.ink,
    alpha: 0.22,
  });
  frame.text(EYEBROW, x, y + 30, {
    ...design.type.role.eyebrow,
    baseline: 'top',
  });
}

export function surveyGrid(): Draw {
  return surveyGridDraw;
}

export function blueTick(): Draw {
  return blueTickDraw;
}
