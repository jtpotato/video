/**
 * @layout OSM route helpers: station lookup, segments, joins, and route-aware stop snapping
 */

import {
  type Attribution,
  type LonLat,
  lonLatToWorld,
  routeStops as snapRouteStops,
} from '@video/renderer';

import { attachAttribution, attributionOf, type WithAttribution } from '../attribution.ts';
import type { OsmRoute, OsmRouteSegment, OsmRouteStation } from './fetch.ts';

function stationIndex(route: OsmRoute, query: string): number {
  return route.stations.findIndex((station) => station.code === query || station.name === query);
}

/**
 * Find a station on a route by exact code or name; throws with the available stations.
 *
 * @param route Parsed OSM route.
 * @param query Station code or name.
 */
export function findRouteStation(route: OsmRoute, query: string): OsmRouteStation {
  const index = stationIndex(route, query);
  if (index < 0) {
    const available = route.stations
      .map((station) => (station.code ? `${station.code} ${station.name}` : station.name))
      .join(', ');
    const suffix = available ? ` (available: ${available})` : '';
    throw new Error(`Station "${query}" not found on route "${route.name}"${suffix}`);
  }
  return route.stations[index]!;
}

/**
 * Look up a station's location on a parsed OSM route by code or name.
 *
 * @param route Parsed OSM route.
 * @param query Station code or name.
 */
export function routeStation(route: OsmRoute, query: string): LonLat {
  return findRouteStation(route, query).location;
}

