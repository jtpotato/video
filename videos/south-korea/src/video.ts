/** @layout Arrival scene: Line 4 train pulling into ByeollaeByeolgaram station on a local OSM map */

import {
  arrivalLeg,
  defineScene,
  journeyLayer,
  loadPrintPinKit,
  lonLatBounds,
  timeline,
  video,
} from '@video/renderer';

import { loadBasemap } from './data/basemap.ts';
import { loadLine4 } from './data/line4.ts';
import { arrivalView, byeollaeStop, createMapLayers } from './map.ts';
import { theme } from './theme.ts';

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
    const layers = createMapLayers(map);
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
      duration: cues.end(1.4),
      markers: cues,
      theme,
      camera: [
        [0, lonLatBounds(map.line4.line4, 0.13)],
        ['trainArrives', arrivalView],
      ],
      render: [layers.basemap, layers.line4, journeyLayer(arrival)],
    });
  },
});
