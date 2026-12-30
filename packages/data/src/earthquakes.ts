/** @layout USGS earthquake feeds, compact row adaptation, and point helpers */

import type { GeoBounds, LonLat } from '@video/renderer';

import { type BBoxTuple, osmBBox } from './bounds.ts';
import { fetchWithRetry, HttpError } from './http.ts';

export type EarthquakeWindow = 'hour' | 'day' | 'week' | 'month';

export const EARTHQUAKE_WINDOWS: readonly EarthquakeWindow[] = ['hour', 'day', 'week', 'month'];
export const DEFAULT_EARTHQUAKE_WINDOW: EarthquakeWindow = 'month';
export const DEFAULT_EARTHQUAKE_MIN_MAGNITUDE = 4.5;
export const EARTHQUAKE_SPEC_VERSION = 1;
export const USGS_EARTHQUAKE_FEED = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/';
export const USGS_EARTHQUAKE_QUERY = 'https://earthquake.usgs.gov/fdsnws/event/1/query';

const USGS_TIMEOUT_MS = 30_000;
const USGS_RETRIES = 2;

export interface EarthquakeRow {
  id: string;
  time: string;
  lon: number;
  lat: number;
  depthKm: number;
  mag: number;
  place: string;
}

export interface EarthquakeQueryOptions {
  window?: EarthquakeWindow;
  minMagnitude?: number;
  bbox?: GeoBounds;
  start?: string;
  end?: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
  retries?: number;
  timeoutMs?: number;
}

interface QuakePoint {
  lon: number;
  lat: number;
  depthKm: number;
}

interface QuakeCore {
  mag: number;
  timeMs: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function earthquakeWindow(value: unknown): EarthquakeWindow {
  if (typeof value === 'string' && (EARTHQUAKE_WINDOWS as readonly string[]).includes(value)) {
    return value as EarthquakeWindow;
  }
  throw new Error(`earthquakes window must be one of ${EARTHQUAKE_WINDOWS.join(', ')}`);
}

export function earthquakeMinMagnitude(value: number | undefined): number {
  const resolved = value ?? DEFAULT_EARTHQUAKE_MIN_MAGNITUDE;
  if (!Number.isFinite(resolved) || resolved < 0) {
    throw new Error(`earthquakes minMagnitude must be zero or more, got ${resolved}`);
  }
  return resolved;
}

function quakePoint(raw: Record<string, unknown>): QuakePoint | undefined {
  const geometry = isRecord(raw.geometry) ? raw.geometry : {};
  const coords = geometry.coordinates;
  if (!Array.isArray(coords)) {
    return undefined;
  }
  const [lon, lat, depth] = coords as unknown[];
  if (!isFiniteNumber(lon) || !isFiniteNumber(lat)) {
    return undefined;
  }
  return { lon, lat, depthKm: isFiniteNumber(depth) ? depth : 0 };
}

function quakeCore(properties: Record<string, unknown>): QuakeCore | undefined {
  if (!isFiniteNumber(properties.mag) || !isFiniteNumber(properties.time)) {
    return undefined;
  }
  if (typeof properties.type === 'string' && properties.type !== 'earthquake') {
    return undefined;
  }
  return { mag: properties.mag, timeMs: properties.time };
}

function quakeText(raw: Record<string, unknown>): string {
  if (typeof raw.id === 'string' && raw.id.length > 0) {
    return raw.id;
  }
  return `quake-${String(raw.code ?? '')}`;
}

export function quakeRow(raw: unknown): EarthquakeRow | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const properties = isRecord(raw.properties) ? raw.properties : {};
  const point = quakePoint(raw);
  const core = quakeCore(properties);
  if (!point || !core) {
    return undefined;
  }
  return {
    id: quakeText(raw),
    time: new Date(core.timeMs).toISOString(),
    lon: point.lon,
    lat: point.lat,
    depthKm: point.depthKm,
    mag: core.mag,
    place: typeof properties.place === 'string' ? properties.place : '',
  };
}

function compareRows(a: EarthquakeRow, b: EarthquakeRow): number {
  if (a.time !== b.time) {
    return a.time < b.time ? -1 : 1;
  }
  return a.id.localeCompare(b.id);
}

export function quakeRows(payload: unknown): EarthquakeRow[] {
  if (
    !isRecord(payload) ||
    payload.type !== 'FeatureCollection' ||
    !Array.isArray(payload.features)
  ) {
    throw new Error('USGS earthquakes did not return a GeoJSON FeatureCollection');
  }
  return payload.features
    .map((feature) => quakeRow(feature))
    .filter((row): row is EarthquakeRow => row !== undefined)
    .sort(compareRows);
}

export function quakePoints(rows: readonly EarthquakeRow[]): LonLat[] {
  return rows.map((row) => [row.lon, row.lat]);
}

function inBbox(row: EarthquakeRow, bbox: BBoxTuple): boolean {
  return row.lon >= bbox[0] && row.lon <= bbox[2] && row.lat >= bbox[1] && row.lat <= bbox[3];
}

function filterRows(rows: EarthquakeRow[], options: EarthquakeQueryOptions): EarthquakeRow[] {
  const minMagnitude = earthquakeMinMagnitude(options.minMagnitude);
  const bbox = options.bbox === undefined ? undefined : osmBBox(options.bbox, 'earthquakes()');
  return rows.filter((row) => row.mag >= minMagnitude && (bbox === undefined || inBbox(row, bbox)));
}

function queryUrl(options: EarthquakeQueryOptions, minMagnitude: number): string {
  const params = new URLSearchParams({
    format: 'geojson',
    minmagnitude: String(minMagnitude),
    eventtype: 'earthquake',
    orderby: 'time',
  });
  if (options.start !== undefined) {
    params.set('starttime', options.start);
  }
  if (options.end !== undefined) {
    params.set('endtime', options.end);
  }
  if (options.bbox !== undefined) {
    const bbox = osmBBox(options.bbox, 'earthquakes()');
    params.set('minlongitude', String(bbox[0]));
    params.set('minlatitude', String(bbox[1]));
    params.set('maxlongitude', String(bbox[2]));
    params.set('maxlatitude', String(bbox[3]));
  }
  return `${options.endpoint ?? USGS_EARTHQUAKE_QUERY}?${params.toString()}`;
}

export function usgsEarthquakeUrl(options: EarthquakeQueryOptions = {}): string {
  const minMagnitude = earthquakeMinMagnitude(options.minMagnitude);
  if (options.start !== undefined || options.end !== undefined) {
    return queryUrl(options, minMagnitude);
  }
  const window = earthquakeWindow(options.window ?? DEFAULT_EARTHQUAKE_WINDOW);
  return `${options.endpoint ?? USGS_EARTHQUAKE_FEED}all_${window}.geojson`;
}

export async function fetchUsgsEarthquakes(
  options: EarthquakeQueryOptions = {},
): Promise<EarthquakeRow[]> {
  const url = usgsEarthquakeUrl(options);
  let response: Response;
  try {
    response = await fetchWithRetry(url, {
      timeoutMs: options.timeoutMs ?? USGS_TIMEOUT_MS,
      retries: options.retries ?? USGS_RETRIES,
      fetchImpl: options.fetchImpl,
    });
  } catch (error) {
    if (error instanceof HttpError && error.kind === 'status') {
      throw new Error(`USGS earthquake feed failed with HTTP ${error.status}`, { cause: error });
    }
    throw error;
  }
  const payload = (await response.json()) as unknown;
  return filterRows(quakeRows(payload), options);
}
