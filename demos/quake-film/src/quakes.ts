/** @layout Earthquake beats: when each quake strikes, how far its ripple spreads, and its depth tone */

import type { EarthquakeRow } from '@video/data';

export type Rgb = readonly [number, number, number];

export interface Beat {
  row: EarthquakeRow;
  born: number;
  size: number;
  reach: number;
  life: number;
  tone: Rgb;
  seconds: number;
}

export interface QuakeReel {
  beats: Beat[];
  first: number;
  last: number;
  top: Beat[];
}

const TONE_SHALLOW = [255, 178, 74] as const;
const TONE_MID = [255, 124, 62] as const;
const TONE_DEEP = [138, 172, 255] as const;
const TOP_COUNT = 4;
const TOP_MAGNITUDE = 6;

export function depthTone(depthKm: number): Rgb {
  if (depthKm < 70) {
    return TONE_SHALLOW;
  }
  return depthKm < 300 ? TONE_MID : TONE_DEEP;
}

function secondsOf(row: EarthquakeRow): number {
  return Date.parse(row.time) / 1000;
}

function beatFor(row: EarthquakeRow, born: number): Beat {
  const lift = Math.max(0, row.mag - 4.5);
  return {
    row,
    born,
    size: 1.25 + lift * 1.35,
    reach: 1.15 + lift * 1.6,
    life: 0.95 + lift * 0.38,
    tone: depthTone(row.depthKm),
    seconds: secondsOf(row),
  };
}

export function buildReel(rows: readonly EarthquakeRow[], from: number, to: number): QuakeReel {
  const sorted = rows.slice().sort((a, b) => secondsOf(a) - secondsOf(b));
  const first = sorted.length > 0 ? secondsOf(sorted[0]!) : 0;
  const last = sorted.length > 0 ? secondsOf(sorted[sorted.length - 1]!) : 1;
  const span = Math.max(0.001, last - first);
  const sweep = to - from;
  const beats = sorted.map((row) => beatFor(row, from + ((secondsOf(row) - first) / span) * sweep));
  const top = beats
    .filter((beat) => beat.row.mag >= TOP_MAGNITUDE)
    .sort((a, b) => b.row.mag - a.row.mag || a.seconds - b.seconds)
    .slice(0, TOP_COUNT);
  return { beats, first, last, top };
}

export function dateAt(reel: QuakeReel, at: number, from: number, to: number): Date {
  const k = Math.max(0, Math.min(1, (at - from) / (to - from)));
  return new Date((reel.first + k * (reel.last - reel.first)) * 1000);
}

export function dayAt(reel: QuakeReel, at: number, from: number, to: number): number {
  return Math.floor((dateAt(reel, at, from, to).getTime() / 1000 - reel.first) / 86400) + 1;
}
