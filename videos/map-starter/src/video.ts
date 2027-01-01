/** @layout Reference map scene: defineScene, world map, camera track, route, markers */

import { loadWorldMap } from '@video/data';
import {
  defineScene,
  type Frame,
  type GeoJSONFeature,
  resolveColour,
  scene,
  timeline,
  video,
} from '@video/renderer';

import { design } from './design.ts';

const cues = timeline({
  intro: 0,
  zoomEurope: 2.4,
  drawRoute: 5.0,
  showCities: 7.4,
  outro: 10.2,
});

const route: [number, number][] = [
  [-0.1276, 51.5072], // London
  [2.3522, 48.8566], // Paris
  [12.4964, 41.9028], // Rome
];
const cities: [string, [number, number], string][] = [
  ['London', route[0]!, resolveColour(design, 'line.accent')],
  ['Paris', route[1]!, resolveColour(design, 'line.city2')],
  ['Rome', route[2]!, resolveColour(design, 'line.city3')],
];
const highlighted = new Set(['826', '250', '380']); // UK, France, Italy

type World = Awaited<ReturnType<typeof loadWorldMap>>;

function worldDraw(countries: World['countries'], borders: World['borders']): (f: Frame) => void {
  const highlightFill = resolveColour(design, 'line.highlight');
  let highlightAlpha = 0.7;
  const highlightStyle = (feat: GeoJSONFeature) =>
    highlighted.has(String(feat.id)) ? { fill: highlightFill, alpha: highlightAlpha } : undefined;
  return (f) => {
    const { theme } = f;
    f.clear(theme.water);
    f.grid({ step: 15, alpha: 0.45, labels: true });
    const geo = design.components.geo!;
    highlightAlpha = 0.7 + 0.3 * f.tween('zoomEurope', 1);
    f.geo(countries, {
      fill: theme.land,
      stroke: theme.border,
      width: geo.borderWidth,
      featureStyle: highlightStyle,
      cacheKey: highlightAlpha,
    });
    f.geo(borders, { stroke: theme.border, width: geo.strokeWidth, alpha: 0.8 });
  };
}

function drawTitle(f: Frame): void {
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
}

function drawRoute(f: Frame): void {
  f.route(route, {
    progress: f.tween('drawRoute', 2.6),
    width: design.components.route!.width,
    head: true,
  });
}

function drawCities(f: Frame): void {
  cities.forEach(([name, loc, color], i) => {
    f.marker(loc, name, {
      color,
      alpha: f.stagger(i, 'showCities', 0.5, 0.6),
      pulse: f.pulse(2, i / 3),
    });
  });
}

function drawCallout(f: Frame): void {
  f.callout(f.screen(route[1]!), 'Animated route + screen-space labels', {
    offset: [260, -180],
  });
}

export default defineScene({
  name: 'map-starter',
  data: { world: () => loadWorldMap() },
  build: ({ world }) => {
    const { borders, countries } = world;
    const drawWorld = worldDraw(countries, borders);
    return video({
      markers: cues,
      duration: cues.end(1.8), // 10.2 + 1.8 = 12s, same visual duration
      camera: [
        [0, [-170, -60, 170, 75, 0.04]],
        ['zoomEurope', [-15, 35, 25, 60, 0.12]],
        [
          ['drawRoute', 0.8],
          [-6, 38, 18, 55, 0.15],
        ],
      ],
      design,
      render: [
        drawWorld,
        scene({ in: 0.2, out: 'zoomEurope', fadeIn: 0.8, fadeOut: 0.7 }, drawTitle),
        scene({ in: 'drawRoute', out: 'outro', fadeIn: 0.4, fadeOut: 0.8 }, drawRoute),
        scene({ in: cues.showCities - 0.1, out: 'outro', fadeIn: 0.3, fadeOut: 0.8 }, drawCities),
        scene({ in: cues.drawRoute + 2.4, out: 'outro', fadeIn: 0.6, fadeOut: 0.8 }, drawCallout),
      ],
    });
  },
});
