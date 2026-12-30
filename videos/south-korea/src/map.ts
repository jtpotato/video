/** @layout Shared basemap, Line 4 track, and arrival framing for the south-korea scenes */

import { basemapLayer, type BBox, type Draw, stationStop, transitLine } from '@video/renderer';

import type { BasemapData } from './data/basemap.ts';
import type { Line4Data } from './data/line4.ts';
import { line4Blue, stationStyle } from './theme.ts';

/** Arrival camera framing shared by the arrival and walk scenes. */
export const arrivalView: BBox = [127.098, 37.663, 127.124, 37.675, 0.1];

/** ByeollaeByeolgaram (408) stop shared by the arrival and walk scenes. */
export const byeollaeStop = stationStop({
  ...stationStyle,
  code: '408',
  label: { primary: '별내별가람', secondary: 'Byeollae Byeolgaram' },
});

/** Loaded data needed to build the shared south-korea map layers. */
export interface SouthKoreaMapData {
  basemap: BasemapData;
  line4: Line4Data;
}

/** Build the shared OSM basemap and Line 4 transit layers from loaded data. */
export function createMapLayers({ basemap, line4 }: SouthKoreaMapData): {
  basemap: Draw;
  line4: Draw;
} {
  return {
    basemap: basemapLayer(basemap),
    line4: transitLine({
      points: line4.line4Full,
      color: line4Blue,
      width: 12,
      casing: { color: '#ffffff', width: 18 },
      stations: [
        {
          at: line4.buramsanStation,
          ...stationStyle,
          code: '409',
          label: { primary: '불암산', secondary: 'Buramsan' },
          alpha: 0.9,
        },
      ],
    }),
  };
}
