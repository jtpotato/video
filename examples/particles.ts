/** @layout Example: seeded particle bursts and expanding map ripple rings */

import { loadWorldMap } from '@video/data';
import {
  defineScene,
  type Layer,
  particles,
  ripples,
  text,
  timeline,
  video,
  worldLayer,
} from '@video/renderer';

export const title = 'Particles and ripples';
export const summary =
  'A seeded gravity burst and ambient motes over a world map with staggered ripple rings on cities.';

const cues = timeline({ intro: 0, ripples: 0.4, west: 0.9, burst: 1.1, outro: 3.8 });

const RINGS = [
  {
    at: [139.6917, 35.6895] as [number, number],
    start: 'ripples' as const,
    radius: 150,
    color: '#58d5ff',
  },
  {
    at: [106.8456, -6.2088] as [number, number],
    start: 'west' as const,
    radius: 190,
    color: '#ffcf5c',
  },
  {
    at: [151.2093, -33.8688] as [number, number],
    start: 'burst' as const,
    radius: 170,
    color: '#ff6b8b',
  },
];

type World = Awaited<ReturnType<typeof loadWorldMap>>;

function motesLayer(): Layer {
  return particles({
    emit: 'drift',
    count: 70,
    seed: 5,
    speed: [5, 18],
    size: [0.8, 2.2],
    colors: ['#8fa7c7', '#f4f7ff'],
  });
}

function tokyoLayers(): Layer[] {
  return [
    ripples(RINGS, { rings: 3, duration: 1.8, width: 3, maxAlpha: 0.85, glow: 12 }),
    particles({
      emit: 'burst',
      count: 90,
      seed: 11,
      origin: { geo: [139.6917, 35.6895] },
      speed: [120, 420],
      gravity: 220,
      drag: 1.4,
      life: [0.9, 2.2],
      size: [1.2, 4],
      colors: ['#58d5ff', '#ffcf5c', '#ff6b8b'],
      glow: 8,
      at: 'burst',
      until: 'outro',
      exit: 'fade',
    }),
  ];
}

function jakartaLayer(): Layer {
  return particles({
    emit: 'burst',
    count: 50,
    seed: 23,
    origin: { geo: [106.8456, -6.2088] },
    speed: [90, 300],
    gravity: 180,
    drag: 1.8,
    life: [0.8, 1.8],
    size: [1, 3.2],
    colors: ['#ffcf5c', '#f4f7ff'],
    shape: 'square',
    at: 'west',
    until: 'outro',
    exit: 'fade',
  });
}

function titleLayer(): Layer {
  return text('Seismic pulse', {
    x: 480,
    y: 82,
    size: 38,
    align: 'center',
    weight: 700,
    color: '#f4f7ff',
    at: 'ripples',
    until: 'outro',
    enter: 'rise',
    exit: 'fade',
  });
}

function sceneLayers(world: World): Layer[] {
  return [
    (f) => f.clear(f.theme.water),
    worldLayer(world, { grid: { labels: false } }),
    motesLayer(),
    ...tokyoLayers(),
    jakartaLayer(),
    titleLayer(),
  ];
}

export default defineScene({
  name: 'particles',
  data: { world: () => loadWorldMap() },
  build: ({ world }) =>
    video({
      name: 'particles',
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
        [0, [82, -30, 172, 48, 0.1]],
        ['burst', [90, -26, 164, 44, 0.14]],
      ],
      render: sceneLayers(world),
    }),
});
