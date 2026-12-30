/** @layout Example: named timeline markers with relative offsets */

import { timeline, video } from '@video/renderer';

export const title = 'Timeline markers';
export const summary =
  'timeline() declares named cues with relative offsets for layers, camera, and tweens.';

const cues = timeline({
  intro: 0,
  arrive: ['intro', 1.1],
  hold: ['arrive', 1.4],
  outro: ['hold', 0.9],
});
const ROUTE: [number, number][] = [
  [0, 51],
  [10, 48],
];

export default video({
  name: 'markers',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.7),
  camera: [
    [0, [-10, 35, 30, 60, 0.2]],
    ['arrive', [0, 45, 12, 54, 0.2]],
    ['hold', [4, 46, 12, 52, 0.2]],
  ],
  render: [
    (f) => f.clear(f.theme.water),
    (f) => f.grid({ step: 10, labels: false }),
    (f) =>
      f.route(ROUTE, {
        progress: f.tween('intro', cues.arrive - cues.intro),
        width: 4,
        head: true,
      }),
    (f) => f.marker([0, 51], 'Start', { color: '#58d5ff' }),
    (f) => f.marker([10, 48], 'Stop', { color: '#ffcf5c', alpha: f.tween('arrive', 0.6) }),
    (f) =>
      f.text(`arrive ${cues.arrive.toFixed(1)}s · hold ${cues.hold.toFixed(1)}s`, 480, 470, {
        size: 24,
        align: 'center',
        color: f.theme.muted,
      }),
    [
      'arrive',
      'outro',
      (f) => f.text('Arrived', 480, 120, { size: 56, align: 'center', weight: 700 }),
      [0.3, 0.3],
    ],
  ],
});
