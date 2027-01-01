/** @layout Example: declarative film spec compiled to a video by the route template */

import { film, type LonLat, printDesign, resolveColour, timeline } from '@video/renderer';

export const title = 'Declarative film spec';
export const summary =
  'film() compiles a FilmSpec (beats, camera keys, content, slots) into a VideoSpec; the route template owns layout, timing, and components.';

const beats = timeline({ approach: 0.2, arrive: 1.6 });
const line = resolveColour(printDesign, 'line.route');
const route: LonLat[] = [
  [-0.5, -0.2],
  [-0.1, 0.1],
  [0.3, 0],
  [0.6, 0.2],
];

export default film({
  name: 'film-spec',
  design: printDesign,
  width: 960,
  height: 540,
  duration: { beat: 'arrive', plus: 0.6 },
  beats,
  camera: [
    {
      at: 0,
      bounds: { west: -0.9, south: -0.6, east: 0.9, north: 0.6 },
      padding: 0.05,
      ease: 'ease.camera',
    },
    { at: 'arrive', bounds: { west: -0.2, south: -0.25, east: 0.7, north: 0.35 }, padding: 0.1 },
  ],
  content: {
    basemap: { data: { type: 'FeatureCollection', features: [] } },
    lines: [
      {
        id: 'route',
        colour: line,
        points: route,
        stations: [
          { at: route[0]!, label: 'Start', code: 'A1' },
          { at: route[3]!, label: 'Finish', code: 'B2' },
        ],
      },
    ],
    journey: {
      points: route,
      start: 'approach',
      end: 'arrive',
      colour: line,
      name: 'Finish',
      code: 'B2',
    },
  },
  slots: {
    'top-left': { kind: 'pills', lines: ['accent', 'route'] },
    credit: { kind: 'credit' },
  },
  template: { kind: 'route' },
});
