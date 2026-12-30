/** @layout Lazy OSM basemap loaders: downtown core (Maxwell) and west Singapore (Pioneer/NTU) */

import {
  dataFile,
  type GeoJSONFeatureCollection,
  loadOsmBasemap,
  type OsmLayer,
  type WithAttribution,
} from '@video/data';

const LAYERS: readonly OsmLayer[] = [
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
];

/** Downtown core basemap data around Maxwell, City Hall, and Raffles Place. */
export type MaxwellBasemap = WithAttribution<GeoJSONFeatureCollection>;

/** West Singapore basemap data around Boon Lay, Pioneer station, and NTU. */
export type WestBasemap = WithAttribution<GeoJSONFeatureCollection>;

/** Load the simplified downtown core basemap around Maxwell. */
export const loadMaxwellBasemap = (): Promise<MaxwellBasemap> =>
  loadOsmBasemap([103.832, 1.268, 103.865, 1.301], {
    cache: dataFile('maxwell-basemap.json', import.meta.url),
    layers: LAYERS,
    simplify: true,
  });

/** Load the unsimplified west Singapore basemap for the path solver. */
export const loadWestBasemap = (): Promise<WestBasemap> =>
  loadOsmBasemap([103.665, 1.326, 103.712, 1.36], {
    cache: dataFile('west-basemap.json', import.meta.url),
    layers: LAYERS,
  });
