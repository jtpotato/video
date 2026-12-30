/** @layout Example: gradients, glow, vignette, grain, backdrop, blend, mask, wipe/blur transitions */

import {
  backdrop,
  blend,
  circle,
  glow,
  gradient,
  grain,
  group,
  mask,
  rect,
  text,
  timeline,
  transitionPresets,
  video,
  vignette,
} from '@video/renderer';

export const title = 'Effects and transitions';
export const summary =
  'Gradients, glow, vignette, grain, backdrop blur, blend modes, masks, and wipe/blur transitions.';

const cues = timeline({ intro: 0, cards: 0.4, wipe: 1.4, blur: 2.2, dim: 3.0, outro: 3.9 });

export default video({
  name: 'effects',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.7),
  render: [
    (f) => f.clear(),
    gradient({
      type: 'linear',
      angle: 120,
      stops: [
        [0, '#0b1020'],
        [0.55, '#132a4a'],
        [1, '#2a1745'],
      ],
    }),
    circle([210, 300], 130, { fill: '#1c3d63' }),
    circle([760, 250], 150, { fill: '#3a1e52' }),
    rect([420, 190, 220, 220], { fill: '#1a2b47', stroke: '#3c527c', width: 2 }),
    glow(
      text('Glow', {
        x: 480,
        y: 160,
        size: 76,
        align: 'center',
        weight: 700,
        color: '#f4f7ff',
      }),
      { color: '#58d5ff', blur: 28, strength: 0.95, at: 'intro', enter: 'fade' },
    ),
    group(
      { at: 'cards', until: 'outro', stagger: 0.12, exit: 'fade' },
      [0, 1, 2].map((index) =>
        rect([130 + index * 240, 395, 200, 70], {
          fill: ['#58d5ff', '#ffcf5c', '#ff6b8b'][index]!,
          enter: transitionPresets.wipeRight,
        }),
      ),
    ),
    mask(circle([480, 300], 110, { fill: '#ffcf5c' }), {
      shape: 'radial',
      radius: 0.42,
      inner: 0.45,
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
    text('wipe · mask · blend', {
      x: 480,
      y: 90,
      size: 34,
      align: 'center',
      color: '#cfe6ff',
      at: 'blur',
      enter: { type: 'blur', duration: 0.7, blur: 16 },
      exit: 'fade',
    }),
    backdrop({
      blur: 16,
      tintAlpha: 0.35,
      at: 'dim',
      enter: 'fade',
      exit: 'fade',
    }),
    text('Backdrop blur', {
      x: 480,
      y: 280,
      size: 64,
      align: 'center',
      weight: 700,
      at: ['dim', 0.25],
      enter: 'rise',
      until: 'outro',
      exit: 'fade',
    }),
    vignette({ at: 'intro', enter: 'fade', alpha: 0.55 }),
    grain({ intensity: 0.16, size: 1.5, fps: 12 }),
  ],
});
