/** @layout Source attribution constants attached to loaded data */

import type { Attribution } from '@video/renderer';

/** Attribution for OpenStreetMap data fetched from Overpass (basemaps and routes). */
export const OSM_ATTRIBUTION: Attribution = {
  text: '© OpenStreetMap contributors',
  url: 'https://www.openstreetmap.org/copyright',
  licence: 'ODbL 1.0',
};

/** Attribution for Natural Earth data bundled in `world-atlas`. */
export const NATURAL_EARTH_ATTRIBUTION: Attribution = {
  text: 'Natural Earth',
  url: 'https://www.naturalearthdata.com',
  licence: 'Public domain',
};

/** Attribution for KIGAM's 1:50,000 digital geologic map (CC BY-NC — non-commercial). */
export const KIGAM_ATTRIBUTION: Attribution = {
  text: 'Geology: KIGAM 1:50,000 digital geologic map (Geo Big Data Open Platform)',
  url: 'https://data.kigam.re.kr/',
  licence: 'CC BY-NC',
};

/** Attribution for Mapzen terrain tiles on AWS Open Data (SRTM / ETOPO1, public domain). */
export const TERRAIN_ATTRIBUTION: Attribution = {
  text: 'Terrain: Mapzen Terrain Tiles on AWS Open Data (SRTM courtesy U.S. Geological Survey; ETOPO1 NOAA)',
  url: 'https://registry.opendata.aws/terrain-tiles/',
  licence: 'Public domain',
};

/** Attribution for Our World in Data grapher charts (chart data and metadata). */
export const OWID_ATTRIBUTION: Attribution = {
  text: 'Our World in Data',
  url: 'https://ourworldindata.org',
  licence: 'CC BY 4.0',
};

/** Attribution for earthquake events from the USGS Earthquake Hazards Program (public domain). */
export const USGS_ATTRIBUTION: Attribution = {
  text: 'USGS Earthquake Hazards Program',
  url: 'https://earthquake.usgs.gov/',
  licence: 'Public domain',
};

/** Any loaded data object with its source attributions attached. */
export type WithAttribution<T> = T & { attribution: Attribution[] };

/**
 * Attach attribution entries non-enumerably to an array or nested GeoJSON piece
 * (in place) and return the typed value.
 *
 * Non-enumerable entries are readable as normal properties (including by renderer
 * auto-credit hooks) but are dropped by `JSON.stringify`, object spread, and
 * `structuredClone`; propagate them explicitly with `attachAttribution()` or
 * `attributionOf()` where needed.
 *
 * @param data Array or nested GeoJSON object to tag in place.
 * @param attribution Source attribution entries.
 */
export function attachAttribution<T extends object>(
  data: T,
  attribution: readonly Attribution[],
): WithAttribution<T> {
  Object.defineProperty(data, 'attribution', {
    value: attribution,
    enumerable: false,
    configurable: true,
    writable: true,
  });
  return data as WithAttribution<T>;
}

/**
 * Return a shallow copy of `data` with attribution attached. Arrays are copied with a
 * non-enumerable `.attribution`; plain objects keep an enumerable `.attribution`.
 *
 * @param data Data value to tag (object or array).
 * @param attribution Source attribution entries.
 */
export function withAttribution<T extends object>(
  data: T,
  attribution: Attribution[],
): WithAttribution<T> {
  if (Array.isArray(data)) {
    return attachAttribution([...data] as T, attribution);
  }
  return { ...data, attribution } as WithAttribution<T>;
}

/**
 * Read attribution attached to a value (enumerable or non-enumerable), if any.
 *
 * @param value Any loaded data value, array, or nested GeoJSON piece.
 */
export function attributionOf(value: unknown): readonly Attribution[] | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const attribution = (value as { attribution?: unknown }).attribution;
  return Array.isArray(attribution) ? (attribution as readonly Attribution[]) : undefined;
}

/**
 * Deduplicate attribution entries by text, URL, and licence, preserving first-seen
 * order. Used by derived datasets to merge credits from their dependencies.
 *
 * @param entries Attribution entries to merge.
 */
export function dedupeAttribution(entries: readonly Attribution[]): Attribution[] {
  const seen = new Set<string>();
  const result: Attribution[] = [];
  for (const entry of entries) {
    const key = `${entry.text}\0${entry.url ?? ''}\0${entry.licence ?? ''}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(entry);
  }
  return result;
}
