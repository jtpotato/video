/** @layout Shared basemap and Line 4 track layers for the south-korea scenes */

import { basemapLayer, transitLine } from '@video/renderer';

import { basemap } from './data/basemap.ts';
import { buramsanStation, line4Attributions, line4Full } from './data/line4.ts';
import { line4Blue } from './theme.ts';

export const drawBasemap = basemapLayer(basemap, {
  variant: 'light',
  styles: {
    building: { fill: '#dfdbd1' },
    road_path: { stroke: '#cec8bb' },
  },
});

export const attributions = [basemap, line4Attributions] as const;

export const drawLine4 = transitLine({
  points: line4Full,
  color: line4Blue,
  width: 12,
  casing: { color: '#ffffff', width: 18 },
  stations: [{ at: buramsanStation, name: 'Buramsan', code: '409', alpha: 0.9 }],
});
