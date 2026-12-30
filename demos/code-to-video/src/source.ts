/** @layout Demo: code-to-video — the snippet this demo types out as its own source */

export const SNIPPET = `import { loadWorldMap } from '@video/data';
import {
  defineScene, marker, plate, progress, route, timeline, video, worldLayer,
} from '@video/renderer';
const cues = timeline({ map: 1, push: 3.8, route: 8.4 });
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
    width: 1920,
    height: 1080,
    fps: 60,
    markers: cues,
    duration: cues.end(1.2),
    camera: [
      [0, [-30, 15, 55, 70, 0.04]],
      ['push', [-12, 36, 24, 58, 0.14]],
      ['route', [-6, 40, 18, 54, 0.18]],
    ],
    render: [
      worldLayer(world, { grid: { labels: false } }),
      route(ROUTE, { progress: progress('route', 4), head: true }),
      plate([96, 780, 560, 180], { at: 'route' }, (f) => {
        f.text('London to Rome', 144, 850, 58);
      }),
      marker(ROUTE[0], 'London', { at: 'route', enter: 'pop' }),
    ],
  }),
});
`;
