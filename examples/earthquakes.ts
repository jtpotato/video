/** @layout Example: quake rows and quakePoints() drawn as magnitude-scaled ripples on the world map */

import { type EarthquakeRow, loadWorldMap, quakePoints } from '@video/data';
import { defineScene, type Frame, timeline, video, worldLayer } from '@video/renderer';

export const title = 'Earthquake ripples';
export const summary =
  'quakePoints() and time-sorted quake rows drive magnitude-scaled ripples over the bundled world map.';

const cues = timeline({ intro: 0, ripples: 0.5, outro: 3.4 });
const RIPPLE_LIFE = 1.5;

const QUAKES: EarthquakeRow[] = [
  {
    id: 'q1',
    time: '2026-12-02T08:14:00.000Z',
    lon: -178.6,
    lat: -20.4,
    depthKm: 560,
    mag: 6.4,
    place: 'Fiji region',
  },
  {
    id: 'q2',
    time: '2026-12-05T19:40:00.000Z',
    lon: 121.6,
    lat: -8.8,
    depthKm: 96,
    mag: 5.9,
    place: 'Flores Sea',
  },
  {
    id: 'q3',
    time: '2026-12-09T02:02:00.000Z',
    lon: -70.2,
    lat: -33.1,
    depthKm: 84,
    mag: 5.6,
    place: 'Central Chile',
  },
  {
    id: 'q4',
    time: '2026-12-13T11:26:00.000Z',
    lon: -93.6,
    lat: 16.5,
    depthKm: 127,
    mag: 6.8,
    place: 'Chiapas, Mexico',
  },
  {
    id: 'q5',
    time: '2026-12-17T05:53:00.000Z',
    lon: 148.5,
    lat: 38.2,
    depthKm: 32,
    mag: 6.1,
    place: 'East of Honshu, Japan',
  },
  {
    id: 'q6',
    time: '2026-12-20T16:20:00.000Z',
    lon: -154.8,
    lat: 57.6,
    depthKm: 44,
    mag: 6.3,
    place: 'Alaska Peninsula',
  },
  {
    id: 'q7',
    time: '2026-12-24T22:08:00.000Z',
    lon: 123.7,
    lat: -48.9,
    depthKm: 10,
    mag: 5.9,
    place: 'Indian-Antarctic Ridge',
  },
  {
    id: 'q8',
    time: '2026-12-28T09:31:00.000Z',
    lon: 147.6,
    lat: 44.0,
    depthKm: 80,
    mag: 7.1,
    place: 'East of Hokkaido, Japan',
  },
];

const POINTS = quakePoints(QUAKES);

function depthColor(depthKm: number): string {
  if (depthKm < 70) {
    return '#ff6b3d';
  }
  return depthKm < 300 ? '#ffc857' : '#4fb7ff';
}

function drawRipple(f: Frame, quake: EarthquakeRow, at: [number, number], age: number): void {
  const k = age / RIPPLE_LIFE;
  const reach = 12 + (quake.mag - 4.5) * 9;
  const radius = 3 + (1 - (1 - k) ** 3) * reach;
  const color = depthColor(quake.depthKm);
  f.circle(at, radius, { stroke: color, lineWidth: 2, alpha: (1 - k) ** 2 });
  f.circle(at, 1.6 + (quake.mag - 4.5) * 1.1, {
    fill: color,
    alpha: Math.min(1, age / 0.2),
  });
}

function drawRipples(f: Frame): void {
  QUAKES.forEach((quake, index) => {
    const age = f.time - (cues.ripples + index * 0.24);
    const at = f.screen(POINTS[index]!);
    if (age >= 0 && age <= RIPPLE_LIFE) {
      drawRipple(f, quake, at, age);
    }
  });
}

export default defineScene({
  name: 'earthquakes',
  data: { world: () => loadWorldMap() },
  build: ({ world }) =>
    video({
      name: 'earthquakes',
      width: 960,
      height: 540,
      markers: cues,
      duration: cues.end(0.8),
      theme: {
        background: '#050b16',
        water: '#07152b',
        land: '#13253c',
        border: '#2a456b',
        accent: '#ff7a45',
        foreground: '#f2f6ff',
        muted: '#8299bd',
      },
      camera: [[0, [-170, -60, 170, 75, 0.04]]],
      render: [
        (f) => f.clear(f.theme.water),
        worldLayer(world, { grid: { labels: false } }),
        ['ripples', drawRipples],
        (f) =>
          f.text('M4.5+ · last month', 40, 54, {
            size: 22,
            align: 'left',
            color: f.theme.muted,
          }),
        [
          'intro',
          'outro',
          (f) => f.text('Earthquake ripples', 480, 108, { size: 44, align: 'center', weight: 700 }),
          [0.4, 0.4],
        ],
      ],
    }),
});
