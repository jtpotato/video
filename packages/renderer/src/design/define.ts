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
  'plateTint',
  'plateEdge',
  'plateShadow',
  'onLine',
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

const TYPE_ROLES = [
  'display',
  'h1',
  'h2',
  'h3',
  'body',
  'caption',
  'eyebrow',
  'code',
  'credit',
  'label',
] as const;

const RADIUS_STEPS = ['sm', 'md', 'lg', 'full'] as const;

function validateType(ds: DesignSystem): void {
  requireText(ds.type.family.text, 'type.family.text');
  requireText(ds.type.family.mono, 'type.family.mono');
  for (const name of TYPE_ROLES) {
    const style = ds.type.role[name];
    if (style === undefined) {
      throw new Error(`defineDesignSystem() type.role.${name} is missing`);
    }
    if (style.fontSize === undefined || !(style.fontSize > 0)) {
      throw new Error(`defineDesignSystem() type.role.${name} needs a positive fontSize`);
    }
  }
}

function validateScale(ds: DesignSystem): void {
  for (const [step, value] of Object.entries(ds.scale.space)) {
    if (!(value > 0)) {
      throw new Error(`defineDesignSystem() scale.space.${step} must be positive`);
    }
  }
  for (const step of RADIUS_STEPS) {
    if (!(ds.scale.radius[step] >= 0)) {
      throw new Error(`defineDesignSystem() scale.radius.${step} must be non-negative`);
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

const REQUIRED_COMPONENT_TOKENS = [
  'pulseRing',
  'stamp',
  'scoreboard',
  'cardReveal',
  'scribble',
] as const;

const SIGNED_COMPONENT_KEYS = new Set(['tilt']);

function validateComponentValue(name: string, key: string, value: unknown): void {
  if (typeof value === 'number') {
    const valid = Number.isFinite(value) && (SIGNED_COMPONENT_KEYS.has(key) || value > 0);
    if (!valid) {
      throw new Error(`defineDesignSystem() components.${name}.${key} must be a valid number`);
    }
  }
  if (typeof value === 'string' && value.trim().length === 0) {
    throw new Error(`defineDesignSystem() components.${name}.${key} must be a non-empty string`);
  }
}

function validateComponentTokens(ds: DesignSystem): void {
  const components = ds.components as unknown as Record<string, unknown>;
  for (const name of REQUIRED_COMPONENT_TOKENS) {
    const tokens = components[name];
    if (typeof tokens !== 'object' || tokens === null) {
      throw new Error(`defineDesignSystem() components.${name} is missing`);
    }
    for (const [key, value] of Object.entries(tokens)) {
      validateComponentValue(name, key, value);
    }
  }
}

function validateDesign(ds: DesignSystem): void {
  requireText(ds.name, 'name');
  validateColours(ds);
  validateType(ds);
  validateScale(ds);
  validateMotion(ds);
  validateComponentTokens(ds);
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
      title: type.h1.fontSize ?? DEFAULT_SIZE.title,
      heading: type.display.fontSize ?? DEFAULT_SIZE.heading,
      body: type.body.fontSize ?? DEFAULT_SIZE.body,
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
