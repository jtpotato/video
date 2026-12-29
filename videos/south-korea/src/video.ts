/** @layout Arrival scene: Line 4 train pulling into ByeollaeByeolgaram station on a local OSM map */

import { arrivalLeg, journeyLayer, lonLatBounds, timeline, video } from '@video/renderer';

import { line4 } from './data/line4.ts';
import { arrivalView, attributions, drawBasemap, drawLine4 } from './map.ts';
import { pinStyle } from './pins.ts';
import { stationStyle, theme } from './theme.ts';

const cues = timeline({
  trainApproach: 0.15,
  trainArrives: 6.55,
});

const arrival = arrivalLeg({
  points: line4,
  start: 'trainApproach',
  end: 'trainArrives',
  from: 0.58,
  pin: pinStyle,
  station: { ...stationStyle, code: '408' },
  label: { primary: '별내별가람', secondary: 'Byeollae Byeolgaram' },
});

export default video({
  name: 'south-korea',
  duration: 7.95,
  markers: cues,
  theme,
  attribution: attributions,
  camera: [
    [0, lonLatBounds(line4, 0.13)],
    [cues.trainArrives, arrivalView],
  ],
  render: [drawBasemap, drawLine4, journeyLayer(arrival)],
});
