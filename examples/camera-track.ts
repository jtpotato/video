/** @layout Example: cameraTrack, fit, and focus framing a scene */

import { cameraTrack, fit, focus, timeline, video } from '@video/renderer';

export const title = 'Camera track';
export const summary = 'cameraTrack sequences fit() bounds and focus() views on named markers.';

const cues = timeline({ intro: 0, region: 1.0, city: 1.9, outro: 3.4 });
const SYDNEY: [number, number] = [151.21, -33.87];

export default video({
  name: 'camera-track',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.8),
  camera: cameraTrack([
    ['intro', fit([112, -44, 154, -10, 0.14])],
    ['region', fit([150.2, -34.4, 152.2, -33.4], 0.16)],
    ['city', focus(SYDNEY, 0.5, { padding: 0.1 })],
    ['outro', focus(SYDNEY, [0.32, 0.24], { rotation: 0.06 })],
  ]),
  render: [
    (f) => f.clear(f.theme.water),
    (f) => f.grid({ step: 2, labels: false }),
    (f) => f.marker(SYDNEY, 'Sydney', { color: '#58d5ff', pulse: f.pulse(2) }),
    (f) =>
      f.text('fit → focus → cameraTrack', 480, 60, {
        size: 30,
        align: 'center',
        weight: 600,
        color: f.theme.foreground,
      }),
  ],
});
