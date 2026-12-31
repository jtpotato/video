/** @layout Design-system validation and derivation of theme, map, components, labels, and film look */

import { filmLook } from '../draw/film.ts';
import type { ThemeOverrides } from '../draw/theme.ts';
import type { DesignKit, DesignSystem } from './types.ts';

const ROLE_COLOURS = [
  'canvas',
  'ink',
  'muted',
  'accent',
  'emphasis',
  'context',
  'alert',
  'route',
  'highlight',
  'land',
  'water',
  'border',
  'grid',
  'plate',
  'plateBorder',
  'credit',
] as const;

const DEFAULT_SIZE = { title: 84, heading: 56, body: 36, label: 26 } as const;

function requireText(value: string, label: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`defineDesignSystem() ${label} must be a non-empty string`);
  }
}

function validateColours(ds: DesignSystem): void {
  for (const key of ROLE_COLOURS) {
    requireText(ds.colour.role[key], `colour.role.${key}`);
  }
  for (const [name, value] of Object.entries(ds.colour.role.line)) {
    requireText(value, `colour.role.line.${name}`);
  }
}

function validateType(ds: DesignSystem): void {
  requireText(ds.type.family.text, 'type.family.text');
  requireText(ds.type.family.mono, 'type.family.mono');
  for (const [name, style] of Object.entries(ds.type.role)) {
    if (style.fontSize === undefined || !(style.fontSize > 0)) {
      throw new Error(`defineDesignSystem() type.role.${name} needs a positive fontSize`);
    }
  }
}

function validateMotion(ds: DesignSystem): void {
  for (const [name, ease] of Object.entries(ds.motion.ease)) {
    if (typeof ease !== 'function') {
      throw new Error(`defineDesignSystem() motion.ease.${name} must be an easing function`);
    }
  }
  if (!(ds.motion.duration.fade > 0)) {
    throw new Error('defineDesignSystem() motion.duration.fade must be positive');
  }
}

function validateDesign(ds: DesignSystem): void {
  requireText(ds.name, 'name');
  validateColours(ds);
  validateType(ds);
  validateMotion(ds);
  if (ds.signature.length === 0) {
    throw new Error('defineDesignSystem() needs at least one signature device');
  }
}

export function defineDesignSystem(ds: DesignSystem): DesignSystem {
  validateDesign(ds);
  return ds;
}

function themeOf(ds: DesignSystem): ThemeOverrides {
  const { role } = ds.colour;
  const { family, role: type } = ds.type;
  return {
    background: role.canvas,
    foreground: role.ink,
    muted: role.muted,
    accent: role.accent,
    water: role.water,
    land: role.land,
    border: role.border,
    grid: role.grid,
    plate: role.plate,
    plateBorder: role.plateBorder,
    fontSans: family.text,
    fontMono: family.mono,
    fontSize: {
      title: type.title.fontSize ?? DEFAULT_SIZE.title,
      heading: type.display.fontSize ?? DEFAULT_SIZE.heading,
      body: type.caption.fontSize ?? DEFAULT_SIZE.body,
      label: type.eyebrow.fontSize ?? DEFAULT_SIZE.label,
    },
    mapVariant: ds.map.variant,
    mapStyles: { ...ds.map.styles },
  };
}

function lookOf(ds: DesignSystem) {
  return filmLook({
    ...ds.grade.look,
    ...(ds.grade.lens === undefined ? {} : { lens: ds.grade.lens }),
  });
}

export function designKit(ds: DesignSystem): DesignKit {
  const theme = themeOf(ds);
  const pinStyle = { ...ds.components.pin, metres: ds.components.pin.metres ?? 160 };
  return {
    theme,
    basemapOptions: {
      variant: ds.map.variant,
      styles: theme.mapStyles ?? { ...ds.map.styles },
    },
    stationStyle: { ...ds.components.station, codeStyle: ds.components.code },
    codeStyle: ds.components.code,
    pinStyle,
    flightPinStyle: { ...pinStyle, metres: undefined, size: 88 },
    label: ds.components.label,
    look: lookOf(ds),
  };
}
