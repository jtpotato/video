/** @layout Pioneer arrival scene: pin landing on Pioneer MRT (EW28) along the East-West Line */

import {
  arrivalLeg,
  componentsFor,
  defineScene,
  journeyLayer,
  type LonLat,
  timeline,
  video,
} from '@video/renderer';

import { loadWestBasemap } from './data/basemap.ts';
import { loadLines } from './data/lines.ts';
import { design } from './design.ts';
import { cameraAtBounds, createWestLayers, pioneerStop, plateFor } from './map.ts';
import { attribution, ewlGreen, pinStyle } from './theme.ts';

const cues = timeline({ approach: 0.15, arrive: ['approach', design.motion.duration.arrival] });
const START = cameraAtBounds({ west: 103.69, south: 1.331, east: 103.712, north: 1.346 }, 0.06);
const LAND = cameraAtBounds({ west: 103.6915, south: 1.333, east: 103.7075, north: 1.342 }, 0.12);
const plate = plateFor([START, LAND]);
const ui = componentsFor(design);

function pioneerCallout(at: LonLat, revealAt: number) {
  return ui.featuredCallout({
    at,
    name: 'Pioneer',
    code: 'EW28',
    colour: ewlGreen,
    referenceZoom: START.zoom,
    revealAt,
  });
}

export default defineScene({
  name: 'singapore-pioneer',
  data: {
    lines: loadLines,
    basemap: loadWestBasemap,
  },
  build: ({ lines, basemap }) => {
    const layers = createWestLayers({ basemap, lines, plate });
    const pioneerAt = lines.pioneerApproach[lines.pioneerApproach.length - 1]!;
    const arrival = journeyLayer(
      arrivalLeg({
        points: lines.pioneerApproach,
        start: 'approach',
        end: 'arrive',
        marker: { pin: { ...pinStyle, color: ewlGreen, metres: undefined, size: 24 } },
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
      render: [
        layers.basemap,
        layers.ewl,
        ui.pillStrip({ lines: ['ewl'], at: 'top-left' }),
        arrival,
        pioneerCallout(pioneerAt, cues.arrive - 0.1),
      ],
    });
  },
});
