/** @layout Arrival scene: Line 4 train pulling into ByeollaeByeolgaram station on a local OSM map */

import {
  defineScene,
  film,
  loadPrintPinKit,
  lonLatBounds,
  resolveColour,
  timeline,
  type WalkContent,
} from '@video/renderer';

import { loadBasemap } from './data/basemap.ts';
import { loadLine4 } from './data/line4.ts';
import { design } from './design.ts';
import { arrivalView, byeollaeStop, line4StationStop } from './map.ts';
import { line4Blue } from './theme.ts';

const beats = timeline({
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
    const line4 = resolveColour(design, 'line.line4');
    const content: WalkContent = {
      basemap: map.basemap,
      line: {
        colour: line4,
        points: map.line4.line4Full,
        stations: [
          {
            at: map.line4.buramsanStation,
            stop: line4StationStop('409', '불암산', 'Buramsan'),
          },
        ],
      },
      journey: {
        mode: 'rail',
        points: map.line4.line4,
        start: 'trainApproach',
        end: 'trainArrives',
        from: 0.58,
        marker: { pin: pins.pinStyle },
        stop: byeollaeStop,
      },
      tick: 'LINE 4 · SEOUL METRO',
    };
    return film({
      name: 'south-korea',
      design,
      duration: { beat: 'trainArrives', plus: 1.4 },
      beats,
      camera: [
        { at: 0, bounds: lonLatBounds(map.line4.line4, 0.13) },
        { at: 'trainArrives', bounds: arrivalView },
      ],
      content,
      slots: { credit: { kind: 'credit' } },
      template: { kind: 'walk' },
    });
  },
});
