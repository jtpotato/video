/**
 * @layout World-atlas TopoJSON loader for renderer-compatible country basemaps
 *
 * Decodes the bundled `world-atlas` Natural Earth TopoJSON with `topojson-client`
 * into GeoJSON ready for `f.geo()`. No network access is needed.
 */

import type { GeoJSONFeatureCollection, GeoJSONGeometry } from '@video/renderer';
import { feature, mesh } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';

import {
  attachAttribution,
  NATURAL_EARTH_ATTRIBUTION,
  type WithAttribution,
  withAttribution,
} from './attribution.ts';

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

type WorldTopology = Topology<{
  countries: GeometryCollection<{ name: string }>;
  land: GeometryCollection;
}>;

async function loadTopology(resolution: WorldResolution): Promise<WorldTopology> {
  if (resolution === '50m') {
    const mod = await import('world-atlas/countries-50m.json');
    return mod.default as unknown as WorldTopology;
  }
  const mod = await import('world-atlas/countries-110m.json');
  return mod.default as unknown as WorldTopology;
}

/**
 * Load a world basemap from the bundled `world-atlas` TopoJSON.
 *
 * The returned map includes a Natural Earth `attribution` array for `f.attribution()`;
 * `countries`, `borders`, and `land` carry the same credits non-enumerably so drawn
 * layers can auto-credit them.
 *
 * @param options Resolution options (default `'110m'`).
 */
export async function loadWorldMap(
  options: WorldMapOptions = {},
): Promise<WithAttribution<WorldMap>> {
  const topology = await loadTopology(options.resolution ?? '110m');
  const credits = [{ ...NATURAL_EARTH_ATTRIBUTION }];
  const countries = attachAttribution(
    feature(topology, topology.objects.countries) as unknown as GeoJSONFeatureCollection,
    credits,
  );
  const borders = attachAttribution(
    mesh(topology, topology.objects.countries) as unknown as GeoJSONGeometry,
    credits,
  );
  const land = attachAttribution(
    feature(topology, topology.objects.land) as unknown as GeoJSONFeatureCollection,
    credits,
  );
  return withAttribution({ countries, borders, land }, credits);
}
