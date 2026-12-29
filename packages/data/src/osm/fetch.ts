/**
 * @layout Browser-safe Overpass fetch and GeoJSON conversion for OSM basemaps and routes
 *
 * Fetch OSM basemaps and transit routes from Overpass, convert them to compact
 * layer-tagged GeoJSON, and slice routes between stations.
 *
 * ```ts
 * import { fetchOsm, fetchOsmRoute, routeSegment } from '@video/data';
 *
 * const basemap = await fetchOsm([127.05, 37.64, 127.14, 37.71]);
 * ```
 */

import {
  cumulativeLengths,
  type GeoJSONFeature,
  type GeoJSONFeatureCollection,
  type GeoJSONGeometry,
  type LonLat,
  lonLatToWorld,
  OSM_LAYERS,
  type OsmLayer,
  type Vec2,
} from '@video/renderer';

import { assembleOceanGeometry } from './coastline.ts';

/** Geographic bounding box `[west, south, east, north]` in degrees. */
export type OsmBBox = [west: number, south: number, east: number, north: number];

/** Options for Overpass HTTP requests. */
export interface OverpassRequestOptions {
  /** Overpass interpreter endpoint (default `https://overpass-api.de/api/interpreter`). */
  endpoint?: string;
  /** Request timeout in milliseconds (default 90000). */
  timeoutMs?: number;
  /** Retries for transient failures: HTTP 429/502/503/504 and network errors (default 2). */
  retries?: number;
  /** Initial backoff delay in milliseconds, doubled per retry (default 1000). */
  retryDelayMs?: number;
  /** Override fetch implementation (useful for tests). */
  fetchImpl?: typeof fetch;
  /** Override sleep between retries (useful for tests). */
  sleepImpl?: (ms: number) => Promise<void>;
}

/** Options for `fetchOsm()`. */
export interface OsmFetchOptions extends OverpassRequestOptions {
  /** Restrict the fetch to these layers (default all). */
  layers?: readonly OsmLayer[];
}

/** A station on an OSM route relation. */
export interface OsmRouteStation {
  /**
   * Station name resolved from the first non-empty tag among `name`, `name:ko`,
   * `name:en`, `official_name`, `local_name`, `short_name`, `alt_name`, ref tags,
   * any other localized name tag, and member tags (empty when no label exists).
   */
  name: string;
  /** Station location in lon/lat degrees. */
  location: LonLat;
  /** Optional station code (from `ref` or `local_ref`). */
  code?: string;
}

/** An ordered OSM transit route with its stations. */
export interface OsmRoute {
  /** Route name. */
  name: string;
  /** Route reference code. */
  ref: string;
  /** Optional route color from OSM tags. */
  colour?: string;
  /** Ordered lon/lat path along the route. */
  path: LonLat[];
  /** Stations ordered along the path. */
  stations: OsmRouteStation[];
}

/** An OSM transit route relation match returned by `searchOsmRoutes()`. */
export interface OsmRouteMatch {
  /** OSM relation id. */
  id: number;
  /** `name` tag, e.g. `Gyeongbu KTX: Seoul -> Busan`. */
  name?: string;
  /** `ref` tag, e.g. `4`. */
  ref?: string;
  /** `route` tag, e.g. `subway`, `train`, or `bus`. */
  route: string;
  /** `operator` tag. */
  operator?: string;
  /** `colour` tag. */
  colour?: string;
}

/** Options for `searchOsmRoutes()`. */
export interface OsmRouteSearchOptions extends OverpassRequestOptions {
  /** Geographic area to search, `[west, south, east, north]` in degrees. */
  bbox: OsmBBox;
  /** Case-insensitive substring matched against `name`, `ref`, and `operator`. */
  query?: string;
  /** OSM `route` values to include (default `train`, `subway`, `light_rail`, `tram`, `bus`). */
  routes?: readonly string[];
  /** Maximum matches returned (default 10). */
  limit?: number;
}

/** A slice of an `OsmRoute` between two stations. */
export interface OsmRouteSegment {
  /** Ordered lon/lat path for the segment. */
  path: LonLat[];
  /** Stations within the segment. */
  stations: OsmRouteStation[];
}

/** Default Overpass API interpreter endpoint. */
export const DEFAULT_OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter';
const USER_AGENT = 'video-renderer-osm/0.1 (https://github.com/jtpotato/video)';
const DEFAULT_TIMEOUT_MS = 90_000;
const DEFAULT_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 1_000;
const TRANSIENT_STATUSES = new Set([429, 502, 503, 504]);
const COASTLINE_MARGIN = 0.25;
const OSM_SPEC_VERSION = 3;
/** Version of the route parser output; bump to invalidate metadata-aware route caches. */
export const OSM_ROUTE_SPEC_VERSION = 1;
const ROUTE_SEARCH_TYPES = ['train', 'subway', 'light_rail', 'tram', 'bus'] as const;
const STATION_NAME_KEYS = [
  'name',
  'name:ko',
  'name:en',
  'official_name',
  'local_name',
  'short_name',
  'alt_name',
  'ref',
  'local_ref',
  'int_ref',
  'nat_ref',
  'reg_ref',
] as const;
const STATION_NAME_KEY_PATTERN = /^(name|official_name|local_name|short_name|alt_name)(:|$)/;

