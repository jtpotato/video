/** @layout Tailwind-style design tokens: space.1..12, radius.sm..full, text-h1.., colour role names */

import type { TextStyle } from '../draw/text.ts';
import type {
  DesignColourRoles,
  DesignSystem,
  DesignTypeRole,
  RadiusStep,
  SpaceStep,
} from './types.ts';

export const SPACE_SCALE: Readonly<Record<SpaceStep, number>> = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  6: 24,
  8: 32,
  12: 48,
};

export type SpaceToken = `space.${SpaceStep}`;
export type RadiusToken = `radius.${RadiusStep}`;
export type TextToken = `text-${DesignTypeRole}`;
export type ColourToken = keyof DesignColourRoles | 'paper' | `line.${string}` | `line-${string}`;

export type DesignToken = SpaceToken | RadiusToken | TextToken | ColourToken;

export function resolveSpace(design: DesignSystem, token: SpaceToken | SpaceStep): number {
  const key = String(token).replace(/^space\./, '') as unknown as SpaceStep;
  const value = design.scale.space[key];
  if (value === undefined) {
    throw new Error(`Unknown space token "${String(token)}"`);
  }
  return value;
}

export function resolveRadius(design: DesignSystem, token: RadiusToken | RadiusStep): number {
  const key = String(token).replace(/^radius\./, '') as unknown as RadiusStep;
  const value = design.scale.radius[key];
  if (value === undefined) {
    throw new Error(`Unknown radius token "${String(token)}"`);
  }
  return value;
}

export function resolveText(design: DesignSystem, token: TextToken | DesignTypeRole): TextStyle {
  const key = String(token).replace(/^text-/, '') as DesignTypeRole;
  const style = design.type.role[key];
  if (style === undefined) {
    throw new Error(`Unknown text token "${String(token)}"`);
  }
  return style;
}

export function resolveColour(design: DesignSystem, token: ColourToken): string {
  const role = design.colour.role;
  if (token === 'paper') {
    return role.canvas;
  }
  if (token.startsWith('line.') || token.startsWith('line-')) {
    const name = token.slice(5);
    const value = role.line[name];
    if (value === undefined) {
      throw new Error(`Unknown line colour "${name}"`);
    }
    return value;
  }
  if (token in role && token !== 'line') {
    return role[token as keyof DesignColourRoles] as string;
  }
  throw new Error(`Unknown colour token "${String(token)}"`);
}
