import { loadOsmBasemap, type OsmLayer } from '@video/data';

import { dataCache } from './cache.ts';

const BBOX: [west: number, south: number, east: number, north: number] = [
  127.05, 37.64, 127.14, 37.71,
];
const LAYERS: readonly OsmLayer[] = [
  'ocean',
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
];

export const basemap = await loadOsmBasemap(BBOX, {
  ...dataCache('basemap.json'),
  layers: LAYERS,
});
