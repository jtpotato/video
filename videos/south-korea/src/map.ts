/** @layout Shared basemap and Line 4 track layers for the south-korea scenes */

import { type Frame, printStationStyle } from '@video/renderer';

import { basemap } from './data/basemap.ts';
import { buramsanStation, line4Attributions, line4Full } from './data/line4.ts';
import { line4Blue, paper } from './theme.ts';

export function drawBasemap(f: Frame): void {
  f.clear(f.theme.background);
  f.osm(basemap, {
    variant: 'light',
    styles: {
      building: { fill: '#dfdbd1' },
      road_path: { stroke: '#cec8bb' },
    },
  });
}

export const attributions = [basemap, line4Attributions] as const;

export function drawLine4(f: Frame): void {
  f.track(line4Full, {
    color: line4Blue,
    width: 12,
    casing: { color: '#ffffff', width: 18 },
  });
  f.station(buramsanStation, 'Buramsan', {
    ...printStationStyle,
    code: '409',
    radius: 9,
    ringWidth: 3.5,
    alpha: 0.9,
    labelOffset: [0, 40],
    labelStyle: {
      fontSize: 20,
      color: f.theme.muted,
      strokeColor: paper,
      strokeWidth: 4,
    },
  });
}
