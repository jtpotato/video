/**
 * @layout World-atlas TopoJSON loader for renderer-compatible country basemaps
 *
 * Decodes the bundled `world-atlas` Natural Earth TopoJSON with `topojson-client`
 * into GeoJSON ready for `f.geo()`. No network access is needed.
 */

import type { GeoJSONFeatureCollection, GeoJSONGeometry } from '@video/renderer';

import type { WithAttribution } from './attribution.ts';
import { worldMapDataset } from './dataset.ts';

/** Natural Earth world-atlas resolution. */
export type WorldResolution = '110m' | '50m';

/** Options for `loadWorldMap()`. */
export interface WorldMapOptions {
  /** Natural Earth resolution (default `'110m'`). */
  resolution?: WorldResolution;
}

/** Countries, shared borders, and land polygons for a world basemap. */
export interface WorldMap {
  /** Country polygons as a GeoJSON FeatureCollection (feature ids are ISO numeric codes). */
  countries: GeoJSONFeatureCollection;
  /** Shared country borders without duplicate strokes. */
  borders: GeoJSONGeometry;
  /** Land polygons as a GeoJSON FeatureCollection. */
  land: GeoJSONFeatureCollection;
}

/**
 * Load a world basemap from the bundled `world-atlas` TopoJSON.
 *
 * The returned map includes a Natural Earth `attribution` array for `f.attribution()`;
 * `countries`, `borders`, and `land` carry the same credits non-enumerably so drawn
 * layers can auto-credit them. Provenance (`source: 'bundled:world-atlas'`) is
 * readable with `provenanceOf()`. New code can use
 * `datasets(import.meta.url).worldMap(...)` for the same descriptor.
 *
 * @param options Resolution options (default `'110m'`).
 */
export async function loadWorldMap(
  options: WorldMapOptions = {},
): Promise<WithAttribution<WorldMap>> {
  return worldMapDataset(options)();
}
