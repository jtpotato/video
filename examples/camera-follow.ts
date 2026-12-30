/** @layout Example: follow camera tracking a moving marker along a route */

import { follow, pointAlongRoute, timeline, video } from '@video/renderer';

export const title = 'Follow camera';
export const summary = 'follow() tracks a route with look-ahead while the route draws.';

const cues = timeline({ ride: 0, arrive: 2.8, outro: 3.8 });
const ROUTE: [number, number][] = [
  [151.21, -33.87],
  [150.9, -33.6],
  [150.3, -33.2],
  [149.9, -32.9],
];
export default video({
  name: 'camera-follow',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.8),
  camera: follow(ROUTE, {
    progress: (f) => f.tween('ride', cues.arrive - cues.ride),
    span: 0.5,
    lookAhead: 0.14,
    lead: 0.5,
    padding: 0.12,
  }),
  render: [
    (f) => f.clear(f.theme.water),
    (f) => f.grid({ step: 1, labels: false }),
    (f) => f.route(ROUTE, { progress: f.tween('ride', 2.6), width: 5, head: true }),
    (f) => {
      const at = pointAlongRoute(ROUTE, f.tween('ride', 2.6));
      f.marker(at, { location: at, color: '#ffcf5c', radius: 16, pulse: f.pulse(1.6) });
    },
    (f) =>
      f.text('follow · look-ahead', 480, 60, {
        size: 30,
        align: 'center',
        weight: 600,
        color: f.theme.foreground,
      }),
  ],
});
