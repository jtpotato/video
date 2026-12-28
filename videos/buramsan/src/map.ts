/** @layout Shared basemap, Line 4 track, station badge, and peak marker layers */

import type { Frame, Vec2 } from '@video/renderer';

import basemap from './data/basemap.json';
import { line4Full } from './data/line4-full.ts';
import { buramsanStation } from './data/line4.ts';
import { codeStyle, ink, line4Blue, paper } from './theme.ts';

export function drawBasemap(f: Frame): void {
  f.clear(f.theme.background);
  f.osm(basemap, { variant: 'light' });
}

export function drawLine4(f: Frame): void {
  f.track(line4Full, {
    color: line4Blue,
    width: 12,
    casing: { color: '#ffffff', width: 18 },
  });
  f.station(buramsanStation, 'Buramsan', {
    code: '409',
    radius: 9,
    color: line4Blue,
    fill: '#ffffff',
    dotColor: ink,
    ringWidth: 3.5,
    alpha: 0.9,
    labelOffset: [0, 40],
    labelStyle: {
      fontSize: 20,
      color: f.theme.muted,
      strokeColor: paper,
      strokeWidth: 4,
    },
    codeStyle,
  });
}

export function drawPeakMarker(f: Frame, at: Vec2, alpha = 1): void {
  f.withAlpha(alpha, () => {
    f.circle(at, 12, { fill: '#ffffff', stroke: ink, lineWidth: 3.5 });
    f.polygon(
      [
        [
          [at[0], at[1] - 6],
          [at[0] + 6, at[1] + 4],
          [at[0] - 6, at[1] + 4],
        ],
      ],
      { fill: ink },
    );
  });
}
