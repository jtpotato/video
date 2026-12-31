/** @layout Singapore theme, kit, line tokens, look, credit, and code style derived from the design system */

import { designKit } from '@video/renderer';

import { design } from './design.ts';

const kit = designKit(design);

export const nslRed = design.colour.role.line.nsl ?? design.colour.role.accent;
export const ewlGreen = design.colour.role.line.ewl ?? design.colour.role.accent;
export const telBrown = design.colour.role.line.tel ?? design.colour.role.accent;
export const busAmber = design.colour.role.route;
export const paper = design.colour.primitive.canvas ?? design.colour.role.canvas;

export const lens = design.motion.camera.lens;
export const look = kit.look;

export const attribution = {
  position: 'bottom-right',
  fontSize: design.type.role.credit.fontSize ?? 24,
  color: design.colour.role.credit,
  alpha: 0.9,
} as const;

export const { theme, stationStyle, basemapOptions, codeStyle, pinStyle } = kit;
