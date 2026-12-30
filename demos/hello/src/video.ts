/** @layout Demo: hello — minimal data-free scene with a title, orbit ring, and animated circle */

import { type Frame, timeline, video } from '@video/renderer';

const cues = timeline({ intro: 0, orbit: 0.6, outro: 5.2 });

const CENTER: [number, number] = [960, 780];
const TITLE = 'Hello from @video/renderer';
const SUBTITLE = 'A @video/renderer demo';

function drawTitle(f: Frame): void {
  f.text(TITLE, 960, 430, { size: 96, align: 'center', weight: 700, outline: 8 });
  f.text(SUBTITLE, 960, 520, { size: 40, align: 'center', color: f.theme.muted });
}

function drawOrbitRing(f: Frame): void {
  f.ellipse(CENTER, [210, 110], { stroke: f.theme.border, width: 3, alpha: 0.7 });
}

function drawOrbit(f: Frame): void {
  const angle = f.tween('orbit', 4.4) * Math.PI * 2;
  const point: [number, number] = [
    CENTER[0] + Math.cos(angle) * 210,
    CENTER[1] + Math.sin(angle) * 110,
  ];
  f.circle(CENTER, 56 + 10 * Math.sin(angle * 2), { fill: f.theme.accent, alpha: 0.25 });
  f.line(CENTER, point, { stroke: f.theme.accent, width: 3, alpha: 0.6 });
  f.circle(point, 28, f.theme.accent);
}

export default video({
  name: 'hello',
  width: 1920,
  height: 1080,
  duration: cues.end(0.8),
  markers: cues,
  theme: {
    background: '#081122',
    accent: '#58d5ff',
    foreground: '#f4f7ff',
    muted: '#8fa7c7',
    border: '#43618f',
  },
  render: [
    (f) => f.clear(),
    (f) => drawOrbitRing(f),
    ['intro', 'outro', (f) => drawTitle(f), [0.8, 0.8]],
    ['orbit', 'outro', (f) => drawOrbit(f), [0.6, 0.8]],
  ],
});
