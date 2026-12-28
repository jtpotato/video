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

/** Any loaded data object with its source attributions attached. */
export type WithAttribution<T> = T & { attribution: Attribution[] };

/** Return a shallow copy of `data` with `attribution` metadata attached. */
export function withAttribution<T extends object>(
  data: T,
  attribution: Attribution[],
): WithAttribution<T> {
  return { ...data, attribution };
}
