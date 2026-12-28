/** @layout Arrival scene: Line 4 train pulling into ByeollaeByeolgaram station on a local OSM map */

import { easeOutCubic, type Frame, timeline, video } from '@video/renderer';

import { line4 } from './data/line4.ts';
import { drawAttributions, drawBasemap, drawLine4 } from './map.ts';
import { pinStyle, stationStyle, theme } from './theme.ts';

const cues = timeline({
  trainApproach: 0.15,
  trainArrives: 6.55,
});

function drawArrival(f: Frame): void {
  f.journey([
    {
      mode: 'rail',
      points: line4,
      start: 'trainApproach',
      duration: cues.trainArrives - cues.trainApproach,
      from: 0.58,
      ease: easeOutCubic,
      path: false,
      marker: { pin: pinStyle },
      stop: {
        symbol: 'station',
        station: { ...stationStyle, code: '408' },
        label: { primary: '별내별가람', secondary: 'ByeollaeByeolgaram' },
        labelOffset: [0, -178],
      },
    },
  ]);
}

export default video({
  name: 'south-korea',
  duration: 7.35,
  markers: cues,
  theme,
  camera: [
    [0, [127.072, 37.662, 127.125, 37.683, 0.05]],
    [cues.trainArrives, [127.098, 37.663, 127.124, 37.675, 0.1]],
  ],
  render: [
    drawBasemap,
    (f) => {
      drawLine4(f);
      drawArrival(f);
    },
    drawAttributions,
  ],
});
