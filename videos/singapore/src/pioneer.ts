/** @layout Pioneer arrival scene: pin landing on Pioneer MRT (EW28) along the East-West Line */

import { arrivalLeg, journeyLayer, timeline, video } from '@video/renderer';

import { ewlLayer, pioneerApproach, westAttribution, westBasemapLayer } from './map.ts';
import { ewlGreen, pinStyle, stationStyle, theme } from './theme.ts';

const cues = timeline({ approach: 0.15, arrive: 6.55 });

const arrival = journeyLayer(
  arrivalLeg({
    points: pioneerApproach,
    start: 'approach',
    end: 'arrive',
    from: 0.3,
    pin: pinStyle,
    station: { ...stationStyle, code: 'EW28', color: ewlGreen },
    label: { primary: 'Pioneer', secondary: 'Pioneer MRT · EW28' },
  }),
);

export default video({
  name: 'singapore-pioneer',
  duration: 7.35,
  markers: cues,
  theme,
  attribution: westAttribution,
  camera: [
    [0, [103.69, 1.331, 103.712, 1.346, 0.06]],
    [cues.arrive, [103.6915, 1.333, 103.7075, 1.342, 0.12]],
  ],
  render: [westBasemapLayer, ewlLayer, arrival],
});
