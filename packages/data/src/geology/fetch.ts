/**
 * @layout KIGAM 1:50,000 geology WFS fetch, attribute mapping, and simplification
 *
 * Reads the Geo Big Data Open Platform GeoServer WFS (lithology polygons and fault
 * lines), compacts the Korean attributes to stable English keys, and simplifies
 * geometry with Douglas–Peucker so the data plays back smoothly.
 */

import type {
  BBox,
  GeoBounds,
  GeoJSONFeatureCollection,
  GeoJSONGeometry,
  LonLat,
} from '@video/renderer';

import { type BBoxTuple, validatedBBox } from '../bounds.ts';
import { fetchWithRetry, HttpError, withHostLimit } from '../http.ts';

/**
 * Alias of `BBox` kept for existing imports.
 *
 * @deprecated Use `BBox`.
 */
export type GeologyBBox = BBox;

/** Properties of a KIGAM 1:50,000 lithology polygon. */
export interface GeologyUnitProperties {
  /** Unit code (`기호`), e.g. `Jbgr` biotite granite or `Jsgr` Seoul granite. */
  code: string;
  /** Geological era (`시대`). */
  era?: string;
  /** Lithology / formation (`지층`). */
  lithology?: string;
  /** Representative rock type (`대표암상`). */
  rock?: string;
  /** Map sheet name (`mapname`). */
  sheet?: string;
  /** Map sheet index (`mapidx`). */
  sheetId?: string;
  /** Symbol number (`symnum`). */
  symnum?: string;
}

/** Properties of a KIGAM 1:50,000 fault line. */
export interface GeologyFaultProperties {
  /** Fault type (`유형`), e.g. `추정단층` (inferred fault). */
  kind?: string;
  /** Dip angle in degrees (`경사각`). */
  dip?: number;
  /** Description (`설명`) with HTML stripped. */
  note?: string;
  /** Map sheet name (`도폭`). */
  sheet?: string;
}

/** Lithology polygons and fault lines over a bounding box. */
export interface GeologyData {
  /** 1:50,000 lithology unit polygons. */
  lithology: GeoJSONFeatureCollection;
  /** 1:50,000 fault lines. */
  faults: GeoJSONFeatureCollection;
}

/** Options for `fetchKigamGeology()`. */
export interface KigamFetchOptions {
  /** Douglas–Peucker tolerance in metres (default 33); `0` disables simplification. */
  simplifyMetres?: number;
  /** Override the WFS endpoint (default the public KIGAM GeoServer). */
  endpoint?: string;
  /** Override fetch implementation (useful for tests). */
  fetchImpl?: typeof fetch;
}

/** Default Douglas–Peucker tolerance in metres for KIGAM geology geometry. */
export const DEFAULT_GEOLOGY_SIMPLIFY_METRES = 33;
/** Version of the compacted geology output; bump to invalidate metadata-aware caches. */
export const GEOLOGY_SPEC_VERSION = 1;

/** Public KIGAM GeoServer WFS endpoint. */
export const KIGAM_WFS_ENDPOINT = 'https://data.kigam.re.kr/mgeo/geoserver/ows';
/** KIGAM 1:50,000 lithology polygon layer. */
export const KIGAM_LITHO_LAYER = 'geoOpen:l_50k_geology_litho_latest';
/** KIGAM 1:50,000 fault line layer. */
export const KIGAM_FAULT_LAYER = 'geoOpen:l_50k_geology_fault_latest';

const METRES_PER_DEGREE = 111_320;
const WFS_TIMEOUT_MS = 30_000;
const WFS_RETRIES = 2;
const KIGAM_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
  Referer: 'https://data.kigam.re.kr/',
};

function buildWfsUrl(endpoint: string, layer: string, bbox: BBoxTuple): string {
  const bounds = `${bbox[0]},${bbox[1]},${bbox[2]},${bbox[3]},EPSG:4326`;
  return (
    `${endpoint}?service=WFS&version=2.0.0&request=GetFeature&typeNames=${layer}` +
    `&outputFormat=application/json&srsName=EPSG:4326&bbox=${bounds}`
  );
}

async function fetchLayer(
  endpoint: string,
  layer: string,
  bbox: BBoxTuple,
  fetchImpl: typeof fetch,
): Promise<GeoJSONFeatureCollection> {
  const url = buildWfsUrl(endpoint, layer, bbox);
  let response: Response;
  try {
    response = await withHostLimit(url, () =>
      fetchWithRetry(url, {
        headers: KIGAM_HEADERS,
        timeoutMs: WFS_TIMEOUT_MS,
        retries: WFS_RETRIES,
        fetchImpl,
      }),
    );
  } catch (error) {
    if (error instanceof HttpError && error.kind === 'status') {
      throw new Error(`KIGAM WFS "${layer}" failed with HTTP ${error.status}`, { cause: error });
    }
    throw error;
  }
  const collection = (await response.json()) as GeoJSONFeatureCollection;
  if (collection?.type !== 'FeatureCollection' || !Array.isArray(collection.features)) {
    throw new Error(`KIGAM WFS "${layer}" did not return a GeoJSON FeatureCollection`);
  }
  return collection;
}

function textProp(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const text = value.replace(/<[^>]*>/g, '').trim();
  return text.length > 0 ? text : undefined;
}

function samePoint(a: LonLat, b: LonLat): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

function distanceSqToSegment(p: LonLat, a: LonLat, b: LonLat, cosLat: number): number {
  const px = p[0] * cosLat;
  const py = p[1];
  const ax = a[0] * cosLat;
  const ay = a[1];
  const bx = b[0] * cosLat;
  const by = b[1];
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq)) : 0;
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

interface ChainOptions {
  start: number;
  end: number;
  toleranceSq: number;
  cosLat: number;
}

