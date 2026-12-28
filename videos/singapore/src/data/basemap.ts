/** @layout Scene-local OSM basemaps: downtown core (Maxwell) and west Singapore (Pioneer/NTU) */

import { loadOsmBasemap, type OsmLayer } from '@video/data';
import { simplifyBasemap } from '@video/renderer';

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
    cache: new URL('./maxwell-basemap.json', import.meta.url),
    layers: LAYERS,
  }),
);

/** West Singapore around Boon Lay, Pioneer station, and NTU (unsimplified for the path solver). */
export const westBasemap = await loadOsmBasemap([103.665, 1.326, 103.712, 1.36], {
  cache: new URL('./west-basemap.json', import.meta.url),
  layers: LAYERS,
});
