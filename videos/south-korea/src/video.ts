/** @layout Arrival scene: Line 4 train pulling into ByeollaeByeolgaram station on a local OSM map */

import { arrivalLeg, type Frame, lonLatBounds, timeline, video } from '@video/renderer';

import { line4 } from './data/line4.ts';
import { attributions, drawBasemap, drawLine4 } from './map.ts';
import { pinStyle, stationStyle, theme } from './theme.ts';

const cues = timeline({
  trainApproach: 0.15,
  trainArrives: 6.55,
});

function drawArrival(f: Frame): void {
  f.journey(
    arrivalLeg({
      points: line4,
      start: 'trainApproach',
      duration: cues.trainArrives - cues.trainApproach,
      from: 0.58,
      pin: pinStyle,
      station: { ...stationStyle, code: '408' },
      label: { primary: '별내별가람', secondary: 'Byeollae Byeolgaram' },
    }),
  );
}

export default video({
  name: 'south-korea',
  duration: 7.95,
  markers: cues,
  theme,
  attribution: attributions,
  camera: [
    [0, lonLatBounds(line4, 0.13)],
    [cues.trainArrives, [127.098, 37.663, 127.124, 37.675, 0.1]],
  ],
  render: [
    drawBasemap,
    (f) => {
      drawLine4(f);
      drawArrival(f);
    },
  ],
});
