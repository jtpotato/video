/** @layout Aegibong walk scene: solved footpath from ByeollaeByeolgaram station to the peak */

import {
  componentsFor,
  type CameraKey,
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

import { lensCameraForBounds } from './camera.ts';
import { loadBasemap } from './data/basemap.ts';
import { loadLine4 } from './data/line4.ts';
import { design } from './design.ts';
import { keyedCameraAt } from './labels.ts';
import { arrivalView, byeollaeStop, createMapLayers } from './map.ts';
import { creditOptions, stopLabelOptions, walkAmber } from './theme.ts';

const ui = componentsFor(design);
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
        stop: {
          symbol: 'peak',
          label: { primary: '애기봉', secondary: 'Aegibong · 204 m' },
          labelOptions: stopLabelOptions,
        },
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
    const duration = cues.end(0.8);
    const keys: CameraKey[] = [
      [0, start],
      [cues.walkArrives, end],
    ];
    const cameraAtTime = keyedCameraAt(keys, cues, duration);
    const layers = createMapLayers(map, [start, end], cameraAtTime, duration);
    return video({
      name: 'south-korea-walk',
      duration,
      markers: cues,
      design,
      attribution: creditOptions,
      camera: keys,
      render: [
        layers.basemap,
        ui.surveyGrid({}),
        layers.line4,
        layers.stations,
        ui.tick({ label: 'LINE 4 · SEOUL METRO' }),
        journeyLayer(createWalkTrip(walk.points, pins)),
      ],
    });
  },
});
