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
export const SERIF = '"Instrument Serif", "Noto Sans", serif';
export const MONO = '"Noto Sans Mono", monospace';
export const SANS = '"Noto Sans", "Noto Sans KR", sans-serif';

export const PAPER = '#f5f0e6';
export const LEAD = '#cfc9bd';
export const AMBER = '#ffb703';
export const HOT = '#ff6a3d';
export const MUTED = '#9a9da6';
export const INK = '#05060a';

export const cues = timeline({ intro: 0, title: 0.8, sweep: 5.2, top: 21.0, outro: 25.2 });
export const END = cues.end(4.4);

const RADIUS_OPEN = 450;
const RADIUS_END = 480;
const SWING = 3.0;
const TURN_LINEAR = 0.6;
const PUSH_LINEAR = 0.5;
const OPEN: LonLat = [118, 6];
const SWEEP: LonLat = [246, 2];
const SWING_END: LonLat = [147.6, 30];
const TAIL = END - cues.top - SWING;
const SWEEP_SPEED = ((SWEEP[0] - OPEN[0]) / cues.top) * TURN_LINEAR;
const SWING_LINEAR = (SWEEP_SPEED * SWING) / (SWEEP[0] - SWING_END[0]);
const DRIFT: LonLat = [
  SWING_END[0] - (SWEEP_SPEED * TAIL) / 2,
  SWING_END[1] + (((SWING_END[1] - SWEEP[1]) * SWING_LINEAR) / SWING) * (TAIL / 2),
];

export interface Shot {
  reel: QuakeReel;
  lon: number;
  lat: number;
  sunLon: number;
  sunLat: number;
  date: Date;
  seen: number;
}

function turn(k: number, linear: number): number {
  const t = clamp01(k);
  return (1 - linear) * smoothstep(t) + linear * t;
}

function tailEase(t: number): number {
  return 1 - (1 - clamp01((t - cues.top - SWING) / TAIL)) ** 2;
}

function centreFor(t: number): LonLat {
  if (t <= cues.top) {
    const k = turn(t / cues.top, TURN_LINEAR);
    return [lerp(OPEN[0], SWEEP[0], k), lerp(OPEN[1], SWEEP[1], k)];
  }
  if (t <= cues.top + SWING) {
    const m = turn((t - cues.top) / SWING, SWING_LINEAR);
    return [lerp(SWEEP[0], SWING_END[0], m), lerp(SWEEP[1], SWING_END[1], m)];
  }
  const tail = tailEase(t);
  return [lerp(SWING_END[0], DRIFT[0], tail), lerp(SWING_END[1], DRIFT[1], tail)];
}

export function radiusAt(t: number): number {
  return lerp(RADIUS_OPEN, RADIUS_END, turn(t / END, PUSH_LINEAR));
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