function nearestPathIndex(path: readonly LonLat[], location: LonLat): number {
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

function routeCredits(route: OsmRoute): readonly Attribution[] {
  return attributionOf(route.path) ?? attributionOf(route) ?? [];
}

/**
 * Slice a route between two stations (codes or names), inclusive, always running from `from` to `to`.
 * Reverse direction slices the path backwards and reverses it so the result starts at `from`.
 * The returned `path` carries the route's attribution non-enumerably.
 *
 * @param route Parsed OSM route.
 * @param from Start station code or name.
 * @param to End station code or name.
 */
export function routeSegment(route: OsmRoute, from: string, to: string): OsmRouteSegment {
  const startIndex = stationIndex(route, from);
  if (startIndex < 0) {
    findRouteStation(route, from);
  }
  const endIndex = stationIndex(route, to);
  if (endIndex < 0) {
    findRouteStation(route, to);
  }
  const startVertex = nearestPathIndex(route.path, route.stations[startIndex]!.location);
  const endVertex = nearestPathIndex(route.path, route.stations[endIndex]!.location);
  const forward = startVertex <= endVertex;
  const lowVertex = forward ? startVertex : endVertex;
  const highVertex = forward ? endVertex : startVertex;
  const path = route.path.slice(lowVertex, highVertex + 1);
  const lowStation = Math.min(startIndex, endIndex);
  const highStation = Math.max(startIndex, endIndex);
  const stations = route.stations.slice(lowStation, highStation + 1);
  const segmentPath = forward ? path : [...path].reverse();
  attachAttribution(segmentPath, routeCredits(route));
  return {
    path: segmentPath,
    stations: forward ? stations : [...stations].reverse(),
  };
}

/** Options for `joinRoutes()`. */
export interface JoinRoutesOptions {
  /** Maximum gap between consecutive endpoints in degrees (default `1e-4` ≈ 11 m). */
  toleranceDeg?: number;
}

/** A route segment object (anything with a `path`) or a bare lon/lat path to join. */
export type JoinRouteSegment = Pick<OsmRouteSegment, 'path'> | readonly LonLat[];

function segmentPath(segment: JoinRouteSegment): readonly LonLat[] {
  if (Array.isArray(segment)) {
    return segment as readonly LonLat[];
  }
  return (segment as Pick<OsmRouteSegment, 'path'>).path;
}

function pushUniqueCredit(credits: Attribution[], entry: Attribution): void {
  const duplicate = credits.some(
    (seen) => seen.text === entry.text && seen.url === entry.url && seen.licence === entry.licence,
  );
  if (!duplicate) {
    credits.push(entry);
  }
}

function collectRouteCredits(segments: readonly JoinRouteSegment[]): Attribution[] {
  const credits: Attribution[] = [];
  for (const segment of segments) {
    const nested = Array.isArray(segment) ? undefined : (segment as { path?: unknown }).path;
    for (const source of [segment, nested]) {
      const entries = attributionOf(source);
      if (entries) {
        for (const entry of entries) {
          pushUniqueCredit(credits, entry);
        }
      }
    }
  }
  return credits;
}

function gapDegrees(a: LonLat, b: LonLat): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function joinTolerance(options: JoinRoutesOptions): number {
  const tolerance = options.toleranceDeg ?? 1e-4;
  if (!Number.isFinite(tolerance) || tolerance < 0) {
    throw new Error(
      `joinRoutes() toleranceDeg must be a non-negative finite number, got ${String(options.toleranceDeg)}`,
    );
  }
  return tolerance;
}

function checkJoinGap({
  previousIndex,
  index,
  end,
  start,
  tolerance,
}: {
  previousIndex: number;
  index: number;
  end: LonLat;
  start: LonLat;
  tolerance: number;
}): void {
  const gap = gapDegrees(end, start);
  if (gap > tolerance) {
    throw new Error(
      `joinRoutes() gap between segment ${previousIndex} ending at [${end[0]}, ${end[1]}] and segment ${index} starting at [${start[0]}, ${start[1]}] is ${gap}° (tolerance ${tolerance}°)`,
    );
  }
}

/**
 * Concatenate route paths end-to-end, dropping the shared junction vertex; throws on gaps
 * naming both endpoints. The returned array carries the deduped source attribution
 * non-enumerably (and is assignable to `LonLat[]`).
 *
 * @param segments Route segments (with `path`) or bare lon/lat paths, in travel order.
 * @param options Join tolerance (default `toleranceDeg: 1e-4`; `0` requires exact matches).
 */
export function joinRoutes(
  segments: readonly JoinRouteSegment[],
  options: JoinRoutesOptions = {},
): WithAttribution<LonLat[]> {
  const tolerance = joinTolerance(options);
  const joined: LonLat[] = [];
  let previousIndex = -1;
  for (let index = 0; index < segments.length; index++) {
    const path = segmentPath(segments[index]!);
    if (path.length === 0) {
      continue;
    }
    if (joined.length === 0) {
      joined.push(...path);
      previousIndex = index;
      continue;
    }
    const end = joined[joined.length - 1]!;
    const start = path[0]!;
    checkJoinGap({ previousIndex, index, end, start, tolerance });
    joined.push(...path.slice(1));
    previousIndex = index;
  }
  return attachAttribution(joined, collectRouteCredits(segments));
}

/** A named stop for the route-aware `routeStops()` in `@video/data`. */
export interface RouteStopSpec {
  /** Station code or name on the route (exact match). */
  station?: string;
  /** Endpoint to use when `station` is missing from the route: `'first'` or `'last'`. */
  fallback?: 'first' | 'last';
  /** Explicit stop location; overrides station lookup. */
  at?: LonLat;
  /** Path to snap against (default: the route's `path`). */
  path?: readonly LonLat[];
  /** Extra caller fields (e.g. `label`, `korean`, `latin`) are preserved in the result. */
  [key: string]: unknown;
}

/** Result of snapping a route stop onto the route path. */
export interface RouteStopSnap {
  /** Resolved stop location (station location or explicit `at`). */
  at: LonLat;
  /** Nearest point on the snapped path. */
  location: LonLat;
  /** Distance along the path as a fraction of total length, 0..1. */
  fraction: number;
}

function isLonLat(value: unknown): value is LonLat {
  return Array.isArray(value) && Number.isFinite(value[0]) && Number.isFinite(value[1]);
}

function endpointStation(route: OsmRoute, fallback: 'first' | 'last'): OsmRouteStation | undefined {
  return fallback === 'first' ? route.stations[0] : route.stations.at(-1);
}

function explicitStopAt(key: string, spec: RouteStopSpec): LonLat | undefined {
  if (spec.at === undefined) {
    return undefined;
  }
  if (!isLonLat(spec.at)) {
    throw new Error(`routeStops() stop "${key}" at must be a finite [lon, lat] pair`);
  }
  return [spec.at[0], spec.at[1]];
}

function fallbackStop(route: OsmRoute, fallback: 'first' | 'last' | undefined): LonLat | undefined {
  if (!fallback) {
    return undefined;
  }
  return endpointStation(route, fallback)?.location;
}

function routeStopLocation(route: OsmRoute, spec: RouteStopSpec): LonLat | undefined {
  if (spec.station !== undefined) {
    const station = route.stations.find(
      (entry) => entry.name === spec.station || entry.code === spec.station,
    );
    if (station) {
      return station.location;
    }
    return fallbackStop(route, spec.fallback) ?? findRouteStation(route, spec.station).location;
  }
  return fallbackStop(route, spec.fallback);
}

function resolveStopLocation(
  route: OsmRoute | undefined,
  key: string,
  spec: RouteStopSpec,
): LonLat {
  const at = explicitStopAt(key, spec);
  if (at) {
    return at;
  }
  const located = route ? routeStopLocation(route, spec) : undefined;
  if (located) {
    return located;
  }
  throw new Error(
    `routeStops() stop "${key}" needs a station name on the route or an explicit at location`,
  );
}

function isLonLatPath(route: OsmRoute | readonly LonLat[]): route is readonly LonLat[] {
  return Array.isArray(route);
}

/**
 * Route-aware stop snapping: each stop may name a station on the route (with optional
 * `'first'`/`'last'` fallback) or give an explicit `at`. Extra fields (`label`, `korean`,
 * `latin`, `fallback`, ...) are preserved in the result alongside `at`/`location`/`fraction`.
 * Also accepts a plain lon/lat path (same behavior as renderer `routeStops()`).
 *
 * @param route Parsed OSM route (or a bare lon/lat path).
 * @param stops Named stop specs keyed by caller name.
 */
export function routeStops<const S extends Record<string, RouteStopSpec>>(
  route: OsmRoute | readonly LonLat[],
  stops: S,
): { [K in keyof S]: Omit<S[K], 'at' | 'path'> & RouteStopSnap } {
  const pathInput = isLonLatPath(route);
  const routeObj = pathInput ? undefined : route;
  const defaultPath: readonly LonLat[] = pathInput ? route : route.path;
  const result = {} as { [K in keyof S]: Omit<S[K], 'at' | 'path'> & RouteStopSnap };
  for (const key of Object.keys(stops) as (keyof S & string)[]) {
    const spec = stops[key]!;
    const at = resolveStopLocation(routeObj, key, spec);
    const path = spec.path ?? defaultPath;
    const snapped = snapRouteStops(path, { [key]: { at } })[key]!;
    const { at: _at, path: _path, ...rest } = spec;
    result[key] = {
      ...rest,
      at,
      location: snapped.location,
      fraction: snapped.fraction,
    } as (typeof result)[typeof key];
  }
  return result;
}
