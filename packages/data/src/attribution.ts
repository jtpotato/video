/** @layout Source attribution constants attached to loaded data */

import type { Attribution } from '@video/renderer';

export const OSM_ATTRIBUTION: Attribution = {
  text: '© OpenStreetMap contributors',
  url: 'https://www.openstreetmap.org/copyright',
  licence: 'ODbL 1.0',
};

export const NATURAL_EARTH_ATTRIBUTION: Attribution = {
  text: 'Natural Earth',
  url: 'https://www.naturalearthdata.com',
  licence: 'Public domain',
};

export const KIGAM_ATTRIBUTION: Attribution = {
  text: 'Geology: KIGAM 1:50,000 digital geologic map (Geo Big Data Open Platform)',
  url: 'https://data.kigam.re.kr/',
  licence: 'CC BY-NC',
};

export const TERRAIN_ATTRIBUTION: Attribution = {
  text: 'Terrain: Mapzen Terrain Tiles on AWS Open Data (SRTM courtesy U.S. Geological Survey; ETOPO1 NOAA)',
  url: 'https://registry.opendata.aws/terrain-tiles/',
  licence: 'Public domain',
};

export const OWID_ATTRIBUTION: Attribution = {
  text: 'Our World in Data',
  url: 'https://ourworldindata.org',
  licence: 'CC BY 4.0',
};

export const USGS_ATTRIBUTION: Attribution = {
  text: 'USGS Earthquake Hazards Program',
  url: 'https://earthquake.usgs.gov/',
  licence: 'Public domain',
};

export type WithAttribution<T> = T & { attribution: Attribution[] };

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

export function withAttribution<T extends object>(
  data: T,
  attribution: Attribution[],
): WithAttribution<T> {
  if (Array.isArray(data)) {
    return attachAttribution([...data] as T, attribution);
  }
  return { ...data, attribution } as WithAttribution<T>;
}

export function attributionOf(value: unknown): readonly Attribution[] | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const attribution = (value as { attribution?: unknown }).attribution;
  return Array.isArray(attribution) ? (attribution as readonly Attribution[]) : undefined;
}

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
