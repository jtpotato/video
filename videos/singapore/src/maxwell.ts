/** @layout Maxwell arrival scene: pin riding the TEL from Marina Bay into Maxwell (TE18) */

import {
  arrivalLeg,
  defineScene,
  journeyLayer,
  loadPrintPinKit,
  stationStop,
  timeline,
  video,
} from '@video/renderer';

import { loadMaxwellBasemap } from './data/basemap.ts';
import { loadLines } from './data/lines.ts';
import { cameraAtBounds, createMaxwellLayers, plateFor } from './map.ts';
import { attribution, codeStyle, look, softInk, telBrown, theme } from './theme.ts';

const cues = timeline({ approach: 0.15, arrive: ['approach', 6.4] });
const START = cameraAtBounds({ west: 103.834, south: 1.273, east: 103.862, north: 1.298 }, 0.05);
const LAND = cameraAtBounds({ west: 103.837, south: 1.2735, east: 103.858, north: 1.2875 }, 0.1);
const plate = plateFor([START, LAND]);

export default defineScene({
  name: 'singapore-maxwell',
  data: {
    lines: loadLines,
    basemap: loadMaxwellBasemap,
    pins: () => loadPrintPinKit('joels-notes.jpg', import.meta.url),
  },
  build: ({ lines, basemap, pins }) => {
    const layers = createMaxwellLayers({ basemap, lines, plate });
    const arrival = journeyLayer(
      arrivalLeg({
        points: lines.telApproach,
        start: 'approach',
        end: 'arrive',
        marker: { pin: pins.pinStyle },
        stop: stationStop({
          code: 'TE18',
          color: telBrown,
          codeStyle,
          mode: 'world',
          referenceZoom: START.zoom,
          label: { primary: 'Maxwell', secondary: 'Maxwell MRT · TE18' },
          labelOffset: [0, -150],
          labelSpace: 'map',
          labelOptions: { secondaryStyle: { fontSize: 24, color: softInk } },
        }),
      }),
    );
    return video({
      name: 'singapore-maxwell',
      duration: cues.end(0.8),
      markers: cues,
      theme,
      attribution,
      look,
      camera: [
        [0, START],
        ['arrive', LAND],
      ],
      render: [layers.basemap, layers.nsl, layers.tel, arrival],
    });
  },
});
