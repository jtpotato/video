/** @layout Bus scene: solved road route from Pioneer MRT (EW28) to NTU */

import {
  defineScene,
  journeyLayer,
  type JourneySpec,
  lonLatBounds,
  timeline,
  video,
  walkPath,
} from '@video/renderer';

import { loadWestBasemap } from './data/basemap.ts';
import { loadLines } from './data/lines.ts';
import { ntuCampus, pioneerStation } from './data/stations.ts';
import { createWestLayers, pioneerStop } from './map.ts';
import { loadPinStyles } from './pins.ts';
import { busAmber, theme } from './theme.ts';

const cues = timeline({ depart: 0.15, arrive: ['depart', 6.4] });
const busLayers = ['road_major', 'road_minor'];

export default defineScene({
  name: 'singapore-bus',
  data: { lines: loadLines, basemap: loadWestBasemap, pins: loadPinStyles },
  build: ({ lines, basemap }) => {
    const layers = createWestLayers({ basemap, lines });
    const route = walkPath(basemap, pioneerStation, ntuCampus, { layers: busLayers });
    const trip: JourneySpec = {
      legs: [
        {
          mode: 'bus',
          points: route.points,
          start: 'depart',
          end: 'arrive',
          path: { color: busAmber, casing: { color: '#ffffff', width: 15 } },
          marker: { kind: 'bus', bus: { color: busAmber } },
          stop: {
            symbol: 'bus',
            label: { primary: 'Nanyang Technological University' },
          },
        },
      ],
      origin: pioneerStop,
    };
    const busJourney = journeyLayer(trip);
    return video({
      name: 'singapore-bus',
      duration: cues.end(0.8),
      markers: cues,
      theme,
      camera: [[0, lonLatBounds(route.points, 0.24)]],
      render: [layers.basemap, layers.ewl, busJourney],
    });
  },
});
