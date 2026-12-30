/** @layout Lazy cached OSM basemap loader for the south-korea scenes */

import {
  type BBox,
  dataFile,
  type GeoJSONFeatureCollection,
  loadOsmBasemap,
  type OsmLayer,
  type WithAttribution,
} from '@video/data';

/** Cached local OSM basemap data with its OpenStreetMap attribution. */
export type BasemapData = WithAttribution<GeoJSONFeatureCollection>;

const BBOX: BBox = [127.05, 37.64, 127.14, 37.71];
const LAYERS: readonly OsmLayer[] = [
  'ocean',
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
];

/** Load the shared local OSM basemap from the project cache (fetching when missing). */
export const loadBasemap = (): Promise<BasemapData> =>
  loadOsmBasemap(BBOX, { cache: dataFile('basemap.json', import.meta.url), layers: LAYERS });
