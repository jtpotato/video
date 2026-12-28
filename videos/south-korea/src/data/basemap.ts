import { loadOsmBasemap, type OsmLayer } from '@video/data';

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
  cache: new URL('./basemap.json', import.meta.url),
  layers: LAYERS,
});
