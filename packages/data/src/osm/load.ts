/** @layout Auto-fetching cached OSM basemap and route loaders (legacy wrappers over datasets) */

import type {
  GeoBounds,
  GeoJSONFeatureCollection,
  OsmLayer,
  SimplifyBasemapOptions,
} from '@video/renderer';

import type { WithAttribution } from '../attribution.ts';
import { type CacheOptions, resolveCacheLocation } from '../cache.ts';
import { osmBasemapDataset, osmRouteDataset } from '../dataset.ts';
import type { OsmRoute, OverpassRequestOptions } from './fetch.ts';

export interface OsmDataCacheOptions extends CacheOptions, OverpassRequestOptions {}

export interface LoadOsmBasemapOptions extends OsmDataCacheOptions {
  layers?: readonly OsmLayer[];
  simplify?: boolean | SimplifyBasemapOptions;
  persistSimplify?: boolean;
  precision?: number;
  keepTags?: readonly string[];
}

export async function loadOsmBasemap(
  bbox: GeoBounds,
  options: LoadOsmBasemapOptions,
): Promise<WithAttribution<GeoJSONFeatureCollection>> {
  const resolved = resolveCacheLocation(options, 'basemap.json', 'loadOsmBasemap');
  const dataset = osmBasemapDataset(
    { ...options, bbox, cache: resolved.cache },
    { owner: 'loadOsmBasemap()', envelopeMeta: false },
  );
  return dataset();
}

export async function loadOsmRoute(
  relationId: number,
  options: OsmDataCacheOptions,
): Promise<WithAttribution<OsmRoute>> {
  const resolved = resolveCacheLocation(options, `route-${relationId}.json`, 'loadOsmRoute');
  const dataset = osmRouteDataset(
    { ...options, relation: relationId, cache: resolved.cache },
    { owner: 'loadOsmRoute()', envelopeMeta: false },
  );
  return dataset();
}

export interface OsmBasemapRequest {
  bbox: GeoBounds;
  layers?: readonly OsmLayer[];
  simplify?: boolean | SimplifyBasemapOptions;
  persistSimplify?: boolean;
  precision?: number;
  keepTags?: readonly string[];
  file?: string;
}

export interface LoadOsmBasemapsOptions extends OverpassRequestOptions {
  dir: string | URL;
  refresh?: boolean;
}

export async function loadOsmBasemaps<const R extends Record<string, OsmBasemapRequest>>(
  requests: R,
  options: LoadOsmBasemapsOptions,
): Promise<{ [K in keyof R]: WithAttribution<GeoJSONFeatureCollection> }> {
  const result = {} as { [K in keyof R]: WithAttribution<GeoJSONFeatureCollection> };
  for (const name of Object.keys(requests) as (keyof R & string)[]) {
    const request = requests[name]!;
    const { cache } = resolveCacheLocation(
      { dir: options.dir },
      request.file ?? `${name}.json`,
      'loadOsmBasemaps',
    );
    result[name] = await loadOsmBasemap(request.bbox, {
      ...options,
      refresh: options.refresh,
      cache,
      layers: request.layers,
      simplify: request.simplify,
      persistSimplify: request.persistSimplify,
      precision: request.precision,
      keepTags: request.keepTags,
    });
  }
  return result;
}

export interface LoadOsmRoutesOptions extends OverpassRequestOptions {
  dir: string | URL;
  refresh?: boolean;
}

export async function loadOsmRoutes<const R extends Record<string, number>>(
  relations: R,
  options: LoadOsmRoutesOptions,
): Promise<{ [K in keyof R]: WithAttribution<OsmRoute> }> {
  const result = {} as { [K in keyof R]: WithAttribution<OsmRoute> };
  for (const name of Object.keys(relations) as (keyof R & string)[]) {
    const relationId = relations[name]!;
    const { cache } = resolveCacheLocation(
      { dir: options.dir },
      `route-${relationId}.json`,
      'loadOsmRoutes',
    );
    result[name] = await loadOsmRoute(relationId, {
      ...options,
      refresh: options.refresh,
      cache,
    });
  }
  return result;
}
