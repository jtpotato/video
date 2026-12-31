/** @layout World-atlas TopoJSON loader for renderer-compatible country basemaps */

import type { GeoJSONFeatureCollection, GeoJSONGeometry } from '@video/renderer';

import type { WithAttribution } from './attribution.ts';
import { worldMapDataset } from './dataset.ts';

export type WorldResolution = '110m' | '50m';

export interface WorldMapOptions {
  resolution?: WorldResolution;
}

export interface WorldMap {
  countries: GeoJSONFeatureCollection;
  borders: GeoJSONGeometry;
  land: GeoJSONFeatureCollection;
}

export async function loadWorldMap(
  options: WorldMapOptions = {},
): Promise<WithAttribution<WorldMap>> {
  return worldMapDataset(options)();
}
