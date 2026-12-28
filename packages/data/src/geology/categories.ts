/**
 * @layout Built-in KIGAM rock categories, palette, and feature classifier
 */

import type { GeoJSONFeature, GeologyCategory } from '@video/renderer';

import { isGraniteUnit } from './units.ts';

/** Named Jurassic granite units that get their own category and colour. */
const NAMED_GRANITE_CODES: readonly string[] = ['Jbgr', 'Jsgr', 'Jdgr'];

const NAMED_GRANITE_SET = new Set(NAMED_GRANITE_CODES);

function propertyString(feature: GeoJSONFeature, key: string): string {
  const value = feature.properties?.[key];
  return typeof value === 'string' ? value : '';
}

/**
 * Built-in rock palette for KIGAM 1:50,000 lithology data, keyed by the categories
 * returned by `kigamCategory()`. Named Jurassic granites are warm and saturated,
 * basement and cover units muted; entries are in legend order.
 */
export const kigamCategories: Record<string, GeologyCategory> = {
  Jbgr: {
    label: 'Bukhansan biotite granite',
    color: '#df6a7d',
    stroke: '#ffffff',
    lineWidth: 1.6,
  },
  Jsgr: {
    label: 'Seoul granite',
    color: '#e39a45',
    stroke: '#ffffff',
    lineWidth: 1.6,
  },
  Jdgr: {
    label: 'Daebo granite',
    color: '#8b6cc9',
    stroke: '#ffffff',
    lineWidth: 1.6,
  },
  granite: {
    label: 'Other Jurassic granites',
    color: '#d8a4be',
    stroke: '#ffffff',
    lineWidth: 1.4,
  },
  gneiss: { label: 'Precambrian gneiss', color: '#d4ccb8', stroke: 'rgba(28, 36, 48, 0.22)' },
  alluvium: { label: 'Alluvium & fill', color: '#ece1c7', stroke: 'rgba(28, 36, 48, 0.16)' },
  water: { label: 'Water', color: '#b9d3df', stroke: 'rgba(28, 36, 48, 0.14)' },
  other: { label: 'Other rocks', color: '#c2b8a4', stroke: 'rgba(28, 36, 48, 0.2)' },
};

/**
 * Classify a KIGAM lithology feature into one of the `kigamCategories` keys:
 * the three named Jurassic granites, other Jurassic granites, water, Quaternary
 * alluvium/fill, Precambrian gneiss, or everything else.
 *
 * @param feature Lithology feature with `{ code, era, … }` properties.
 */
export function kigamCategory(feature: GeoJSONFeature): string {
  const code = propertyString(feature, 'code');
  if (NAMED_GRANITE_SET.has(code)) {
    return code;
  }
  if (isGraniteUnit(code)) {
    return 'granite';
  }
  if (code === '수계') {
    return 'water';
  }
  const era = propertyString(feature, 'era');
  if (era.includes('제4기')) {
    return 'alluvium';
  }
  if (era.includes('선캄브리아')) {
    return 'gneiss';
  }
  return 'other';
}

/**
 * Whether a KIGAM lithology feature belongs to one of the granite units.
 *
 * @param feature Lithology feature with a `code` property.
 */
export function isGraniteFeature(feature: GeoJSONFeature): boolean {
  return isGraniteUnit(propertyString(feature, 'code'));
}
