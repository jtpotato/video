/** @layout Pioneer arrival scene: pin landing on Pioneer MRT (EW28) along the East-West Line */

import {
  arrivalLeg,
  defineScene,
  journeyLayer,
  loadPrintPinKit,
  timeline,
  video,
} from '@video/renderer';

import { loadWestBasemap } from './data/basemap.ts';
import { loadLines } from './data/lines.ts';
import { createWestLayers, pioneerStop } from './map.ts';
import { theme } from './theme.ts';

const cues = timeline({ approach: 0.15, arrive: ['approach', 6.4] });

export default defineScene({
  name: 'singapore-pioneer',
  data: {
    lines: loadLines,
    basemap: loadWestBasemap,
    pins: () => loadPrintPinKit('joels-notes.jpg', import.meta.url),
  },
  build: ({ lines, basemap, pins }) => {
    const layers = createWestLayers({ basemap, lines });
    const arrival = journeyLayer(
      arrivalLeg({
        points: lines.pioneerApproach,
        start: 'approach',
        end: 'arrive',
        from: 0.3,
        marker: { pin: pins.pinStyle },
        stop: pioneerStop,
      }),
    );
    return video({
      name: 'singapore-pioneer',
      duration: cues.end(0.8),
      markers: cues,
      theme,
      camera: [
        [0, [103.69, 1.331, 103.712, 1.346, 0.06]],
        ['arrive', [103.6915, 1.333, 103.7075, 1.342, 0.12]],
      ],
      render: [layers.basemap, layers.ewl, arrival],
    });
  },
});
