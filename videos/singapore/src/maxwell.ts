/** @layout Maxwell arrival scene: pin riding the TEL from Marina Bay into Maxwell (TE18) */

import { arrivalLeg, journeyLayer, timeline, video } from '@video/renderer';

import { maxwellBasemap } from './data/basemap.ts';
import { lineAttributions, telApproach } from './data/lines.ts';
import { maxwellBasemapLayer, nslLayer, telLayer } from './map.ts';
import { pinStyle, stationStyle, telBrown, theme } from './theme.ts';

const cues = timeline({ approach: 0.15, arrive: 6.55 });

const arrival = journeyLayer(
  arrivalLeg({
    points: telApproach,
    start: 'approach',
    end: 'arrive',
    pin: pinStyle,
    station: { ...stationStyle, code: 'TE18', color: telBrown },
    label: { primary: 'Maxwell', secondary: 'Maxwell MRT · TE18' },
  }),
);

export default video({
  name: 'singapore-maxwell',
  duration: 7.35,
  markers: cues,
  theme,
  attribution: [maxwellBasemap, lineAttributions],
  camera: [
    [0, [103.834, 1.273, 103.862, 1.298, 0.05]],
    [cues.arrive, [103.837, 1.2735, 103.858, 1.2875, 0.1]],
  ],
  render: [maxwellBasemapLayer, telLayer, nslLayer, arrival],
});
