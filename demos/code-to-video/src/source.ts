/** @layout Demo: code-to-video — the snippet this demo types out as its own source */

export const SNIPPET = `import { loadWorldMap } from '@video/data';
import {
  defineScene, marker, progress, route,
  timeline, video, worldLayer,
} from '@video/renderer';

const cues = timeline({
  map: 1, push: 4.4, route: 5.6, plate: 9.4,
});
const ROUTE = [
  [-0.13, 51.51], // London
  [2.35, 48.86], // Paris
  [8.54, 47.38], // Zurich
  [12.5, 41.9], // Rome
];
export default defineScene({
  data: { world: () => loadWorldMap() },
  build: ({ world }) => video({
    name: 'london-to-rome',
    markers: cues,
    duration: cues.end(1.2),
    camera: [
      [0, [-30, 15, 55, 70, 0.04]],
      ['push', [-30, 15, 55, 70, 0.04]],
      ['plate', [-12, 36, 24, 58, 0.14]],
    ],
    render: [
      worldLayer(world, { grid: false }),
      route(ROUTE, {
        progress: progress('route', 3.4),
        head: true,
      }),
      marker(ROUTE[0], 'London', {
        at: 'route', enter: 'pop',
      }),
    ],
  }),
});
`;
