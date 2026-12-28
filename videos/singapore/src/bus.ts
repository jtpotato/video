/** @layout Bus scene: solved road route from Pioneer MRT (EW28) to NTU */

import { type Frame, timeline, video, walkPath } from '@video/renderer';

import { westBasemap } from './data/basemap.ts';
import { ntuCampus, pioneerStation } from './data/stations.ts';
import { drawAttributions, drawEwl, drawWestBasemap } from './map.ts';
import { busAmber, ewlGreen, stationStyle, theme } from './theme.ts';

const cues = timeline({
  depart: 0.15,
  arrive: 6.55,
});

const busLayers = ['road_major', 'road_minor'] as const;
const route = walkPath(westBasemap, pioneerStation, ntuCampus, { layers: busLayers });

if (!route.connected) {
  throw new Error(`No bus route from Pioneer to NTU (${route.reason ?? 'unknown'})`);
}

function drawBusJourney(f: Frame): void {
  f.journey(
    [
      {
        mode: 'bus',
        points: route.points,
        start: 'depart',
        duration: cues.arrive - cues.depart,
        path: { color: busAmber, width: 9, casing: { color: '#ffffff', width: 15 } },
        marker: { kind: 'bus', bus: { color: busAmber } },
        stop: {
          label: { primary: 'Nanyang Technological University', secondary: 'NTU · Nanyang Avenue' },
          labelOffset: [0, -140],
        },
      },
    ],
    {
      origin: {
        symbol: 'station',
        pulse: false,
        station: { ...stationStyle, code: 'EW28', color: ewlGreen },
        label: { primary: 'Pioneer', secondary: 'Pioneer MRT · EW28' },
        labelOffset: [0, -178],
      },
    },
  );
}

export default video({
  name: 'singapore-bus',
  duration: 7.35,
  markers: cues,
  theme,
  camera: [
    [0, [103.675, 1.333, 103.703, 1.355, 0.05]],
    [cues.arrive, [103.674, 1.334, 103.7, 1.354, 0.07]],
  ],
  render: [drawWestBasemap, drawEwl, drawBusJourney, (f) => drawAttributions(f, westBasemap)],
});
