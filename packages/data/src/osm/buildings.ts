/**
 * @layout Building height helpers for OSM basemap features
 *
 * `loadOsmBasemap()` / `d.osmBasemap()` can keep selected OSM tags on building
 * features with `keepTags: ['height', 'building:levels', 'levels']`; `buildingHeight()`
 * parses those tags into metres for 3D extrusion and label placement.
 */

import type { GeoJSONFeature } from '@video/renderer';

/** Default height in metres when a building has no usable height or level tags. */
export const DEFAULT_BUILDING_HEIGHT_M = 10;
/** Approximate storey height in metres used for `building:levels` / `levels`. */
export const BUILDING_LEVEL_HEIGHT_M = 3.2;

const METRES_PER_FOOT = 0.3048;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tagsOf(feature: GeoJSONFeature): Record<string, unknown> {
  const properties = isRecord(feature.properties) ? feature.properties : {};
  return isRecord(properties.tags) ? properties.tags : properties;
}

function parseNumber(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : undefined;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const match = /^\s*([0-9]+(?:\.[0-9]+)?)/.exec(value);
  if (!match) {
    return undefined;
  }
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parseHeightMetres(value: unknown): number | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }
  const text = String(value).toLowerCase();
  const amount = parseNumber(text);
  if (amount === undefined) {
    return undefined;
  }
  const feet = /(?:ft|feet|'|′)/.test(text);
  return feet ? amount * METRES_PER_FOOT : amount;
}

/**
 * Estimate a building feature's height in metres from OSM tags kept by `keepTags`.
 *
 * Precedence: explicit `height` (metres, or feet when marked `ft`/`feet`/`'`), then
 * `building:levels` / `levels` multiplied by `BUILDING_LEVEL_HEIGHT_M` (3.2 m), then
 * `DEFAULT_BUILDING_HEIGHT_M` (10 m). Tags are read from `properties.tags` when
 * present (falling back to top-level properties). Invalid or non-positive values are
 * ignored.
 *
 * @param feature OSM building feature, usually from `loadOsmBasemap({ keepTags })`.
 */
export function buildingHeight(feature: GeoJSONFeature): number {
  const tags = tagsOf(feature);
  const height = parseHeightMetres(tags.height);
  if (height !== undefined) {
    return height;
  }
  const levels = parseNumber(tags['building:levels'] ?? tags.levels);
  if (levels !== undefined) {
    return levels * BUILDING_LEVEL_HEIGHT_M;
  }
  return DEFAULT_BUILDING_HEIGHT_M;
}
