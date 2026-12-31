/** @layout Demo dataset: declared OSM basemap for one dense Melbourne street block */

import { datasets } from '@video/data';

export const STREET_BBOX: [number, number, number, number] = [
  144.9565, -37.8199, 144.964, -37.8155,
];

const data = datasets(import.meta.url);

export const basemap = data.osmBasemap({
  bbox: STREET_BBOX,
  layers: ['green', 'water', 'building', 'road_major', 'road_minor', 'road_path', 'rail'],
  simplify: false,
  endpoint: 'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
});

export type BasemapData = Awaited<ReturnType<typeof basemap>>;
