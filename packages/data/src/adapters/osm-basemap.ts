/** @layout Adapter: OSM basemap (Overpass elements to layer-tagged GeoJSON FeatureCollection) */

import {
  type GeoJSONFeature,
  type GeoJSONFeatureCollection,
  type GeoJSONGeometry,
  OSM_LAYERS,
  type OsmLayer,
  simplifyBasemap,
  type SimplifyBasemapOptions,
} from '@video/renderer';

import { OSM_ATTRIBUTION } from '../attribution.ts';
import type { BBoxTuple } from '../bounds.ts';
import type { CacheParams } from '../cache.ts';
import {
  buildOsmQuery,
  classifyOsmTags,
  DEFAULT_OVERPASS_ENDPOINT,
  fetchOsm,
  overpassToGeoJSON,
} from '../osm/fetch.ts';
import type { Adapter, AdapterContext } from './types.ts';
import { isBbox, isFeatureCollectionData, isRecord } from './validate.ts';

const DEFAULT_PRECISION = 5;
const OVERPASS_USER_AGENT = 'video-renderer-data/0.1 (+https://github.com/jtpotato/video)';

interface BasemapRequest {
  bbox: BBoxTuple;
  layers: readonly OsmLayer[];
  precision: number;
  simplify?: Required<SimplifyBasemapOptions>;
  keepTags?: readonly string[];
}

function requestFromParams(params: CacheParams): BasemapRequest {
  if (!isBbox(params.bbox)) {
    throw new Error('OSM basemap adapter requires a bbox param');
  }
  const layers = Array.isArray(params.layers) ? (params.layers as OsmLayer[]) : OSM_LAYERS;
  const precision = typeof params.precision === 'number' ? params.precision : DEFAULT_PRECISION;
  const request: BasemapRequest = { bbox: params.bbox, layers, precision };
  if (isRecord(params.simplify)) {
    const simplify = params.simplify as unknown as Required<SimplifyBasemapOptions>;
    request.simplify = simplify;
  }
  if (Array.isArray(params.keepTags)) {
    request.keepTags = params.keepTags as string[];
  }
  return request;
}

function roundCoord(value: number, precision: number): number {
  if (precision === 0) {
    return value;
  }
  const factor = 10 ** precision;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function quantizeCoordinates(value: unknown, precision: number): unknown {
  if (!Array.isArray(value)) {
    return value;
  }
  if (typeof value[0] === 'number') {
    return value.map((part) => (typeof part === 'number' ? roundCoord(part, precision) : part));
  }
  return value.map((child) => quantizeCoordinates(child, precision));
}

function quantizeGeometry(geometry: GeoJSONGeometry, precision: number): GeoJSONGeometry {
  if (geometry.type === 'GeometryCollection') {
    return {
      ...geometry,
      geometries: geometry.geometries.map((child) => quantizeGeometry(child, precision)),
    };
  }
  return {
    ...geometry,
    coordinates: quantizeCoordinates(geometry.coordinates, precision),
  } as GeoJSONGeometry;
}

function quantizeBasemap(
  data: GeoJSONFeatureCollection,
  precision: number,
): GeoJSONFeatureCollection {
  if (precision === 0) {
    return data;
  }
  return {
    ...data,
    features: data.features.map((featureItem) =>
      featureItem.geometry
        ? { ...featureItem, geometry: quantizeGeometry(featureItem.geometry, precision) }
        : featureItem,
    ),
  };
}

function pickTags(
  tags: Record<string, unknown>,
  keepTags: readonly string[] | undefined,
): Record<string, string> | undefined {
  if (!keepTags || keepTags.length === 0) {
    return undefined;
  }
  const picked: Record<string, string> = {};
  let count = 0;
  for (const key of keepTags) {
    const value = tags[key];
    if (typeof value === 'string') {
      picked[key] = value;
      count++;
    }
  }
  return count > 0 ? picked : undefined;
}

function isCoastlineElement(element: unknown): boolean {
  return (
    isRecord(element) &&
    element.type === 'way' &&
    isRecord(element.tags) &&
    element.tags.natural === 'coastline'
  );
}

function elementFeatureWithTags(
  element: unknown,
  request: BasemapRequest,
): GeoJSONFeature | undefined {
  if (!isRecord(element) || !isRecord(element.tags)) {
    return undefined;
  }
  const layer = classifyOsmTags(element.tags as Record<string, string>);
  if (!layer || !request.layers.includes(layer)) {
    return undefined;
  }
  const converted = overpassToGeoJSON({ elements: [element] }, { layers: request.layers });
  const featureItem = converted.features[0];
  if (!featureItem) {
    return undefined;
  }
  const tags = pickTags(element.tags, request.keepTags);
  if (tags) {
    featureItem.properties = { ...featureItem.properties, tags };
  }
  return featureItem;
}

function overpassWithTags(raw: unknown, request: BasemapRequest): GeoJSONFeatureCollection {
  const elements = isRecord(raw) && Array.isArray(raw.elements) ? raw.elements : [];
  const features: GeoJSONFeature[] = [];
  const coastline = elements.filter((element) => isCoastlineElement(element));
  if (coastline.length > 0 && request.layers.includes('ocean')) {
    const ocean = overpassToGeoJSON(
      { elements: coastline },
      { layers: request.layers, bbox: request.bbox },
    );
    features.push(...ocean.features);
  }
  for (const element of elements) {
    const converted = elementFeatureWithTags(element, request);
    if (converted) {
      features.push(converted);
    }
  }
  return { type: 'FeatureCollection', features };
}

async function fetchOverpassRaw(query: string, ctx: AdapterContext): Promise<unknown> {
  const endpoint = ctx.endpoint ?? DEFAULT_OVERPASS_ENDPOINT;
  const timeoutMs = ctx.timeoutMs ?? 90_000;
  const fetchImpl = ctx.fetchImpl ?? fetch;
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': OVERPASS_USER_AGENT,
    },
    body: new URLSearchParams({ data: query }).toString(),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Overpass request failed (HTTP ${response.status})`);
  }
  return response.json();
}

function requestOptions(ctx: AdapterContext) {
  return {
    endpoint: ctx.endpoint,
    timeoutMs: ctx.timeoutMs,
    retries: ctx.retries,
    fetchImpl: ctx.fetchImpl,
    sleepImpl: ctx.sleepImpl,
  };
}

async function adaptBasemap(
  params: CacheParams,
  ctx: AdapterContext,
): Promise<GeoJSONFeatureCollection> {
  const request = requestFromParams(params);
  const options = requestOptions(ctx);
  let data: GeoJSONFeatureCollection;
  if (request.keepTags && request.keepTags.length > 0) {
    const raw = await fetchOverpassRaw(buildOsmQuery(request.bbox, request.layers), ctx);
    data = overpassWithTags(raw, request);
  } else {
    data = await fetchOsm(request.bbox, { ...options, layers: request.layers });
  }
  const simplified = request.simplify ? simplifyBasemap(data, request.simplify) : data;
  return quantizeBasemap(simplified, request.precision);
}

export const osmBasemapAdapter: Adapter = {
  kind: 'OSM basemap',
  slug: 'osm-basemap',
  attribution: [OSM_ATTRIBUTION],
  validate: (data) => isFeatureCollectionData(data),
  adapt: adaptBasemap,
};