const LAYER_QUERIES: Record<OsmLayer, string[]> = {
  ocean: ['way["natural"="coastline"]'],
  green: [
    'way["leisure"~"^(park|garden|nature_reserve)$"]',
    'way["landuse"~"^(forest|grass|recreation_ground|meadow)$"]',
    'way["natural"~"^(wood|scrub)$"]',
    'relation["type"="multipolygon"]["leisure"~"^(park|garden|nature_reserve)$"]',
    'relation["type"="multipolygon"]["landuse"~"^(forest|grass|recreation_ground|meadow)$"]',
    'relation["type"="multipolygon"]["natural"~"^(wood|scrub)$"]',
  ],
  water: [
    'way["natural"="water"]',
    'way["waterway"="riverbank"]',
    'way["landuse"="reservoir"]',
    'way["waterway"~"^(river|stream|canal|drain|ditch)$"]',
    'relation["type"="multipolygon"]["natural"="water"]',
    'relation["type"="multipolygon"]["waterway"="riverbank"]',
    'relation["type"="multipolygon"]["landuse"="reservoir"]',
  ],
  building: ['way["building"]', 'relation["type"="multipolygon"]["building"]'],
  road_major: ['way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"]'],
  road_minor: ['way["highway"~"^(residential|unclassified|service|living_street)$"]'],
  road_path: ['way["highway"~"^(footway|path|cycleway|steps|track)$"]'],
  rail: ['way["railway"~"^(rail|subway|light_rail|tram)$"]'],
};

const GREEN_LEISURE = new Set(['park', 'garden', 'nature_reserve']);
const GREEN_LANDUSE = new Set(['forest', 'grass', 'recreation_ground', 'meadow']);
const GREEN_NATURAL = new Set(['wood', 'scrub']);
const WATERWAY_LINES = new Set(['river', 'stream', 'canal', 'drain', 'ditch']);
const ROAD_MAJOR = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
]);
const ROAD_MINOR = new Set(['residential', 'unclassified', 'service', 'living_street']);
const ROAD_PATH = new Set(['footway', 'path', 'cycleway', 'steps', 'track']);
const RAIL = new Set(['rail', 'subway', 'light_rail', 'tram']);

type OsmTags = Record<string, string>;

function isWater(tags: OsmTags): boolean {
  return (
    tags.natural === 'water' ||
    tags.waterway === 'riverbank' ||
    tags.landuse === 'reservoir' ||
    (tags.waterway !== undefined && WATERWAY_LINES.has(tags.waterway))
  );
}

function isGreen(tags: OsmTags): boolean {
  return (
    (tags.leisure !== undefined && GREEN_LEISURE.has(tags.leisure)) ||
    (tags.landuse !== undefined && GREEN_LANDUSE.has(tags.landuse)) ||
    (tags.natural !== undefined && GREEN_NATURAL.has(tags.natural))
  );
}

function highwayLayer(highway: string | undefined): OsmLayer | undefined {
  if (highway === undefined) {
    return undefined;
  }
  if (ROAD_MAJOR.has(highway)) {
    return 'road_major';
  }
  if (ROAD_MINOR.has(highway)) {
    return 'road_minor';
  }
  if (ROAD_PATH.has(highway)) {
    return 'road_path';
  }
  return undefined;
}

/**
 * Classify OSM tags into the fixed basemap layer taxonomy.
 *
 * @param tags OSM element tags.
 */
export function classifyOsmTags(tags: OsmTags | undefined): OsmLayer | undefined {
  if (!tags) {
    return undefined;
  }
  if (isWater(tags)) {
    return 'water';
  }
  if (isGreen(tags)) {
    return 'green';
  }
  if (tags.building !== undefined && tags.building !== 'no') {
    return 'building';
  }
  if (tags.railway !== undefined && RAIL.has(tags.railway)) {
    return 'rail';
  }
  return highwayLayer(tags.highway);
}

function bboxInRange(bbox: OsmBBox): boolean {
  const [west, south, east, north] = bbox;
  return west >= -180 && east <= 180 && south >= -90 && north <= 90;
}

function validateBbox(bbox: OsmBBox): void {
  if (bbox.length !== 4 || !bbox.every(Number.isFinite)) {
    throw new Error('Bounding box must be [west, south, east, north] with finite numbers');
  }
  const [west, south, east, north] = bbox;
  if (west >= east || south >= north) {
    throw new Error(`Invalid bbox [${bbox.join(', ')}]: expected west < east and south < north`);
  }
  if (!bboxInRange(bbox)) {
    throw new Error(`Invalid bbox [${bbox.join(', ')}]: coordinates out of range`);
  }
}

