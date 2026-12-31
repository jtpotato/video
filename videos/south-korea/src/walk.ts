/** @layout Aegibong walk scene: solved footpath from ByeollaeByeolgaram station to the peak */

import {
  defineScene,
  journeyLayer,
  type JourneySpec,
  loadPrintPinKit,
  type LonLat,
  lonLatBounds,
  timeline,
  video,
  walkPath,
} from '@video/renderer';

import { lensCameraForBounds, printLook } from './camera.ts';
import { loadBasemap } from './data/basemap.ts';
import { loadLine4 } from './data/line4.ts';
import { arrivalView, byeollaeStop, createMapLayers } from './map.ts';
import { creditOptions, theme, walkAmber } from './theme.ts';

const cues = timeline({
  walkStart: 0.15,
  walkArrives: ['walkStart', 6.0],
});
const aegibongPeak: LonLat = [127.100058, 37.661156];
const walkLayers = ['road_path', 'road_minor'];

type PinKit = Awaited<ReturnType<typeof loadPrintPinKit>>;

function createWalkTrip(points: LonLat[], pins: PinKit): JourneySpec {
  return {
    legs: [
      {
        mode: 'walk',
        points,
        start: 'walkStart',
        end: 'walkArrives',
        path: {
          color: walkAmber,
          width: 7,
          casing: { color: '#ffffff', width: 13 },
          underlay: 0.2,
        },
        marker: { pin: pins.pinStyle },
        stop: { symbol: 'peak', label: { primary: '애기봉', secondary: 'Aegibong · 204 m' } },
      },
    ],
    origin: byeollaeStop,
  };
}

export default defineScene({
  name: 'south-korea-walk',
  data: {
    map: async () => ({ basemap: await loadBasemap(), line4: await loadLine4() }),
    pins: () => loadPrintPinKit('joels-notes.jpg', import.meta.url),
  },
  build: ({ map, pins }) => {
    const walk = walkPath(map.basemap, map.line4.byeollaeByeolgaram, aegibongPeak, {
      layers: walkLayers,
    });
    const start = lensCameraForBounds(arrivalView);
    const end = lensCameraForBounds(lonLatBounds(walk.points, 0.27));
    const layers = createMapLayers(map, [start, end]);
    return video({
      name: 'south-korea-walk',
      duration: cues.end(0.8),
      markers: cues,
      theme,
      look: printLook(),
      attribution: creditOptions,
      camera: [
        [0, start],
        ['walkArrives', end],
      ],
      render: [layers.basemap, layers.line4, journeyLayer(createWalkTrip(walk.points, pins))],
    });
  },
});
