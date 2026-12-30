/** @layout Maxwell arrival scene: pin riding the TEL from Marina Bay into Maxwell (TE18) */

import {
  arrivalLeg,
  defineScene,
  journeyLayer,
  stationStop,
  timeline,
  video,
} from '@video/renderer';

import { loadMaxwellBasemap } from './data/basemap.ts';
import { loadLines } from './data/lines.ts';
import { createMaxwellLayers } from './map.ts';
import { loadPinStyles } from './pins.ts';
import { stationStyle, telBrown, theme } from './theme.ts';

const cues = timeline({ approach: 0.15, arrive: ['approach', 6.4] });

export default defineScene({
  name: 'singapore-maxwell',
  data: { lines: loadLines, basemap: loadMaxwellBasemap, pins: loadPinStyles },
  build: ({ lines, basemap, pins }) => {
    const layers = createMaxwellLayers({ basemap, lines });
    const arrival = journeyLayer(
      arrivalLeg({
        points: lines.telApproach,
        start: 'approach',
        end: 'arrive',
        marker: { pin: pins.pinStyle },
        stop: stationStop({
          ...stationStyle,
          code: 'TE18',
          color: telBrown,
          label: { primary: 'Maxwell', secondary: 'Maxwell MRT · TE18' },
          labelOffset: [0, -150],
          labelSpace: 'map',
        }),
      }),
    );
    return video({
      name: 'singapore-maxwell',
      duration: cues.end(0.8),
      markers: cues,
      theme,
      camera: [
        [0, [103.834, 1.273, 103.862, 1.298, 0.05]],
        ['arrive', [103.837, 1.2735, 103.858, 1.2875, 0.1]],
      ],
      render: [layers.basemap, layers.nsl, layers.tel, arrival],
    });
  },
});
