/** @layout Scene-local OSM basemaps: downtown core (Maxwell) and west Singapore (Pioneer/NTU) */

import { loadOsmBasemap, type OsmLayer } from '@video/data';

import { dataCache } from './cache.ts';
import { simplifyBasemap } from './simplify.ts';

const LAYERS: readonly OsmLayer[] = [
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
];

/** Downtown core around Maxwell, City Hall, and Raffles Place. */
export const maxwellBasemap = simplifyBasemap(
  await loadOsmBasemap([103.832, 1.268, 103.865, 1.301], {
    ...dataCache('maxwell-basemap.json'),
    layers: LAYERS,
  }),
);

/** West Singapore around Boon Lay, Pioneer station, and NTU (unsimplified for the path solver). */
export const westBasemap = await loadOsmBasemap([103.665, 1.326, 103.712, 1.36], {
  ...dataCache('west-basemap.json'),
  layers: LAYERS,
});
