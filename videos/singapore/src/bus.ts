/** @layout Bus scene: solved road route from Pioneer MRT (EW28) to NTU */

import {
  componentsFor,
  defineScene,
  journeyLayer,
  type JourneySpec,
  type LonLat,
  lonLatBounds,
  timeline,
  video,
  walkPath,
} from '@video/renderer';

import { loadWestBasemap } from './data/basemap.ts';
import { loadLines } from './data/lines.ts';
import { ntuCampus, pioneerStation } from './data/stations.ts';
import { design } from './design.ts';
import { cameraAtBounds, createWestLayers, pioneerStop, plateFor } from './map.ts';
import { attribution, busAmber, ewlGreen } from './theme.ts';

const ui = componentsFor(design);
const cues = timeline({ depart: 0.15, arrive: ['depart', design.motion.duration.arrival] });
const busLayers = ['road_major', 'road_minor'];
const ROUTE_PAD = 0.24;
const ARRIVE_PAD = 0.16;

function busTrip(points: LonLat[]): JourneySpec {
  return {
    legs: [
      {
        mode: 'bus',
        points,
        start: 'depart',
        end: 'arrive',
        path: { color: busAmber, casing: design.components.track.casing },
        marker: { kind: 'bus', bus: { color: busAmber } },
        stop: {
          symbol: 'bus',
          label: { primary: 'Nanyang Technological University' },
        },
      },
    ],
    origin: pioneerStop(1),
  };
}

function busCallout(referenceZoom: number) {
  return ui.featuredCallout({
    at: pioneerStation,
    name: 'Pioneer',
    code: 'EW28',
    colour: ewlGreen,
    referenceZoom,
    revealAt: 0.35,
  });
}

export default defineScene({
  name: 'singapore-bus',
  data: { lines: loadLines, basemap: loadWestBasemap },
  build: ({ lines, basemap }) => {
    const route = walkPath(basemap, pioneerStation, ntuCampus, { layers: busLayers });
    const frameBounds = lonLatBounds([...route.points, lines.boonLay]);
    const START = cameraAtBounds(frameBounds, ROUTE_PAD);
    const LAND = cameraAtBounds(frameBounds, ARRIVE_PAD);
    const layers = createWestLayers({ basemap, lines, plate: plateFor([START, LAND]) });
    const trip = busTrip(route.points);
    trip.origin = pioneerStop(START.zoom);
    return video({
      name: 'singapore-bus',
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
        ui.pillStrip({ lines: ['ewl', 'bus'], at: 'top-left' }),
        journeyLayer(trip),
        busCallout(START.zoom),
      ],
    });
  },
});
