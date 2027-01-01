/** @layout Demo: code-to-video — the snippet this demo types out as its own source */
import { printDesign } from '@video/renderer';

export const SNIPPET = `import { loadWorldMap } from '@video/data';
import {
  defineScene, filmLook, photograph,
  photoMapCamera, marker, progress,
  route, timeline, video, worldLayer,
} from '@video/renderer';
const cues = timeline({
  map: 0.2, push: 5.1, route: 7.0,
  plate: 9.5, outro: 12.4,
});
const lens = photograph({
  eye: [2116, 1421, 1956],
  target: [2116, 1421, 0], focal: 90,
  sensorHeight: 24, stop: 4, focus: 1956,
});
const view = { width: 868, height: 796 };
const cam = (k: number) => photoMapCamera(
  { ...lens, focus: lens.focus / k }, view,
);
const ROUTE: [number, number][] = [
  [-0.13, 51.51], // London
  [2.35, 48.86], // Paris
  [8.54, 47.38], // Zurich
  [12.5, 41.9], // Rome
];
const loadWorld = () =>
  loadWorldMap({ resolution: '50m' });
export default defineScene({
  data: { world: loadWorld },
  build: ({ world }) => video({
      design: printDesign,
    name: 'code-to-video',
    markers: cues,
    duration: cues.end(4.0),
    look: filmLook({
      grain: 0.024, halationIntensity: 0.05,
      vignette: 0.16, printWarmth: 0.12,
    }),
    camera: [
      [0, [-30, 15, 55, 70, 0.04]],
      ['push', [-30, 15, 55, 70, 0.04]],
      ['plate', cam(0.985)],
      ['outro', cam(1)],
      [16.4, cam(1.04)],
    ],
    render: [
      worldLayer(world, { grid: false }),
      route(ROUTE, { width: 4, head: true,
        progress: progress('route', 3) }),
      marker(ROUTE[0]!, 'London'),
    ],
  }),
});
`;
