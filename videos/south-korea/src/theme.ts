/** @layout South-korea theme, kit, credit, code, and label options derived from the design system */

import { designKit } from '@video/renderer';

import { design } from './design.ts';

const kit = designKit(design);

export const paper = design.colour.primitive.paper ?? design.colour.role.canvas;
export const line4Blue = design.colour.role.line.line4 ?? design.colour.role.accent;
export const walkAmber = design.colour.role.route;

export const { theme, stationStyle, basemapOptions, codeStyle } = kit;

export const creditOptions = {
  position: 'bottom-right',
  fontSize: design.type.role.credit.fontSize ?? 24,
  color: design.colour.role.credit,
  alpha: 1,
} as const;

export const stopLabelOptions = design.components.label;
