/** @layout Example: world map, route, markers, and callout over bundled world-atlas data */

import { loadWorldMap } from '@video/data';
import { defineScene, type Frame, timeline, video, worldLayer } from '@video/renderer';

export const title = 'World map layers';
export const summary =
  'worldLayer over bundled world-atlas data with a route, markers, and a callout.';

const cues = timeline({ intro: 0, route: 0.6, cities: 1.4, callout: 2.4, outro: 4.0 });
const ROUTE: [number, number][] = [
  [-0.1276, 51.5072],
  [2.3522, 48.8566],
  [12.4964, 41.9028],
];
const CITIES: [string, [number, number], string][] = [
  ['London', ROUTE[0]!, '#58d5ff'],
  ['Paris', ROUTE[1]!, '#ffcf5c'],
  ['Rome', ROUTE[2]!, '#ff6b8b'],
];

function drawCities(f: Frame): void {
  CITIES.forEach(([name, at, color], index) => {
    f.marker(at, name, {
      color,
      alpha: f.stagger(index, 'cities', 0.35, 0.6),
      pulse: f.pulse(2, index / 3),
    });
  });
}

export default defineScene({
  name: 'map-layers',
  data: { world: () => loadWorldMap() },
  build: ({ world }) =>
    video({
      name: 'map-layers',
      width: 960,
      height: 540,
      markers: cues,
      duration: cues.end(0.8),
      theme: {
        background: '#081122',
        water: '#0b1a33',
        land: '#1e3154',
        border: '#43618f',
        accent: '#58d5ff',
      },
      camera: [
        [0, [-170, -60, 170, 75, 0.04]],
        ['route', [-10, 36, 18, 56, 0.14]],
        ['cities', [-8, 38, 16, 54, 0.16]],
      ],
      render: [
        (f) => f.clear(f.theme.water),
        worldLayer(world, { grid: { labels: false } }),
        ['route', (f) => f.route(ROUTE, { progress: f.tween('route', 1.8), width: 4, head: true })],
        ['cities', 'outro', drawCities],
        [
          'callout',
          'outro',
          (f) => f.callout(f.screen(ROUTE[1]!), 'Paris', { offset: [150, -100], color: '#ffcf5c' }),
        ],
      ],
    }),
});