/**
 * Parse a `west,south,east,north` CLI value into a validated bbox.
 *
 * @param value Comma-separated bbox string.
 */
export function parseBbox(value: string): OsmBBox {
  const parts = value.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    throw new Error(`Expected --bbox west,south,east,north, got "${value}"`);
  }
  const bbox: OsmBBox = [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
  validateBbox(bbox);
  return bbox;
}

/** Validate that every layer name is in the fixed OSM layer taxonomy. */
export function validateLayers(layers: readonly OsmLayer[]): void {
  if (layers.length === 0) {
    throw new Error(`At least one OSM layer is required: ${OSM_LAYERS.join(', ')}`);
  }
  for (const layer of layers) {
    if (!(OSM_LAYERS as readonly string[]).includes(layer)) {
      throw new Error(`Unknown OSM layer "${layer}". Valid layers: ${OSM_LAYERS.join(', ')}`);
    }
  }
}

/**
 * Build the Overpass QL query for a basemap bbox and layer subset.
 *
 * @param bbox Geographic bounds in degrees.
 * @param layers Layers to include (default all `OSM_LAYERS`).
 */
export function buildOsmQuery(bbox: OsmBBox, layers: readonly OsmLayer[] = OSM_LAYERS): string {
  validateBbox(bbox);
  validateLayers(layers);
  const box = overpassBox(bbox);
  const coastBox = overpassBox(expandBbox(bbox, COASTLINE_MARGIN));
  const filters = layers.flatMap((layer) => {
    const queryBox = layer === 'ocean' ? coastBox : box;
    return LAYER_QUERIES[layer].map((filter) => `${filter}${queryBox};`);
  });
  return `[out:json][timeout:60];\n(\n  ${filters.join('\n  ')}\n);\nout body geom;`;
}

function overpassBox(bbox: OsmBBox): string {
  const [west, south, east, north] = bbox;
  return `(${south},${west},${north},${east})`;
}

function expandBbox(bbox: OsmBBox, fraction: number): OsmBBox {
  const [west, south, east, north] = bbox;
  const margin = Math.max(east - west, north - south) * fraction;
  return [
    Math.max(-180, west - margin),
    Math.max(-90, south - margin),
    Math.min(180, east + margin),
    Math.min(90, north + margin),
  ];
}

/**
 * Build the Overpass QL query for a route relation plus its member node tags.
 *
 * @param relationId OSM relation id of the route.
 */
export function buildRouteQuery(relationId: number): string {
  if (!Number.isInteger(relationId) || relationId <= 0) {
    throw new Error(`Route relation id must be a positive integer, got "${relationId}"`);
  }
  return `[out:json][timeout:60];\nrel(${relationId});\nout body geom;\nnode(r);\nout body;`;
}

interface OverpassGeometryPoint {
  lat: number;
  lon: number;
}

interface OverpassMember {
  type: string;
  ref: number;
  role?: string;
  lat?: number;
  lon?: number;
  geometry?: OverpassGeometryPoint[];
  tags?: OsmTags;
}

