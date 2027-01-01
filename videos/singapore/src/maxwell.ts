/** @layout Maxwell arrival scene: pin riding the TEL from Marina Bay into Maxwell (TE18) */

import {
  arrivalLeg,
  componentsFor,
  defineScene,
  journeyLayer,
  type LonLat,
  stationStop,
  timeline,
  video,
} from '@video/renderer';

import { loadMaxwellBasemap } from './data/basemap.ts';
import { loadLines } from './data/lines.ts';
import { design } from './design.ts';
import { cameraAtBounds, createMaxwellLayers, plateFor } from './map.ts';
import { attribution, pinStyle, telBrown } from './theme.ts';

const cues = timeline({ approach: 0.15, arrive: ['approach', design.motion.duration.arrival] });
const START = cameraAtBounds({ west: 103.834, south: 1.273, east: 103.862, north: 1.298 }, 0.05);
const LAND = cameraAtBounds({ west: 103.837, south: 1.2735, east: 103.858, north: 1.2875 }, 0.1);
const plate = plateFor([START, LAND]);
const ui = componentsFor(design);

function maxwellStop() {
  return stationStop({ color: telBrown, mode: 'world', referenceZoom: START.zoom });
}

function maxwellCallout(at: LonLat, revealAt: number) {
  return ui.featuredCallout({
    at,
    name: 'Maxwell',
    code: 'TE18',
    colour: telBrown,
    referenceZoom: START.zoom,
    revealAt,
  });
}

export default defineScene({
  name: 'singapore-maxwell',
  data: {
    lines: loadLines,
    basemap: loadMaxwellBasemap,
  },
  build: ({ lines, basemap }) => {
    const layers = createMaxwellLayers({ basemap, lines, plate });
    const maxwellAt = lines.telApproach[lines.telApproach.length - 1]!;
    const arrival = journeyLayer(
      arrivalLeg({
        points: lines.telApproach,
        start: 'approach',
        end: 'arrive',
        marker: { pin: { ...pinStyle, color: telBrown, metres: undefined, size: 24 } },
        stop: maxwellStop(),
      }),
    );
    return video({
      name: 'singapore-maxwell',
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
        layers.nsl,
        layers.tel,
        ui.pillStrip({ lines: ['nsl', 'tel'], at: 'top-left' }),
        arrival,
        maxwellCallout(maxwellAt, cues.arrive - 0.1),
      ],
    });
  },
});
