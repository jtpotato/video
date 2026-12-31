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
import { design } from './design.ts';
import { lineStrip } from './devices.ts';
import { cameraAtBounds, createWestLayers, pioneerStop, plateFor } from './map.ts';
import { attribution, ewlGreen } from './theme.ts';

const cues = timeline({ approach: 0.15, arrive: ['approach', design.motion.duration.arrival] });
const START = cameraAtBounds({ west: 103.69, south: 1.331, east: 103.712, north: 1.346 }, 0.06);
const LAND = cameraAtBounds({ west: 103.6915, south: 1.333, east: 103.7075, north: 1.342 }, 0.12);
const plate = plateFor([START, LAND]);

export default defineScene({
  name: 'singapore-pioneer',
  data: {
    lines: loadLines,
    basemap: loadWestBasemap,
    pins: () => loadPrintPinKit('joels-notes.jpg', import.meta.url),
  },
  build: ({ lines, basemap, pins }) => {
    const layers = createWestLayers({ basemap, lines, plate });
    const arrival = journeyLayer(
      arrivalLeg({
        points: lines.pioneerApproach,
        start: 'approach',
        end: 'arrive',
        from: 0.3,
        marker: { pin: { ...pins.pinStyle, color: ewlGreen } },
        stop: pioneerStop(START.zoom),
      }),
    );
    return video({
      name: 'singapore-pioneer',
      duration: cues.end(0.8),
      markers: cues,
      design,
      attribution,
      camera: [
        [0, START, design.motion.ease.camera],
        ['arrive', LAND],
      ],
      render: [layers.basemap, layers.ewl, lineStrip(['ewl']), arrival],
    });
  },
});