interface OverpassElement {
  type: string;
  id: number;
  tags?: OsmTags;
  geometry?: OverpassGeometryPoint[];
  members?: OverpassMember[];
  lat?: number;
  lon?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOverpassElement(value: unknown): value is OverpassElement {
  return isRecord(value) && typeof value.type === 'string' && typeof value.id === 'number';
}

function parseOverpassResponse(value: unknown): OverpassElement[] {
  if (!isRecord(value) || !Array.isArray(value.elements)) {
    throw new Error('Invalid Overpass response: expected an "elements" array');
  }
  if (!value.elements.every(isOverpassElement)) {
    throw new Error('Invalid Overpass response: malformed element in "elements"');
  }
  return value.elements;
}

function roundCoord(value: number): number {
  const rounded = Math.round(value * 1e5) / 1e5;
  return rounded === 0 ? 0 : rounded;
}

function roundLocation(lon: number, lat: number): LonLat {
  return [roundCoord(lon), roundCoord(lat)];
}

function geometryToLocations(geometry: OverpassGeometryPoint[] | undefined): LonLat[] {
  if (!geometry) {
    return [];
  }
  const points: LonLat[] = [];
  for (const point of geometry) {
    if (!Number.isFinite(point.lon) || !Number.isFinite(point.lat)) {
      continue;
    }
    const location = roundLocation(point.lon, point.lat);
    const previous = points[points.length - 1];
    if (!previous || previous[0] !== location[0] || previous[1] !== location[1]) {
      points.push(location);
    }
  }
  return points;
}

function sameLocation(a: LonLat, b: LonLat): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

function closeEnough(a: LonLat, b: LonLat): boolean {
  return Math.abs(a[0] - b[0]) <= 1e-5 && Math.abs(a[1] - b[1]) <= 1e-5;
}

function distanceBetween(a: LonLat, b: LonLat): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function isClosedRing(points: LonLat[]): boolean {
  return points.length >= 4 && sameLocation(points[0]!, points[points.length - 1]!);
}

function wayGeometry(points: LonLat[]): GeoJSONGeometry | null {
  if (points.length < 2) {
    return null;
  }
  if (isClosedRing(points)) {
    return { type: 'Polygon', coordinates: [points] };
  }
  return { type: 'LineString', coordinates: points };
}

function appendWay(path: LonLat[], way: LonLat[]): void {
  const end = path[path.length - 1]!;
  const reversed = distanceBetween(end, way[way.length - 1]!) < distanceBetween(end, way[0]!);
  const points = reversed ? [...way].reverse() : way;
  const startIndex = closeEnough(end, points[0]!) ? 1 : 0;
  for (let i = startIndex; i < points.length; i++) {
    path.push(points[i]!);
  }
}

function findConnectingWay(open: LonLat[][], end: LonLat): number {
  return open.findIndex(
    (way) => closeEnough(end, way[0]!) || closeEnough(end, way[way.length - 1]!),
  );
}

function buildRing(open: LonLat[][]): LonLat[] | undefined {
  const first = open.shift();
  if (!first) {
    return undefined;
  }
  const ring = [...first];
  while (!sameLocation(ring[0]!, ring[ring.length - 1]!)) {
    const index = findConnectingWay(open, ring[ring.length - 1]!);
    if (index < 0) {
      return undefined;
    }
    const [next] = open.splice(index, 1);
    appendWay(ring, next!);
  }
  return ring.length >= 4 ? ring : undefined;
}

function stitchRings(ways: LonLat[][]): LonLat[][] {
  const rings: LonLat[][] = [];
  const open: LonLat[][] = [];
  for (const way of ways) {
    if (isClosedRing(way)) {
      rings.push(way);
    } else if (way.length >= 2) {
      open.push([...way]);
    }
  }
  while (open.length > 0) {
    const ring = buildRing(open);
    if (ring) {
      rings.push(ring);
    }
  }
  return rings;
}

function pointInRing(point: LonLat, ring: LonLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    const crosses = yi > point[1] !== yj > point[1];
    if (crosses && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function multipolygonGeometry(
  outerRings: LonLat[][],
  innerRings: LonLat[][],
): GeoJSONGeometry | null {
  if (outerRings.length === 0) {
    return null;
  }
  const polygons = outerRings.map((outer) => {
    const holes = innerRings.filter((inner) => pointInRing(inner[0]!, outer));
    return [outer, ...holes];
  });
  if (polygons.length === 1) {
    return { type: 'Polygon', coordinates: polygons[0]! };
  }
  return { type: 'MultiPolygon', coordinates: polygons };
}

function relationGeometry(element: OverpassElement): GeoJSONGeometry | null {
  const outerWays: LonLat[][] = [];
  const innerWays: LonLat[][] = [];
  for (const member of element.members ?? []) {
    if (member.type !== 'way') {
      continue;
    }
    const points = geometryToLocations(member.geometry);
    if (points.length < 2) {
      continue;
    }
    if (member.role === 'inner') {
      innerWays.push(points);
    } else {
      outerWays.push(points);
    }
  }
  return multipolygonGeometry(stitchRings(outerWays), stitchRings(innerWays));
}

function elementGeometry(element: OverpassElement): GeoJSONGeometry | null {
  if (element.type === 'way') {
    return wayGeometry(geometryToLocations(element.geometry));
  }
  if (element.type === 'relation' && element.tags?.type === 'multipolygon') {
    return relationGeometry(element);
  }
  return null;
}

function elementToFeature(
  element: OverpassElement,
  allowed: Set<OsmLayer> | undefined,
): GeoJSONFeature | null {
  const layer = classifyOsmTags(element.tags);
  if (!layer || (allowed && !allowed.has(layer))) {
    return null;
  }
  const geometry = elementGeometry(element);
  if (!geometry) {
    return null;
  }
  return { type: 'Feature', properties: { layer }, geometry };
}

/** Options for `overpassToGeoJSON()`. */
export interface OsmParseOptions {
  /** Only include these layers (default all). */
  layers?: readonly OsmLayer[];
  /** Bounding box used to close coastline chains into ocean polygons. */
  bbox?: OsmBBox;
}

function isCoastline(element: OverpassElement): boolean {
  return element.type === 'way' && element.tags?.natural === 'coastline';
}

function coastlineWays(elements: OverpassElement[]): LonLat[][] {
  return elements
    .filter(isCoastline)
    .map((element) => geometryToLocations(element.geometry))
    .filter((way) => way.length >= 2);
}

function oceanFeature(
  elements: OverpassElement[],
  bbox: OsmBBox | undefined,
  allowed: Set<OsmLayer> | undefined,
): GeoJSONFeature | undefined {
  if (!bbox || (allowed && !allowed.has('ocean'))) {
    return undefined;
  }
  const geometry = assembleOceanGeometry(coastlineWays(elements), bbox);
  return geometry ? { type: 'Feature', properties: { layer: 'ocean' }, geometry } : undefined;
}

/**
 * Convert an Overpass JSON response into a compact layer-tagged FeatureCollection.
 *
 * @param response Parsed Overpass JSON response.
 * @param options Layer filter and bbox for ocean polygon assembly.
 */
export function overpassToGeoJSON(
  response: unknown,
  options: OsmParseOptions = {},
): GeoJSONFeatureCollection {
  const elements = parseOverpassResponse(response);
  const allowed = options.layers ? new Set<OsmLayer>(options.layers) : undefined;
  const features: GeoJSONFeature[] = [];
  const ocean = oceanFeature(elements, options.bbox, allowed);
  if (ocean) {
    features.push(ocean);
  }
  for (const element of elements) {
    const feature = elementToFeature(element, allowed);
    if (feature) {
      features.push(feature);
    }
  }
  return { type: 'FeatureCollection', features };
}

/**
 * Stable fingerprint of the Overpass fetch spec for a layer subset.
 *
 * `loadOsmBasemap()` stores it in cache metadata and refetches when the layer
 * taxonomy or query definitions change.
 *
 * @param layers Layers requested from Overpass (default all `OSM_LAYERS`).
 */
export function osmBasemapSpec(layers: readonly OsmLayer[] = OSM_LAYERS): string {
  const source = JSON.stringify({
    version: OSM_SPEC_VERSION,
    layers,
    queries: layers.map((layer) => LAYER_QUERIES[layer]),
  });
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function findNextSegment(remaining: LonLat[][], end: LonLat): number {
  let best = -1;
  let bestDistance = 0.01;
  remaining.forEach((segment, index) => {
    const distance = Math.min(
      distanceBetween(end, segment[0]!),
      distanceBetween(end, segment[segment.length - 1]!),
    );
    if (distance <= bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

function chainRouteWays(segments: LonLat[][]): LonLat[] {
  const remaining = segments
    .filter((segment) => segment.length >= 2)
    .map((segment) => [...segment]);
  const first = remaining.shift();
  if (!first) {
    return [];
  }
  const path: LonLat[] = [...first];
  while (remaining.length > 0) {
    const index = findNextSegment(remaining, path[path.length - 1]!);
    if (index < 0) {
      break;
    }
    const [segment] = remaining.splice(index, 1);
    appendWay(path, segment!);
  }
  return path;
}

function isStopRole(role: string | undefined): boolean {
  if (!role) {
    return false;
  }
  return (
    role === 'stop' ||
    role.startsWith('stop_') ||
    role === 'platform' ||
    role.startsWith('platform_')
  );
}

function memberLocation(
  member: OverpassMember,
  node: OverpassElement | undefined,
): LonLat | undefined {
  const lon = node?.lon ?? member.lon;
  const lat = node?.lat ?? member.lat;
  if (lon === undefined || lat === undefined) {
    return undefined;
  }
  return roundLocation(lon, lat);
}

function nonEmptyTag(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function mergeStationTags(nodeTags: OsmTags | undefined, memberTags: OsmTags | undefined): OsmTags {
  const merged: OsmTags = { ...(memberTags ?? {}) };
  for (const [key, value] of Object.entries(nodeTags ?? {})) {
    if (nonEmptyTag(value) || merged[key] === undefined) {
      merged[key] = value;
    }
  }
  return merged;
}

function stationName(tags: OsmTags): string {
  for (const key of STATION_NAME_KEYS) {
    const value = nonEmptyTag(tags[key]);
    if (value) {
      return value;
    }
  }
  for (const [key, raw] of Object.entries(tags)) {
    if (!STATION_NAME_KEY_PATTERN.test(key)) {
      continue;
    }
    const value = nonEmptyTag(raw);
    if (value) {
      return value;
    }
  }
  return '';
}

function stationCode(tags: OsmTags): string | undefined {
  return nonEmptyTag(tags.ref) ?? nonEmptyTag(tags.local_ref);
}

function stationFromMember(
  member: OverpassMember,
  nodes: Map<number, OverpassElement>,
): OsmRouteStation | undefined {
  const node = nodes.get(member.ref);
  const location = memberLocation(member, node);
  if (!location) {
    return undefined;
  }
  const tags = mergeStationTags(node?.tags, member.tags);
  const station: OsmRouteStation = { name: stationName(tags), location };
  const code = stationCode(tags);
  if (code) {
    station.code = code;
  }
  return station;
}

function routeStations(
  members: OverpassMember[],
  nodes: Map<number, OverpassElement>,
): OsmRouteStation[] {
  const stations: OsmRouteStation[] = [];
  const seen = new Set<string>();
  for (const member of members) {
    if (member.type !== 'node' || !isStopRole(member.role)) {
      continue;
    }
    const station = stationFromMember(member, nodes);
    if (!station) {
      continue;
    }
    const key = station.name || `${station.location[0]},${station.location[1]}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    stations.push(station);
  }
  return stations;
}

function routeWaySegments(members: OverpassMember[]): LonLat[][] {
  const segments: LonLat[][] = [];
  for (const member of members) {
    if (member.type !== 'way' || member.role?.startsWith('platform')) {
      continue;
    }
    const points = geometryToLocations(member.geometry);
    if (points.length >= 2) {
      segments.push(points);
    }
  }
  return segments;
}

function distanceAlongPath(point: Vec2, world: Vec2[], lengths: number[], total: number): number {
  let bestDistance = Infinity;
  let bestAlong = total;
  for (let i = 1; i < world.length; i++) {
    const a = world[i - 1]!;
    const b = world[i]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const lengthSq = dx * dx + dy * dy;
    const raw = lengthSq === 0 ? 0 : ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq;
    const k = Math.max(0, Math.min(1, raw));
    const distance = (point[0] - (a[0] + dx * k)) ** 2 + (point[1] - (a[1] + dy * k)) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      bestAlong = lengths[i - 1]! + (lengths[i]! - lengths[i - 1]!) * k;
    }
  }
  return bestAlong;
}

function orderStationsAlongPath(stations: OsmRouteStation[], path: LonLat[]): OsmRouteStation[] {
  if (path.length < 2 || stations.length < 2) {
    return stations;
  }
  const world = path.map((location) => lonLatToWorld(location));
  const { lengths, total } = cumulativeLengths(world);
  const ordered = stations.map((station, index) => ({
    station,
    index,
    along: distanceAlongPath(lonLatToWorld(station.location), world, lengths, total),
  }));
  ordered.sort((a, b) => a.along - b.along || a.index - b.index);
  return ordered.map((entry) => entry.station);
}

function findRouteRelation(elements: OverpassElement[], relationId?: number): OverpassElement {
  const relation = elements.find(
    (element) =>
      element.type === 'relation' && (relationId === undefined || element.id === relationId),
  );
  if (!relation) {
    const suffix = relationId === undefined ? '' : ` ${relationId}`;
    throw new Error(`Overpass response did not include route relation${suffix}`);
  }
  return relation;
}

function nodeIndex(elements: OverpassElement[]): Map<number, OverpassElement> {
  const nodes = new Map<number, OverpassElement>();
  for (const element of elements) {
    if (element.type === 'node') {
      nodes.set(element.id, element);
    }
  }
  return nodes;
}

/**
 * Parse an Overpass route relation response into an ordered path and station list.
 *
 * @param response Parsed Overpass JSON response.
 * @param relationId Optional relation id to select when multiple relations are present.
 */
export function parseOsmRoute(response: unknown, relationId?: number): OsmRoute {
  const elements = parseOverpassResponse(response);
  const relation = findRouteRelation(elements, relationId);
  const tags = relation.tags ?? {};
  const members = relation.members ?? [];
  const path = chainRouteWays(routeWaySegments(members));
  const stations = orderStationsAlongPath(routeStations(members, nodeIndex(elements)), path);
  const route: OsmRoute = {
    name: tags.name ?? tags['name:en'] ?? `Route ${relation.id}`,
    ref: tags.ref ?? '',
    path,
    stations,
  };
  const colour = tags.colour ?? tags.color;
  if (colour) {
    route.colour = colour;
  }
  return route;
}

function findRouteStation(
  route: OsmRoute,
  query: string,
): { station: OsmRouteStation; index: number } {
  const index = route.stations.findIndex(
    (station) => station.code === query || station.name === query,
  );
  if (index < 0) {
    const available = route.stations
      .map((station) => (station.code ? `${station.code} ${station.name}` : station.name))
      .join(', ');
    const suffix = available ? ` (available: ${available})` : '';
    throw new Error(`Station "${query}" not found on route "${route.name}"${suffix}`);
  }
  return { station: route.stations[index]!, index };
}

function nearestPathIndex(path: LonLat[], location: LonLat): number {
  if (path.length === 0) {
    throw new Error('Route has no path points');
  }
  const target = lonLatToWorld(location);
  let bestIndex = 0;
  let bestDistance = Infinity;
  path.forEach((point, index) => {
    const world = lonLatToWorld(point);
    const distance = (world[0] - target[0]) ** 2 + (world[1] - target[1]) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  });
  return bestIndex;
}

/**
 * Slice a route between two stations (codes or names), inclusive, always running from `from` to `to`.
 * Reverse direction slices the path backwards and reverses it so the result starts at `from`.
 *
 * @param route Parsed OSM route.
 * @param from Start station code or name.
 * @param to End station code or name.
 */
export function routeSegment(route: OsmRoute, from: string, to: string): OsmRouteSegment {
  const start = findRouteStation(route, from);
  const end = findRouteStation(route, to);
  const startVertex = nearestPathIndex(route.path, start.station.location);
  const endVertex = nearestPathIndex(route.path, end.station.location);
  const forward = startVertex <= endVertex;
  const lowVertex = forward ? startVertex : endVertex;
  const highVertex = forward ? endVertex : startVertex;
  const path = route.path.slice(lowVertex, highVertex + 1);
  const lowStation = Math.min(start.index, end.index);
  const highStation = Math.max(start.index, end.index);
  const stations = route.stations.slice(lowStation, highStation + 1);
  return {
    path: forward ? path : [...path].reverse(),
    stations: forward ? stations : [...stations].reverse(),
  };
}

function snippet(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  return collapsed.length > 160 ? `${collapsed.slice(0, 157)}...` : collapsed;
}

function overpassHttpError(status: number, body: string): string {
  if (status === 429) {
    return 'Overpass rate limit reached (HTTP 429). Wait a minute and retry, or pass --endpoint <url> to use another Overpass server.';
  }
  if (status === 504 || status === 502 || status === 503) {
    return `Overpass timed out or is unavailable (HTTP ${status}). Retry later or pass --endpoint <url>.`;
  }
  if (status === 400) {
    return `Overpass rejected the query (HTTP 400): ${snippet(body)}`;
  }
  return `Overpass request failed (HTTP ${status}): ${snippet(body)}`;
}

function describeError(error: unknown, timeoutMs: number): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return `request timed out after ${timeoutMs}ms`;
    }
    return error.message;
  }
  return String(error);
}

function parseOverpassJson(text: string, endpoint: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Overpass returned invalid JSON from ${endpoint}: ${snippet(text)}`);
  }
  if (isRecord(parsed) && typeof parsed.remark === 'string' && parsed.remark.length > 0) {
    throw new Error(`Overpass query failed: ${parsed.remark}`);
  }
  return parsed;
}

class TransientOverpassError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'TransientOverpassError';
  }
}

function isTransientStatus(status: number): boolean {
  return TRANSIENT_STATUSES.has(status);
}

const UNREACHABLE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

function isUnreachable(error: unknown): boolean {
  const direct = (error as { code?: unknown } | null | undefined)?.code;
  const cause = (error as { cause?: { code?: unknown } } | null | undefined)?.cause?.code;
  return [direct, cause].some((code) => typeof code === 'string' && UNREACHABLE_CODES.has(code));
}

async function postOverpass(
  endpoint: string,
  query: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<Response> {
  try {
    return await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': USER_AGENT,
      },
      body: new URLSearchParams({ data: query }).toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const message = `Overpass request to ${endpoint} failed: ${describeError(error, timeoutMs)}`;
    if (isUnreachable(error)) {
      throw new Error(message, { cause: error });
    }
    throw new TransientOverpassError(message, { cause: error });
  }
}

async function readOverpassBody(
  response: Response,
  endpoint: string,
  timeoutMs: number,
): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    throw new TransientOverpassError(
      `Overpass response from ${endpoint} failed: ${describeError(error, timeoutMs)}`,
      { cause: error },
    );
  }
}

async function overpassAttempt(query: string, options: OverpassRequestOptions): Promise<unknown> {
  const endpoint = options.endpoint ?? DEFAULT_OVERPASS_ENDPOINT;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const response = await postOverpass(endpoint, query, timeoutMs, options.fetchImpl ?? fetch);
  const text = await readOverpassBody(response, endpoint, timeoutMs);
  if (!response.ok) {
    const message = overpassHttpError(response.status, text);
    if (isTransientStatus(response.status)) {
      throw new TransientOverpassError(message);
    }
    throw new Error(message);
  }
  return parseOverpassJson(text, endpoint);
}

function retryCount(options: OverpassRequestOptions): number {
  const retries = options.retries ?? DEFAULT_RETRIES;
  if (!Number.isInteger(retries) || retries < 0) {
    throw new Error(`Overpass retries must be a non-negative integer, got "${retries}"`);
  }
  return retries;
}

function retryDelay(options: OverpassRequestOptions): number {
  const delay = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  if (!Number.isFinite(delay) || delay < 0) {
    throw new Error(`Overpass retryDelayMs must be a non-negative number, got "${delay}"`);
  }
  return delay;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function exhaustedError(error: TransientOverpassError, attempts: number): Error {
  const suffix = attempts > 1 ? ` (after ${attempts} attempts)` : '';
  const message = `${error.message.replace(/\.$/, '')}${suffix}.`;
  return new Error(message, { cause: error.cause ?? error });
}

async function overpassRequest(query: string, options: OverpassRequestOptions): Promise<unknown> {
  const retries = retryCount(options);
  const baseDelay = retryDelay(options);
  const sleep = options.sleepImpl ?? defaultSleep;
  let lastError: TransientOverpassError | undefined;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await overpassAttempt(query, options);
    } catch (error) {
      if (!(error instanceof TransientOverpassError)) {
        throw error;
      }
      lastError = error;
      if (attempt < retries) {
        await sleep(baseDelay * 2 ** attempt);
      }
    }
  }
  throw exhaustedError(lastError!, retries + 1);
}

/**
 * Fetch an OSM basemap for a bbox from Overpass and convert it to layer-tagged GeoJSON.
 *
 * @param bbox Geographic bounds in degrees.
 * @param options Endpoint, timeout, retry, and layer options.
 */
export async function fetchOsm(
  bbox: OsmBBox,
  options: OsmFetchOptions = {},
): Promise<GeoJSONFeatureCollection> {
  const layers = options.layers ?? OSM_LAYERS;
  const query = buildOsmQuery(bbox, layers);
  const response = await overpassRequest(query, options);
  return overpassToGeoJSON(response, { layers, bbox });
}

function routePattern(routes: readonly string[]): string {
  if (routes.length === 0) {
    throw new Error('At least one OSM route type is required');
  }
  return routes.map((route) => route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
}

/**
 * Build the Overpass QL query that searches transit route relations in a bbox.
 *
 * @param bbox Geographic area `[west, south, east, north]` in degrees.
 * @param routes OSM `route` tag values to include.
 */
export function buildRouteSearchQuery(
  bbox: OsmBBox,
  routes: readonly string[] = ROUTE_SEARCH_TYPES,
): string {
  validateBbox(bbox);
  return `[out:json][timeout:60];\nrelation["type"="route"]["route"~"^(${routePattern(routes)})$"]${overpassBox(bbox)};\nout tags;`;
}

function optionalTag(tags: OsmTags, key: string): string | undefined {
  const value = tags[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function pickTag(tags: OsmTags, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = optionalTag(tags, key);
    if (value) {
      return value;
    }
  }
  return undefined;
}

function tagsToMatch(tags: OsmTags): Partial<OsmRouteMatch> {
  const entries: [string, string | undefined][] = [
    ['route', pickTag(tags, 'route')],
    ['name', pickTag(tags, 'name', 'name:en')],
    ['ref', pickTag(tags, 'ref')],
    ['operator', pickTag(tags, 'operator')],
    ['colour', pickTag(tags, 'colour', 'color')],
  ];
  const fields: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (value) {
      fields[key] = value;
    }
  }
  return fields as Partial<OsmRouteMatch>;
}

function matchFromElement(element: OverpassElement): OsmRouteMatch | undefined {
  if (element.type !== 'relation' || !element.tags) {
    return undefined;
  }
  const fields = tagsToMatch(element.tags);
  return fields.route ? { id: element.id, route: fields.route, ...fields } : undefined;
}

/**
 * Extract route relation metadata from an Overpass search response.
 *
 * @param response Parsed Overpass JSON response.
 */
export function parseOsmRouteMatches(response: unknown): OsmRouteMatch[] {
  const matches: OsmRouteMatch[] = [];
  for (const element of parseOverpassResponse(response)) {
    const match = matchFromElement(element);
    if (match) {
      matches.push(match);
    }
  }
  return matches;
}

function matchQuery(match: OsmRouteMatch, query: string | undefined): boolean {
  if (!query) {
    return true;
  }
  return [match.name, match.ref, match.operator].some((value) =>
    value?.toLowerCase().includes(query),
  );
}

/**
 * Search live Overpass for transit route relations by name, ref, or operator.
 *
 * Use the returned relation id with `loadOsmRoute()` to fetch the path and stations.
 *
 * @param options Search bbox, query text, route types, limit, and Overpass request options.
 */
export async function searchOsmRoutes(options: OsmRouteSearchOptions): Promise<OsmRouteMatch[]> {
  const query = buildRouteSearchQuery(options.bbox, options.routes);
  const response = await overpassRequest(query, options);
  const needle = options.query?.trim().toLowerCase() || undefined;
  return parseOsmRouteMatches(response)
    .filter((match) => matchQuery(match, needle))
    .sort((a, b) => (a.name ?? a.ref ?? '').localeCompare(b.name ?? b.ref ?? ''))
    .slice(0, Math.max(1, options.limit ?? 10));
}

/**
 * Fetch a route relation from Overpass as an ordered path plus stations.
 *
 * @param relationId OSM relation id of the route.
 * @param options Endpoint, timeout, and retry options.
 */
export async function fetchOsmRoute(
  relationId: number,
  options: OverpassRequestOptions = {},
): Promise<OsmRoute> {
  const query = buildRouteQuery(relationId);
  const response = await overpassRequest(query, options);
  return parseOsmRoute(response, relationId);
}

/**
 * Look up a station's location on a parsed OSM route by name or code.
 *
 * @param route Parsed OSM route.
 * @param name Station name or code.
 */
export function routeStation(route: OsmRoute, name: string): LonLat {
  const match = route.stations.find((entry) => entry.name === name || entry.code === name);
  if (!match) {
    throw new Error(`Station "${name}" not found on route "${route.name}"`);
  }
  return match.location;
}
