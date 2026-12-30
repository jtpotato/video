/** @layout Example: cameraTrack, fit, focus, and follow camera helpers */

import {
  cameraTrack,
  fit,
  focus,
  follow,
  type Frame,
  pointAlongRoute,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Camera helpers';
export const summary = 'cameraTrack, fit, and focus frame a map while follow() drives an inset.';

const cues = timeline({ intro: 0, region: 1.2, close: 2.2, outro: 3.8 });
const ROUTE: [number, number][] = [
  [151.21, -33.87],
  [150.5, -33.5],
  [149.7, -33.0],
  [148.9, -32.6],
];
const SYDNEY: [number, number] = [151.21, -33.87];
const INSET = { x: 640, y: 350, width: 280, height: 150 };

function drawInset(f: Frame): void {
  const camera = follow(ROUTE, {
    progress: (frame) => frame.tween('intro', cues.close - cues.intro),
    span: 0.6,
    lookAhead: 0.14,
    lead: 0.5,
    padding: 0.12,
    viewport: INSET,
  })(f);
  f.ctx.save();
  f.ctx.beginPath();
  f.ctx.rect(INSET.x, INSET.y, INSET.width, INSET.height);
  f.ctx.clip();
  f.ctx.translate(INSET.x, INSET.y);
  const inset = f.child(f.ctx, camera, INSET);
  inset.rect([0, 0, INSET.width, INSET.height], { fill: f.theme.background });
  inset.grid({ step: 1, labels: false });
  inset.route(ROUTE, { progress: f.tween('intro', 2.6), width: 3, head: true });
  const at = pointAlongRoute(ROUTE, f.tween('intro', 2.6));
  inset.marker(at, { location: at, color: '#ffcf5c', radius: 9 });
  f.ctx.restore();
  f.rect([INSET.x, INSET.y, INSET.width, INSET.height], { stroke: f.theme.border, width: 2 });
}

export default video({
  name: 'camera',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.8),
  camera: cameraTrack([
    ['intro', fit([112, -44, 154, -10, 0.14])],
    ['region', fit([150, -34.6, 152.6, -33.2], 0.16)],
    ['close', focus(SYDNEY, 0.9, { padding: 0.12 })],
    ['outro', focus(SYDNEY, [0.6, 0.45], { padding: 0.1, rotation: 0.05 })],
  ]),
  render: [
    (f) => f.clear(f.theme.water),
    (f) => f.grid({ step: 2, labels: false }),
    (f) => f.route(ROUTE, { progress: f.tween('intro', 2.6), width: 4, head: true }),
    (f) => f.marker(SYDNEY, 'Sydney', { color: '#58d5ff', pulse: f.pulse(2) }),
    (f) => drawInset(f),
    (f) =>
      f.text('fit · focus · cameraTrack · follow', 480, 60, {
        size: 30,
        align: 'center',
        weight: 600,
        color: f.theme.foreground,
      }),
  ],
});
