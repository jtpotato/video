/** @layout Shared basemap, Line 4 track, and arrival framing for the south-korea scenes */

import { basemapLayer, type BBox, transitLine } from '@video/renderer';

import { basemap } from './data/basemap.ts';
import { buramsanStation, line4Attributions, line4Full } from './data/line4.ts';
import { line4Blue, stationStyle } from './theme.ts';

export const drawBasemap = basemapLayer(basemap, {
  variant: 'light',
  styles: {
    building: { fill: '#dfdbd1' },
    road_path: { stroke: '#cec8bb' },
  },
});

export const attributions = [basemap, ...line4Attributions];

/** Arrival camera framing shared by the arrival and walk scenes. */
export const arrivalView: BBox = [127.098, 37.663, 127.124, 37.675, 0.1];

export const drawLine4 = transitLine({
  points: line4Full,
  color: line4Blue,
  width: 12,
  casing: { color: '#ffffff', width: 18 },
  stationStyle,
  stations: [
    {
      at: buramsanStation,
      label: { primary: '불암산', secondary: 'Buramsan' },
      code: '409',
      labelOffset: [0, -150],
      alpha: 0.9,
    },
  ],
});
