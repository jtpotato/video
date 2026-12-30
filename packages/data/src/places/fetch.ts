/** @layout Natural Earth populated places fetch: GeoJSON to normalized city records */

import type { GeoJSONFeature, LonLat } from '@video/renderer';

import { fetchWithRetry, withHostLimit } from '../http.ts';

export type PlacesResolution = '110m' | '50m' | '10m';

export interface Place {
  name: string;
  lon: number;
  lat: number;
  population: number;
  rank: number;
  capital: boolean;
  worldCity: boolean;
  megacity: boolean;
  country: string;
  iso: string | null;
  region: string | null;
  scalerank: number;
  minZoom: number;
  id: number;
}

export interface PlacesData {
  resolution: PlacesResolution;
  places: Place[];
}

export interface PlacesFetchOptions {
  endpoint?: string;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  retries?: number;
}

export interface PlacesFilter {
  minPopulation?: number;
  maxPlaces?: number;
}

export const PLACES_RESOLUTIONS: readonly PlacesResolution[] = ['110m', '50m', '10m'];
export const DEFAULT_PLACES_RESOLUTION: PlacesResolution = '110m';
export const PLACES_SPEC_VERSION = 1;
export const NATURAL_EARTH_PLACES_ENDPOINT =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson';

const FETCH_TIMEOUT_MS = 45_000;
const FETCH_RETRIES = 2;
const MISSING_SENTINEL = '-99';

export function isPlacesResolution(value: unknown): value is PlacesResolution {
  return value === '110m' || value === '50m' || value === '10m';
}

export function placesSourceUrl(
  resolution: PlacesResolution,
  endpoint: string = NATURAL_EARTH_PLACES_ENDPOINT,
): string {
  return `${endpoint.replace(/\/+$/, '')}/ne_${resolution}_populated_places_simple.geojson`;
}

function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 || trimmed === MISSING_SENTINEL ? null : trimmed;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function flag(value: unknown): boolean {
  return value === 1 || value === true;
}

function pointOf(feature: GeoJSONFeature): LonLat | null {
  const geometry = feature.geometry;
  if (!geometry || geometry.type !== 'Point') {
    return null;
  }
  const lon = finiteNumber(geometry.coordinates[0]);
  const lat = finiteNumber(geometry.coordinates[1]);
  return lon === null || lat === null ? null : [lon, lat];
}

function placeName(props: Record<string, unknown>): string | null {
  return cleanText(props.name) ?? cleanText(props.nameascii);
}

function placePoint(feature: GeoJSONFeature, props: Record<string, unknown>): LonLat | null {
  const point = pointOf(feature);
  const lon = point?.[0] ?? finiteNumber(props.longitude);
  const lat = point?.[1] ?? finiteNumber(props.latitude);
  return lon === null || lat === null ? null : [lon, lat];
}

interface PlaceStats {
  population: number;
  rank: number;
  scalerank: number;
  minZoom: number;
  id: number;
}

function placeStats(props: Record<string, unknown>): PlaceStats {
  return {
    population: finiteNumber(props.pop_max) ?? 0,
    rank: finiteNumber(props.rank_max) ?? 0,
    scalerank: finiteNumber(props.scalerank) ?? 0,
    minZoom: finiteNumber(props.min_zoom) ?? 0,
    id: finiteNumber(props.ne_id) ?? 0,
  };
}

function placeFromFeature(feature: GeoJSONFeature): Place | null {
  const props = feature.properties;
  if (!props) {
    return null;
  }
  const name = placeName(props);
  const point = placePoint(feature, props);
  if (!name || !point) {
    return null;
  }
  return {
    name,
    lon: point[0],
    lat: point[1],
    ...placeStats(props),
    capital: flag(props.adm0cap),
    worldCity: flag(props.worldcity),
    megacity: flag(props.megacity),
    country: cleanText(props.adm0name) ?? '',
    iso: cleanText(props.iso_a2),
    region: cleanText(props.adm1name),
  };
}

function isFeatureCollection(value: unknown): value is { features: GeoJSONFeature[] } {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { type?: unknown }).type === 'FeatureCollection' &&
    Array.isArray((value as { features?: unknown }).features)
  );
}

export function normalizePlaces(geojson: unknown, resolution: PlacesResolution): PlacesData {
  if (!isFeatureCollection(geojson)) {
    throw new Error('Natural Earth populated places response was not a GeoJSON FeatureCollection');
  }
  const places = geojson.features
    .map(placeFromFeature)
    .filter((place): place is Place => place !== null);
  places.sort((a, b) => b.population - a.population || a.name.localeCompare(b.name));
  return { resolution, places };
}

export async function fetchPlaces(
  resolution: PlacesResolution,
  options: PlacesFetchOptions = {},
): Promise<PlacesData> {
  const url = placesSourceUrl(resolution, options.endpoint);
  const response = await withHostLimit(url, () =>
    fetchWithRetry(url, {
      timeoutMs: options.timeoutMs ?? FETCH_TIMEOUT_MS,
      retries: options.retries ?? FETCH_RETRIES,
      fetchImpl: options.fetchImpl,
      sleepImpl: options.sleepImpl,
    }),
  );
  return normalizePlaces(await response.json(), resolution);
}

export function filterPlaces(data: PlacesData, filter: PlacesFilter = {}): PlacesData {
  const minPopulation = filter.minPopulation ?? 0;
  const places = data.places.filter((place) => place.population >= minPopulation);
  const trimmed = filter.maxPlaces === undefined ? places : places.slice(0, filter.maxPlaces);
  return { resolution: data.resolution, places: trimmed };
}

export function placeLocation(place: Place): LonLat {
  return [place.lon, place.lat];
}

export function placesToLocations(places: readonly Place[]): LonLat[] {
  return places.map(placeLocation);
}
