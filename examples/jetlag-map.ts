/** @layout Example: Jet Lag-style region fills, great-circle arcs, and focusOn camera with label stagger */

import {
  drawRegionFill,
  focusOn,
  type Frame,
  type GeoJSONFeatureCollection,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Jet Lag map motion';
export const summary =
  'Animated team region fills, great-circle route arcs, and a focusOn camera push with staggered place labels.';

const cues = timeline({ open: 0, push: 0.4, regions: 1.4, labels: 1.6, outro: 4.2 });
const PARIS: [number, number] = [2.3522, 48.8566];
const NEW_YORK: [number, number] = [-74.006, 40.7128];
const ROUTE: [number, number][] = [PARIS, NEW_YORK];
const STOPS: [string, [number, number]][] = [
  ['Louvre', [2.3376, 48.8606]],
  ['Notre-Dame', [2.3499, 48.853]],
  ['Arc de Triomphe', [2.295, 48.8738]],
];

const FOCUS = focusOn({
  at: 'push',
  markers: cues,
  target: PARIS,
  overview: { west: -100, south: 30, east: 20, north: 60 },
  padding: 0.12,
  zoom: 520,
  duration: 1.1,
  labels: STOPS.map(([, at]) => at),
});

const REGIONS: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { team: 'red' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [2.2, 48.8],
            [2.42, 48.8],
            [2.42, 48.92],
            [2.2, 48.92],
            [2.2, 48.8],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { team: 'blue' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [2.42, 48.78],
            [2.6, 48.78],
            [2.6, 48.9],
            [2.42, 48.9],
            [2.42, 48.78],
          ],
        ],
      },
    },
  ],
};

function drawLabels(f: Frame): void {
  STOPS.forEach(([name], index) => {
    const reveal = FOCUS.labels[index]!;
    const alpha = reveal.alpha(f.time);
    if (alpha <= 0) {
      return;
    }
    f.withAlpha(alpha, () => {
      f.placeLabel(f.screen(reveal.at), { primary: name });
    });
  });
}

export default video({
  name: 'jetlag-map',
  width: 1280,
  height: 720,
  markers: cues,
  duration: cues.end(0.8),
  camera: FOCUS.keys,
  render: [
    (f) => f.clear('#0b1a2a'),
    (f) => f.grid({ step: 0.1, labels: false }),
    (f) =>
      drawRegionFill(f, REGIONS, {
        progress: f.tween('regions', 1.4),
        colours: { red: '#ff4d5a', blue: '#3d8bff' },
        stagger: 0.35,
        outline: true,
      }),
    (f) =>
      f.route(ROUTE, {
        curve: 'greatCircle',
        progress: f.tween('push', 1.6),
        width: 4,
        color: '#ffcf5c',
        head: true,
      }),
    ['labels', 'outro', drawLabels],
  ],
});
