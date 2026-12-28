/** @layout One-scene train arrival at ByeollaeByeolgaram station on a local OSM map */

import { type Frame, loadImage, type Vec2, video } from '@video/renderer';

import timeline from '../timeline.json';
import basemap from './data/basemap.json';
import { line4Full } from './data/line4-full.ts';
import { buramsanStation, line4 } from './data/line4.ts';

const avatar = await loadImage(new URL('../assets/joels-notes.jpg', import.meta.url)).catch(
  (error: unknown) => {
    console.warn(
      `Avatar image not loaded, falling back to the plain pin: ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  },
);

const koreanLabel = '별내별가람';
const latinLabel = 'ByeollaeByeolgaram';
const line4Blue = '#00A4E3';
const ink = '#1c2430';
const paper = '#f4f2ec';
const codeStyle = {
  fill: '#ffffff',
  stroke: '#c9c4b8',
  lineWidth: 1.5,
  color: ink,
  fontWeight: 600,
};

function drawArrivalLabel(f: Frame, at: Vec2, alpha: number): void {
  const korean = {
    fontSize: 46,
    weight: 800,
    fontFamily: '"Noto Sans KR", sans-serif',
    color: f.theme.foreground,
    alpha,
  };
  const latin = {
    fontSize: 24,
    weight: 500,
    fontFamily: f.theme.fontSans,
    color: f.theme.muted,
    letterSpacing: 2.6,
    alpha,
  };
  const padX = 28;
  const padY = 18;
  const gap = 8;
  const width =
    Math.max(f.measureText(koreanLabel, korean), f.measureText(latinLabel, latin)) + padX * 2;
  const height = korean.fontSize + gap + latin.fontSize + padY * 2;
  const cx = at[0];
  const cy = at[1] - 178;
  f.plate(
    [cx - width / 2, cy - height / 2, width, height],
    {
      radius: 16,
      alpha,
      shadowColor: 'rgba(28, 36, 48, 0.18)',
      shadowBlur: 16,
      shadowOffsetY: 5,
    },
    () => {
      f.text(koreanLabel, cx, cy - (latin.fontSize + gap) / 2, korean);
      f.text(latinLabel, cx, cy + (korean.fontSize + gap) / 2, latin);
    },
  );
}

function drawBasemap(f: Frame): void {
  f.clear(f.theme.background);
  f.osm(basemap, { variant: 'light' });
}

function drawLine4(f: Frame): void {
  f.track(line4Full, {
    color: line4Blue,
    width: 12,
    casing: { color: '#ffffff', width: 18 },
  });
  f.station(buramsanStation, 'Buramsan', {
    code: '409',
    radius: 9,
    color: line4Blue,
    fill: '#ffffff',
    dotColor: ink,
    ringWidth: 3.5,
    alpha: 0.9,
    labelOffset: [0, 40],
    labelStyle: {
      fontSize: 20,
      color: f.theme.muted,
      strokeColor: paper,
      strokeWidth: 4,
    },
    codeStyle,
  });
}

function drawArrival(f: Frame): void {
  const at = f.arrival(line4, {
    start: 'trainApproach',
    duration: timeline.trainArrives - timeline.trainApproach,
    from: 0.58,
    code: '408',
    track: false,
    pin: {
      metres: 160,
      color: '#d98a2b',
      ring: '#ffffff',
      ringWidth: 5,
      glow: false,
      shadow: { color: 'rgba(28, 36, 48, 0.22)', blur: 16, offsetY: 5 },
      image: avatar,
    },
    station: {
      radius: 14,
      color: line4Blue,
      fill: '#ffffff',
      dotColor: ink,
      ringWidth: 4,
      codeStyle,
    },
  });
  drawArrivalLabel(f, at, f.fade(timeline.trainArrives - 0.35, undefined, 0.6));
}

export default video({
  name: 'buramsan',
  duration: 9.5,
  markers: timeline,
  theme: {
    background: paper,
    water: '#d8e4ec',
    land: paper,
    border: '#c9c4b8',
    foreground: ink,
    muted: '#6f7680',
    accent: line4Blue,
    grid: '#e2ded4',
    plate: '#ffffff',
    plateBorder: 'rgba(28, 36, 48, 0.14)',
  },
  camera: [
    [0, [127.072, 37.662, 127.125, 37.683, 0.05]],
    [timeline.trainArrives, [127.098, 37.663, 127.124, 37.675, 0.1]],
  ],
  render: [
    drawBasemap,
    (f) => {
      drawLine4(f);
      drawArrival(f);
    },
  ],
});
