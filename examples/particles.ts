/** @layout Example: seeded particle field, fountain sparks, and pulsing ripples */

import { circle, particles, ripples, text, timeline, video } from '@video/renderer';

export const title = 'Particles and ripples';
export const summary =
  'Seeded drifting particles, a gravity fountain, and glowing concentric ripples.';

const cues = timeline({ intro: 0, ripple: 0.4, burst: 0.9, outro: 3.6 });

export default video({
  name: 'particles',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.8),
  theme: { background: '#050915', accent: '#58d5ff' },
  render: [
    (f) => f.clear(),
    particles({
      count: 110,
      seed: 7,
      area: [0, 0, 960, 540],
      direction: 20,
      spread: 360,
      speed: [4, 18],
      size: [0.6, 1.9],
      opacity: [0.25, 0.85],
      color: ['#8fa7c7', '#f4f7ff', '#58d5ff'],
      twinkle: 1.3,
    }),
    ripples({
      origin: [480, 270],
      radius: 230,
      rings: 4,
      period: 2.4,
      width: 3,
      color: '#58d5ff',
      glow: 14,
      at: 'ripple',
      until: 'outro',
      exit: 'fade',
    }),
    particles({
      count: 70,
      seed: 11,
      from: [480, 270],
      direction: -90,
      spread: 150,
      speed: [70, 250],
      gravity: 160,
      life: [1.1, 2.4],
      fade: 0.3,
      size: [1.4, 4.2],
      opacity: [0.5, 1],
      color: ['#58d5ff', '#ffcf5c', '#ff6b8b'],
      glow: 10,
      at: 'burst',
      until: 'outro',
      exit: 'fade',
    }),
    circle([480, 270], 22, {
      fill: '#050915',
      stroke: '#58d5ff',
      lineWidth: 4,
      shadowColor: '#58d5ff',
      shadowBlur: 24,
      at: 'ripple',
      enter: 'pop',
      until: 'outro',
      exit: 'scale',
    }),
    text('Particles · Ripples', {
      x: 480,
      y: 474,
      size: 30,
      align: 'center',
      color: '#9aa7c7',
      at: 'intro',
      until: 'outro',
      enter: 'rise',
      exit: 'fade',
    }),
  ],
});
