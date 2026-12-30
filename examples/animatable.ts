/** @layout Example: progress, keys, spring, and mix tracks driven by timeline markers */

import {
  circle,
  keys,
  linear,
  mix,
  progress,
  spring,
  text,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Animatable values';
export const summary =
  'progress(), keys(), spring(), and mix() drive layer properties from timeline markers.';

const cues = timeline({ intro: 0, settle: 1.2, exit: 3.2 });
const center = keys<[number, number]>([
  [0, [420, 270]],
  ['settle', [480, 270]],
  ['exit', [760, 270]],
]);
const radius = keys<number>([
  ['intro', 70],
  ['settle', 170],
  [2.6, 110],
]);
const fill = mix('#58d5ff', '#ffcf5c', progress('intro', 2, linear));
const ring = mix(90, 125, spring('intro', { stiffness: 180, damping: 12 }));
const labelSize = mix(22, 32, progress('intro', 1.5));
const labelColor = mix('#8fa7c7', '#f4f7ff', progress('intro', 1.5));

export default video({
  name: 'animatable',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.8),
  render: [
    (f) => f.clear(),
    circle(center, radius, { fill }),
    circle([480, 270], ring, { stroke: '#58d5ff', width: 4, alpha: 0.5 }),
    text('progress · keys · spring · mix', {
      x: 480,
      y: 470,
      size: labelSize,
      align: 'center',
      color: labelColor,
    }),
  ],
});
