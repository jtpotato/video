/** @layout Quake film: shared timeline, frame geometry, palette, and per-frame shot state */

import {
  clamp01,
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
const RADIUS_END = 480;
const SWING = 3.0;
const DRIFT_LON = 141;
const DRIFT_LAT = 32.5;

export const SERIF = '"Instrument Serif", "Noto Sans", serif';
export const MONO = '"Noto Sans Mono", monospace';
export const SANS = '"Noto Sans", "Noto Sans KR", sans-serif';

export const PAPER = '#f5f0e6';
export const LEAD = '#cfc9bd';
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

function tailProgress(t: number): number {
  return clamp01((t - cues.top - SWING) / (END - cues.top - SWING));
}

function centreFor(t: number): LonLat {
  if (t <= cues.top) {
    const k = smoothstep(clamp01(t / cues.top));
    return [lerp(118, 246, k), lerp(6, 2, k)];
  }
  if (t <= cues.top + SWING) {
    const m = smoothstep(clamp01((t - cues.top) / SWING));
    return [lerp(246, 147.6, m), lerp(2, 30, m)];
  }
  const tail = tailProgress(t);
  return [lerp(147.6, DRIFT_LON, tail), lerp(30, DRIFT_LAT, tail)];
}

export function radiusAt(t: number): number {
  if (t <= cues.top) {
    return lerp(RADIUS_OPEN, RADIUS_SWEEP, smoothstep(clamp01(t / cues.top)));
  }
  if (t <= cues.top + SWING) {
    return lerp(RADIUS_SWEEP, RADIUS_OUTRO, smoothstep(clamp01((t - cues.top) / SWING)));
  }
  return lerp(RADIUS_OUTRO, RADIUS_END, tailProgress(t));
}

function sunOffset(t: number): number {
  const k = clamp01((t - cues.sweep) / (cues.top - cues.sweep));
  if (t <= cues.top) {
    return lerp(34, 25, k);
  }
  return lerp(25, 28, smoothstep(clamp01((t - cues.top) / SWING)));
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
