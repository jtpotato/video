/** @layout Example: primitive layers, groups, and enter/exit transitions */

import { circle, group, rect, text, timeline, video } from '@video/renderer';

export const title = 'Layers and transitions';
export const summary = 'Primitive layers grouped with staggered enter/exit transitions.';

const cues = timeline({ intro: 0, cards: 0.3, outro: 3.2 });
const SWATCHES = [
  { x: 120, color: '#58d5ff' },
  { x: 360, color: '#ffcf5c' },
  { x: 600, color: '#ff6b8b' },
];

export default video({
  name: 'layers',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.8),
  render: [
    (f) => f.clear(),
    (f) => f.circle([480, 270], 230, { stroke: f.theme.border, width: 2, alpha: 0.6 }),
    group(
      {
        at: 'cards',
        until: 'outro',
        stagger: 0.25,
        enter: { type: 'rise', duration: 0.5, distance: 60 },
        exit: { type: 'fade', duration: 0.4 },
      },
      SWATCHES.map(({ x, color }) => rect([x, 210, 200, 120], { fill: color })),
    ),
    text('Layers', {
      x: 480,
      y: 120,
      size: 64,
      align: 'center',
      weight: 700,
      at: 'intro',
      until: 'outro',
      enter: 'fade',
      exit: 'fade',
    }),
    circle([480, 270], 70, {
      fill: '#0b1020',
      at: 'cards',
      enter: 'pop',
      until: 'outro',
      exit: 'scale',
    }),
    text('group · stagger · enter/exit', {
      x: 480,
      y: 470,
      size: 26,
      align: 'center',
      color: '#9aa7c7',
      at: 'cards',
      enter: 'rise',
    }),
  ],
});