function simplifyChain(points: LonLat[], keep: Uint8Array, options: ChainOptions): void {
  const { toleranceSq, cosLat } = options;
  const stack: [number, number][] = [[options.start, options.end]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let farthest = -1;
    let maxDistance = -1;
    for (let i = first + 1; i < last; i++) {
      const distance = distanceSqToSegment(points[i]!, points[first]!, points[last]!, cosLat);
      if (distance > maxDistance) {
        maxDistance = distance;
        farthest = i;
      }
    }
    if (maxDistance > toleranceSq && farthest > -1) {
      keep[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }
}

function farthestIndex(points: LonLat[], cosLat: number): number {
  let far = 1;
  let farDist = -1;
  for (let i = 1; i < points.length - 1; i++) {
    const dx = (points[i]![0] - points[0]![0]) * cosLat;
    const dy = points[i]![1] - points[0]![1];
    const d = dx * dx + dy * dy;
    if (d > farDist) {
      farDist = d;
      far = i;
    }
  }
  return far;
}

function markKept(
  points: LonLat[],
  toleranceSq: number,
  cosLat: number,
): { keep: Uint8Array; closed: boolean } {
  const count = points.length;
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const closed = count > 3 && samePoint(points[0]!, points[count - 1]!);
  if (closed) {
    const far = farthestIndex(points, cosLat);
    keep[far] = 1;
    simplifyChain(points, keep, { start: 0, end: far, toleranceSq, cosLat });
    simplifyChain(points, keep, { start: far, end: count - 1, toleranceSq, cosLat });
  } else {
    simplifyChain(points, keep, { start: 0, end: count - 1, toleranceSq, cosLat });
  }
  return { keep, closed };
}

function simplifyLine(points: LonLat[], tolerance: number, cosLat: number): LonLat[] {
  const count = points.length;
  if (tolerance <= 0 || count <= 2) {
    return points;
  }
  const { keep, closed } = markKept(points, tolerance * tolerance, cosLat);
  const out = points.filter((_, index) => keep[index] === 1);
  return closed && out.length < 4 ? points : out;
}

function simplifyGeometry(
  geometry: GeoJSONGeometry | null,
  tolerance: number,
  cosLat: number,
): GeoJSONGeometry | null {
  if (!geometry || tolerance <= 0) {
    return geometry;
  }
  switch (geometry.type) {
    case 'LineString':
      return {
        type: 'LineString',
        coordinates: simplifyLine(geometry.coordinates as LonLat[], tolerance, cosLat),
      };
    case 'MultiLineString':
      return {
        type: 'MultiLineString',
        coordinates: geometry.coordinates.map((line) =>
          simplifyLine(line as LonLat[], tolerance, cosLat),
        ),
      };
    case 'Polygon':
      return {
        type: 'Polygon',
        coordinates: geometry.coordinates.map((ring) =>
          simplifyLine(ring as LonLat[], tolerance, cosLat),
        ),
      };
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geometry.coordinates.map((polygon) =>
          polygon.map((ring) => simplifyLine(ring as LonLat[], tolerance, cosLat)),
        ),
      };
    default:
      return geometry;
  }
}

function lithologyProperties(raw: Record<string, unknown>): GeologyUnitProperties {
  return {
    code: textProp(raw['기호']) ?? '',
    era: textProp(raw['시대']),
    lithology: textProp(raw['지층']),
    rock: textProp(raw['대표암상']),
    sheet: textProp(raw['mapname']),
    sheetId: textProp(raw['mapidx']),
    symnum: textProp(raw['symnum']),
  };
}

function faultProperties(raw: Record<string, unknown>): GeologyFaultProperties {
  const dip = raw['경사각'];
  return {
    kind: textProp(raw['유형']),
    dip: typeof dip === 'number' ? dip : undefined,
    note: textProp(raw['설명']),
    sheet: textProp(raw['도폭']),
  };
}

function compactFeatures<P extends object>(
  collection: GeoJSONFeatureCollection,
  mapProperties: (raw: Record<string, unknown>) => P,
  tolerance: number,
  cosLat: number,
): GeoJSONFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: collection.features.map((feature) => {
      const raw = (feature.properties ?? {}) as Record<string, unknown>;
      return {
        type: 'Feature',
        geometry: simplifyGeometry(feature.geometry, tolerance, cosLat),
        properties: mapProperties(raw) as Record<string, unknown>,
      };
    }),
  };
}

/**
 * Fetch the KIGAM 1:50,000 lithology polygons and fault lines for a bounding box.
 *
 * @param bbox Geographic bounds (tuple or object in degrees).
 * @param options Simplification and request options.
 */
export async function fetchKigamGeology(
  bbox: GeoBounds,
  options: KigamFetchOptions = {},
): Promise<GeologyData> {
  const box = validatedBBox(bbox, 'fetchKigamGeology()');
  const endpoint = options.endpoint ?? KIGAM_WFS_ENDPOINT;
  const fetchImpl = options.fetchImpl ?? fetch;
  const simplifyMetres = options.simplifyMetres ?? DEFAULT_GEOLOGY_SIMPLIFY_METRES;
  const tolerance = simplifyMetres / METRES_PER_DEGREE;
  const cosLat = Math.cos((((box[1] + box[3]) / 2) * Math.PI) / 180);
  const [lithology, faults] = await Promise.all([
    fetchLayer(endpoint, KIGAM_LITHO_LAYER, box, fetchImpl),
    fetchLayer(endpoint, KIGAM_FAULT_LAYER, box, fetchImpl),
  ]);
  return {
    lithology: compactFeatures(lithology, lithologyProperties, tolerance, cosLat),
    faults: compactFeatures(faults, faultProperties, tolerance, cosLat),
  };
}
