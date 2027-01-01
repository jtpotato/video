/** @layout Arrival scene: Line 4 train pulling into ByeollaeByeolgaram station on a local OSM map */

import {
  arrivalLeg,
  type CameraKey,
  componentsFor,
  defineScene,
  journeyLayer,
  loadPrintPinKit,
  lonLatBounds,
  timeline,
  video,
} from '@video/renderer';

import { lensCameraForBounds } from './camera.ts';
import { loadBasemap } from './data/basemap.ts';
import { loadLine4 } from './data/line4.ts';
import { design } from './design.ts';
import { keyedCameraAt } from './labels.ts';
import { arrivalView, byeollaeStop, createMapLayers } from './map.ts';
import { creditOptions } from './theme.ts';

const ui = componentsFor(design);
const cues = timeline({
  trainApproach: 0.15,
  trainArrives: ['trainApproach', 6.4],
});

export default defineScene({
  name: 'south-korea',
  data: {
    map: async () => ({ basemap: await loadBasemap(), line4: await loadLine4() }),
    pins: () => loadPrintPinKit('joels-notes.jpg', import.meta.url),
  },
  build: ({ map, pins }) => {
    const start = lensCameraForBounds(lonLatBounds(map.line4.line4, 0.13));
    const end = lensCameraForBounds(arrivalView);
    const duration = cues.end(1.4);
    const keys: CameraKey[] = [
      [0, start],
      [cues.trainArrives, end],
    ];
    const cameraAtTime = keyedCameraAt(keys, cues, duration);
    const layers = createMapLayers(map, [start, end], cameraAtTime, duration);
    const arrival = arrivalLeg({
      points: map.line4.line4,
      start: 'trainApproach',
      end: 'trainArrives',
      from: 0.58,
      marker: { pin: pins.pinStyle },
      stop: byeollaeStop,
    });
    return video({
      name: 'south-korea',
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
        journeyLayer(arrival),
      ],
    });
  },
});
