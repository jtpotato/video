/** @layout Example: rotating orthographic globe with an arc and the solar terminator */

import { loadWorldMap } from '@video/data';
import {
  defineScene,
  type ElementLayer,
  globe,
  keys,
  type LonLat,
  progress,
  terminator,
  text,
  timeline,
  video,
} from '@video/renderer';
import type { WorldMapData } from '@video/renderer';

export const title = 'Globe and solar terminator';
export const summary =
  'Rotating orthographic globe with land, graticule, a great-circle arc, city markers, and the live day/night terminator.';

const cues = timeline({ intro: 0, spin: 0.2, arc: 0.8, outro: 4.8 });

const CITIES = [
  { at: [-0.13, 51.51] as LonLat, label: 'London', color: '#ffcf5c' },
  { at: [139.69, 35.69] as LonLat, label: 'Tokyo', color: '#ff6b8b' },
  { at: [-74.0, 40.71] as LonLat, label: 'New York', color: '#58d5ff' },
  { at: [151.21, -33.87] as LonLat, label: 'Sydney', color: '#8be9a8' },
];

const ARC = {
  from: CITIES[0]!.at,
  to: CITIES[1]!.at,
  color: '#ffcf5c',
  width: 2.8,
  progress: progress('arc', 1.8),
};

const ROTATION = keys<number>([
  ['spin', 0],
  ['outro', 62],
]);

const VIEW = { center: [-70, 14] as LonLat, tilt: 10, radius: 190, x: 480, y: 286 };

const THEME = {
  background: '#050a18',
  water: '#0d2444',
  land: '#23477a',
  border: '#4c76ae',
  grid: '#1d3357',
  accent: '#58d5ff',
};

function globeLayers(world: WorldMapData): ElementLayer[] {
  const rotation = ROTATION;
  return [
    globe({
      world,
      ...VIEW,
      rotation,
      at: 'intro',
      enter: { type: 'pop', duration: 0.6 },
      sphere: '#143a63',
      land: '#2b5a90',
      borders: '#5b86bd',
      arcs: [ARC],
      points: CITIES,
      labels: true,
    }),
    terminator({
      at: '2026-12-30T00:00:00Z',
      speed: 7200,
      ...VIEW,
      rotation,
      softness: 8,
      night: 'rgba(1, 5, 16, 0.76)',
      line: 'rgba(160, 200, 255, 0.55)',
    }),
  ];
}

function captions(): ElementLayer[] {
  return [
    text('Day & night', {
      x: 56,
      y: 74,
      size: 44,
      weight: 700,
      align: 'left',
      at: 'intro',
      until: 'outro',
      enter: { type: 'rise', duration: 0.6 },
      exit: { type: 'fade', duration: 0.4 },
    }),
    text('Solar terminator · 30 Dec 2026, 00:00 UTC', {
      x: 56,
      y: 110,
      size: 20,
      color: '#9aa7c7',
      align: 'left',
      at: 'arc',
      until: 'outro',
      enter: 'fade',
      exit: { type: 'fade', duration: 0.4 },
    }),
  ];
}

export default defineScene({
  name: 'globe',
  data: { world: () => loadWorldMap() },
  build: ({ world }) =>
    video({
      name: 'globe',
      width: 960,
      height: 540,
      markers: cues,
      duration: cues.end(0.6),
      theme: THEME,
      render: [(f) => f.clear(), ...globeLayers(world), ...captions()],
    }),
});
