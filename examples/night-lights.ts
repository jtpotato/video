/** @layout Example: Earth at night with additive city-light sprites and a solar terminator */

import { loadWorldMap } from '@video/data';
import {
  defineScene,
  type ElementLayer,
  globe,
  type GlobePoint,
  gradient,
  keys,
  lights,
  type LonLat,
  rect,
  terminator,
  text,
  timeline,
  video,
  vignette,
} from '@video/renderer';
import type { WorldMapData } from '@video/renderer';

export const title = 'Earth at night';
export const summary =
  'Dark orthographic globe with additive city-light sprites that glow on the night side and dim in daylight, under the live solar terminator.';

const cues = timeline({ intro: 0, spin: 0.3, lights: 0.9, captions: 1.4, outro: 6.6 });

const DATE = '2026-12-30T00:00:00Z';
const VIEW = { center: [10, 24] as LonLat, tilt: 12, radius: 178, x: 585, y: 278 };
const ROTATION = keys<number>([
  ['spin', -6],
  ['outro', 26],
]);
const DAY_NIGHT = { at: DATE, speed: 3600, dayAlpha: 0.04, nightAlpha: 1, softness: 9 };

const THEME = {
  background: '#02040a',
  foreground: '#eaf1ff',
  muted: '#8296b8',
  accent: '#ffb65c',
  water: '#050b16',
  land: '#0d1a2e',
  border: '#22375a',
  grid: '#15243c',
  fontSize: { label: 20 },
};

function city(lon: number, lat: number, weight: number, label?: string): GlobePoint {
  return {
    at: [lon, lat],
    weight,
    label,
    color: '#ffe4b8',
    radius: 1.5,
    glow: { radius: 11 + weight * 5, intensity: 0.9, color: '#ffb65c' },
  };
}

const CITIES: readonly GlobePoint[] = [
  city(-0.13, 51.51, 3, 'London'),
  city(2.35, 48.86, 2.5),
  city(13.4, 52.52, 2),
  city(-3.7, 40.42, 1.8),
  city(12.5, 41.9, 1.6),
  city(37.62, 55.75, 2.4),
  city(29.01, 41.01, 2.2),
  city(30.52, 50.45, 1.2),
  city(18.07, 59.33, 1),
  city(21.01, 52.23, 1.3),
  city(23.73, 37.98, 1.1),
  city(-9.14, 38.72, 1),
  city(4.9, 52.37, 1.4),
  city(2.17, 41.39, 1.3),
  city(31.24, 30.04, 2.4, 'Cairo'),
  city(3.38, 6.52, 2.1, 'Lagos'),
  city(28.05, -26.2, 1.6),
  city(36.82, -1.29, 1.2),
  city(-7.59, 33.57, 1),
  city(38.75, 9.03, 1),
  city(-0.19, 5.6, 1),
  city(3.06, 36.75, 0.9),
  city(15.27, -4.44, 1.1),
  city(13.23, -8.84, 0.9),
  city(55.27, 25.2, 2.2),
  city(46.72, 24.71, 1.5),
  city(51.39, 35.69, 1.9),
  city(44.37, 33.31, 1.1),
  city(34.78, 32.08, 1.1),
  city(72.88, 19.08, 2.6, 'Mumbai'),
  city(77.21, 28.61, 2.8),
  city(67.01, 24.86, 1.5),
  city(90.41, 23.81, 1.6),
  city(100.5, 13.75, 1.8),
  city(116.4, 39.9, 2.6),
  city(121.47, 31.23, 2.8),
  city(139.69, 35.69, 3),
  city(126.98, 37.57, 2.2),
  city(103.82, 1.35, 1.8),
  city(106.85, -6.21, 1.8),
  city(120.98, 14.6, 1.5),
  city(114.17, 22.32, 1.8),
  city(135.5, 34.69, 1.5),
  city(-46.63, -23.55, 1.8),
  city(-43.17, -22.91, 1.2),
  city(-74.0, 40.71, 2.4),
];

function backdropLayers(): ElementLayer[] {
  return [
    vignette({ strength: 0.55, at: 'intro' }),
    gradient({
      type: 'radial',
      center: [VIEW.x, VIEW.y],
      radius: 330,
      stops: [
        [0, 'rgba(32, 96, 208, 0.16)'],
        [1, 'rgba(2, 4, 10, 0)'],
      ],
      at: 'intro',
      enter: 'fade',
    }),
  ];
}

function nightLayers(world: WorldMapData): ElementLayer[] {
  return [
    globe({
      world,
      ...VIEW,
      rotation: ROTATION,
      at: 'intro',
      enter: { type: 'pop', duration: 0.7 },
      sphere: '#04070f',
      land: '#0c1729',
      borders: '#1c2d49',
      grid: '#101c31',
      glow: '#1e5fd0',
    }),
    terminator({
      at: DATE,
      speed: 3600,
      ...VIEW,
      rotation: ROTATION,
      softness: 10,
      night: 'rgba(1, 3, 9, 0.8)',
      line: 'rgba(110, 150, 220, 0.35)',
    }),
    lights({
      ...VIEW,
      rotation: ROTATION,
      points: CITIES,
      dayNight: DAY_NIGHT,
      labels: true,
      at: 'lights',
      enter: { type: 'fade', duration: 0.9 },
    }),
  ];
}

function captions(): ElementLayer[] {
  return [
    rect([56, 214, 46, 4], {
      fill: '#ffb65c',
      at: 'captions',
      enter: { type: 'wipe', direction: 'right', duration: 0.6 },
      until: 'outro',
      exit: { type: 'fade', duration: 0.5 },
    }),
    text('Earth at night', {
      x: 56,
      y: 286,
      size: 58,
      weight: 700,
      align: 'left',
      at: 'intro',
      until: 'outro',
      enter: { type: 'rise', duration: 0.7 },
      exit: { type: 'fade', duration: 0.5 },
    }),
    text('City light on the night side · 30 Dec 2026, 00:00 UTC', {
      x: 56,
      y: 326,
      size: 17,
      color: '#8fa3c8',
      align: 'left',
      at: 'captions',
      until: 'outro',
      enter: 'fade',
      exit: { type: 'fade', duration: 0.5 },
    }),
  ];
}

export default defineScene({
  name: 'night-lights',
  data: { world: () => loadWorldMap() },
  build: ({ world }) =>
    video({
      name: 'night-lights',
      width: 960,
      height: 540,
      markers: cues,
      duration: cues.end(0.6),
      theme: THEME,
      render: [(f) => f.clear(), ...backdropLayers(), ...nightLayers(world), ...captions()],
    }),
});
