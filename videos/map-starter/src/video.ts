/** @layout Reference VideoSpec: world map, camera track, route, markers */

import { loadWorldMap } from '@video/data';
import { timeline, video } from '@video/renderer';

const cues = timeline({
  intro: 0,
  zoomEurope: 2.4,
  drawRoute: 5.0,
  showCities: 7.4,
  outro: 10.2,
});

const { borders, countries } = await loadWorldMap();

const route: [number, number][] = [
  [-0.1276, 51.5072], // London
  [2.3522, 48.8566], // Paris
  [12.4964, 41.9028], // Rome
];
const cities: [string, [number, number], string][] = [
  ['London', route[0]!, '#58d5ff'],
  ['Paris', route[1]!, '#ffcf5c'],
  ['Rome', route[2]!, '#ff6b8b'],
];
const highlighted = new Set(['826', '250', '380']); // UK, France, Italy

export default video({
  markers: cues,
  duration: 12,
  camera: [
    [0, [-170, -60, 170, 75, 0.04]],
    [cues.zoomEurope, [-15, 35, 25, 60, 0.12]],
    [cues.drawRoute + 0.8, [-6, 38, 18, 55, 0.15]],
  ],
  theme: {
    background: '#081122',
    water: '#0b1a33',
    land: '#1e3154',
    border: '#43618f',
    accent: '#58d5ff',
  },
  render: [
    (f) => {
      const { theme } = f;
      f.clear(theme.water);
      f.grid({ step: 15, alpha: 0.45, labels: true });
      f.geo(countries, {
        fill: theme.land,
        stroke: theme.border,
        width: 1.2,
        featureStyle: (feat) =>
          highlighted.has(String(feat.id))
            ? { fill: '#2c4d7a', alpha: 0.7 + 0.3 * f.tween('zoomEurope', 1) }
            : undefined,
      });
      f.geo(borders, { stroke: theme.border, width: 1.4, alpha: 0.8 });
    },
    [
      0.2,
      cues.zoomEurope + 0.6,
      (f) => {
        f.text('Maps that move with your story', 90, 110, {
          size: 68,
          align: 'left',
          weight: 700,
          outline: 8,
        });
        f.text('A custom @video/renderer demo', 94, 180, {
          size: 32,
          align: 'left',
          color: f.theme.muted,
        });
      },
      [0.8, 0.7],
    ],
    [
      'drawRoute',
      'outro',
      (f) => f.route(route, { progress: f.tween('drawRoute', 2.6), width: 7, head: true }),
      [0.4, 0.8],
    ],
    [
      cues.showCities - 0.1,
      'outro',
      (f) =>
        cities.forEach(([name, loc, color], i) =>
          f.marker(loc, name, {
            color,
            alpha: f.stagger(i, 'showCities', 0.5, 0.6),
            pulse: f.pulse(2, i / 3),
          }),
        ),
      [0.3, 0.8],
    ],
    [
      cues.drawRoute + 2.4,
      'outro',
      (f) =>
        f.callout(f.screen(route[1]!), 'Animated route + screen-space labels', {
          offset: [260, -180],
        }),
      [0.6, 0.8],
    ],
  ],
});
