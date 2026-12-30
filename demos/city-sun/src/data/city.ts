/** @layout Demo dataset: declared OSM basemap for one dense Midtown Manhattan block */

import { datasets } from '@video/data';

export const CITY_BBOX: [number, number, number, number] = [-73.99, 40.745, -73.981, 40.7515];

const data = datasets(import.meta.url);

export const city = data.osmBasemap({
  bbox: CITY_BBOX,
  layers: ['building', 'road_major', 'road_minor', 'water', 'green'],
  keepTags: ['height', 'building:levels', 'levels'],
  simplify: true,
  endpoint: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
});

export type CityData = Awaited<ReturnType<typeof city>>;
