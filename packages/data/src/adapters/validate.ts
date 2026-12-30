/** @layout Structural validators shared by dataset descriptors and adapters */

import type { GeoJSONFeatureCollection } from '@video/renderer';

import type { BBoxTuple } from '../bounds.ts';
import type { EarthquakeRow } from '../earthquakes.ts';
import type { GeologyData } from '../geology/fetch.ts';
import type { OsmRoute } from '../osm/fetch.ts';
import type { OwidData } from '../owid.ts';
import type { PlacesData } from '../places.ts';
import type { TerrainGrid } from '../terrain/fetch.ts';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isLonLatData(value: unknown): boolean {
  return Array.isArray(value) && isFiniteNumber(value[0]) && isFiniteNumber(value[1]);
}

export function isBbox(value: unknown): value is BBoxTuple {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((part) => typeof part === 'number' && Number.isFinite(part))
  );
}

export function sameBbox(
  a: readonly (number | undefined)[],
  b: readonly (number | undefined)[],
): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

export function isFeatureCollectionData(data: unknown): data is GeoJSONFeatureCollection {
  return isRecord(data) && data.type === 'FeatureCollection' && Array.isArray(data.features);
}

export function matchesOsmSpec(
  spec: string,
  extra?: (data: unknown) => boolean,
): (data: unknown) => boolean {
  return (data) =>
    isRecord(data) &&
    data.osmSpec === spec &&
    isFeatureCollectionData(data) &&
    (!extra || extra(data));
}

function isRouteStationData(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (typeof value.name !== 'string' || !isLonLatData(value.location)) {
    return false;
  }
  return value.code === undefined || typeof value.code === 'string';
}

export function isOsmRouteData(data: unknown): data is OsmRoute {
  if (!isRecord(data) || typeof data.name !== 'string' || typeof data.ref !== 'string') {
    return false;
  }
  if (!Array.isArray(data.path) || !data.path.every(isLonLatData)) {
    return false;
  }
  return Array.isArray(data.stations) && data.stations.every(isRouteStationData);
}

export function isTerrainGridData(data: unknown): data is TerrainGrid {
  if (!isRecord(data) || !isBbox(data.bbox)) {
    return false;
  }
  if (!Number.isInteger(data.cols) || !Number.isInteger(data.rows)) {
    return false;
  }
  const cols = data.cols as number;
  const rows = data.rows as number;
  if (!Array.isArray(data.heights) || data.heights.length !== cols * rows) {
    return false;
  }
  return typeof data.min === 'number' && typeof data.max === 'number';
}

function isPlaceData(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (typeof value.name !== 'string' || value.name.length === 0) {
    return false;
  }
  if (!isFiniteNumber(value.lon) || !isFiniteNumber(value.lat)) {
    return false;
  }
  return isFiniteNumber(value.population);
}

export function isPlacesData(data: unknown): data is PlacesData {
  return (
    isRecord(data) &&
    typeof data.resolution === 'string' &&
    Array.isArray(data.places) &&
    data.places.every(isPlaceData)
  );
}

export function isOwidData(data: unknown): data is OwidData {
  if (!isRecord(data) || typeof data.chart !== 'string') {
    return false;
  }
  const checks = [
    Array.isArray(data.columns) && data.columns.length > 0,
    Array.isArray(data.rows) && data.rows.length > 0,
  ];
  return checks.every(Boolean) && isRecord((data.rows as unknown[])[0]);
}

function isEarthquakeRow(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.id === 'string' &&
    typeof value.time === 'string' &&
    isFiniteNumber(value.lon) &&
    isFiniteNumber(value.lat) &&
    isFiniteNumber(value.depthKm) &&
    isFiniteNumber(value.mag) &&
    typeof value.place === 'string'
  );
}

export function isEarthquakeRows(data: unknown): data is EarthquakeRow[] {
  return Array.isArray(data) && data.every(isEarthquakeRow);
}

export function isGeologyData(data: unknown): data is GeologyData {
  return (
    isRecord(data) &&
    isFeatureCollectionData(data.lithology) &&
    isFeatureCollectionData(data.faults)
  );
}
