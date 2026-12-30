/** @layout Example: gradient paints, glow, vignette, grain, backdrop, blend, mask, wipe/blur transitions */

import {
  backdrop,
  blend,
  circle,
  glow,
  gradient,
  group,
  line,
  mask,
  rect,
  text,
  timeline,
  transitionPresets,
  video,
} from '@video/renderer';

export const title = 'Effects and transitions';
export const summary =
  'Gradient paints, glow, vignette, grain, backdrop, blend modes, masks, and wipe/blur transitions.';

const cues = timeline({ intro: 0, route: 0.3, cards: 0.8, wipe: 1.5, blur: 2.2, outro: 3.4 });

export default video({
  name: 'effects',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.7),
  render: [
    (f) => f.clear(),
    backdrop({
      paint: gradient.linear(
        [0, 0],
        [960, 540],
        [
          [0, '#0b1020'],
          [0.55, '#132a4a'],
          [1, '#2a1745'],
        ],
      ),
      grain: { amount: 0.16, seed: 11 },
      vignette: { strength: 0.5 },
    }),
    gradient({
      type: 'radial',
      center: [480, 300],
      radius: 340,
      stops: [
        [0, 'rgba(88, 213, 255, 0.22)'],
        [1, 'rgba(88, 213, 255, 0)'],
      ],
      at: 'intro',
      enter: 'fade',
    }),
    circle([210, 320], 120, { fill: '#1c3d63' }),
    circle([760, 250], 140, { fill: '#3a1e52' }),
    glow(
      line([240, 360], [720, 280], {
        stroke: gradient.linear(
          [240, 0],
          [720, 0],
          [
            [0, '#58d5ff'],
            [1, '#ff6b8b'],
          ],
        ),
        width: 18,
      }),
      { tint: '#58d5ff', blur: 26, strength: 0.9, at: 'route', enter: 'fade' },
    ),
    mask(circle([480, 300], 96, { fill: '#ffcf5c' }), {
      shape: 'circle',
      center: [480, 300],
      radius: 104,
      feather: 26,
      at: 'route',
      enter: transitionPresets.blur,
    }),
    mask(
      rect([620, 350, 220, 110], {
        fill: gradient.radial([730, 405], 110, [
          [0, '#58d5ff'],
          [1, '#3a1e52'],
        ]),
      }),
      { shape: 'rect', rect: [630, 360, 200, 90], cornerRadius: 12, at: 'cards', enter: 'fade' },
    ),
    mask(rect([620, 200, 180, 140], { fill: '#1a2b47', stroke: '#3c527c', width: 2 }), {
      shape: 'rect',
      rect: [620, 200, 180, 140],
      cornerRadius: 18,
      feather: 10,
      at: 'cards',
      enter: 'fade',
    }),
    blend(
      rect([520, 200, 180, 180], {
        fill: '#58d5ff',
        stroke: '#f4f7ff',
        width: 2,
        at: 'wipe',
        enter: { type: 'wipe', direction: 'down', duration: 0.7 },
        until: 'outro',
      }),
      'screen',
    ),
    group(
      { at: 'cards', until: 'outro', stagger: 0.12, exit: 'fade' },
      [0, 1, 2].map((index) =>
        rect([130 + index * 240, 410, 200, 64], {
          fill: ['#58d5ff', '#ffcf5c', '#ff6b8b'][index]!,
          enter: transitionPresets.wipeRight,
        }),
      ),
    ),
    text('wipe · mask · blend', {
      x: 480,
      y: 96,
      size: 34,
      align: 'center',
      color: gradient.linear(
        [360, 0],
        [600, 0],
        [
          [0, '#cfe6ff'],
          [1, '#ffcf5c'],
        ],
      ),
      at: 'blur',
      enter: { type: 'blur', duration: 0.7, blur: 16 },
      exit: 'fade',
    }),
    text('Effects', {
      x: 480,
      y: 140,
      size: 78,
      align: 'center',
      weight: 700,
      color: '#f4f7ff',
      at: 'intro',
      enter: 'rise',
      until: 'blur',
      exit: 'fade',
    }),
  ],
});
