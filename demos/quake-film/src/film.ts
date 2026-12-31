/** @layout Quake film: shared timeline, frame geometry, palette, and per-frame shot state */

import {
  clamp01,
  easeInOutCubic,
  type Frame,
  type GlobeView,
  lerp,
  type LonLat,
  resolveGlobeView,
  smoothstep,
  subsolarPoint,
  timeline,
} from '@video/renderer';

import { dateAt, type QuakeReel } from './quakes.ts';

export const W = 1920;
export const H = 1080;
export const FPS = 30;
export const CX = 960;
export const CY = 548;
export const ROLL = -13;
export const MARGIN = 96;
const RADIUS_OPEN = 450;
const RADIUS_SWEEP = 470;
const RADIUS_OUTRO = 474;
const SWING = 2.6;

export const SERIF = '"Instrument Serif", "Noto Sans", serif';
export const MONO = '"Noto Sans Mono", monospace';
export const SANS = '"Noto Sans", "Noto Sans KR", sans-serif';

export const PAPER = '#f5f0e6';
export const AMBER = '#ffb703';
export const HOT = '#ff6a3d';
export const MUTED = '#9a9da6';
export const INK = '#05060a';

export const cues = timeline({ intro: 0, title: 1.1, sweep: 5.2, top: 21.0, outro: 25.2 });
export const END = cues.end(4.4);

export interface Shot {
  reel: QuakeReel;
  lon: number;
  lat: number;
  sunLon: number;
  sunLat: number;
  date: Date;
  seen: number;
}

function centreFor(t: number): LonLat {
  if (t <= cues.top) {
    const k = smoothstep(clamp01(t / cues.top));
    return [lerp(118, 246, k), lerp(6, 2, k)];
  }
  const m = easeInOutCubic(clamp01((t - cues.top) / SWING));
  return [lerp(246, 147.6, m), lerp(2, 30, m)];
}

export function radiusAt(t: number): number {
  if (t <= cues.top) {
    return lerp(RADIUS_OPEN, RADIUS_SWEEP, smoothstep(clamp01(t / cues.top)));
  }
  return lerp(RADIUS_SWEEP, RADIUS_OUTRO, easeInOutCubic(clamp01((t - cues.top) / SWING)));
}

function sunOffset(t: number): number {
  const k = clamp01((t - cues.sweep) / (cues.top - cues.sweep));
  return t <= cues.top ? lerp(34, 25, k) : lerp(25, 28, clamp01((t - cues.top) / 2.6));
}

function seenAt(reel: QuakeReel, t: number): number {
  let seen = 0;
  for (const beat of reel.beats) {
    if (beat.born <= t) {
      seen++;
    }
  }
  return seen;
}

export function shotAt(reel: QuakeReel, t: number): Shot {
  const date = dateAt(reel, t, cues.sweep, cues.top);
  const [lon, lat] = centreFor(t);
  return {
    reel,
    lon,
    lat,
    sunLon: lon + sunOffset(t),
    sunLat: subsolarPoint(date)[1],
    date,
    seen: seenAt(reel, t),
  };
}

export function viewOf(f: Frame, shot: Shot): GlobeView {
  return resolveGlobeView(f, {
    center: [shot.lon, shot.lat],
    radius: radiusAt(f.time),
    x: CX,
    y: CY,
    tilt: ROLL,
  });
}

export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
