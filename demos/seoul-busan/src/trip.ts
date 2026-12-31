/** @layout Seoul–Busan journey: KTX path, stop fractions, and progress timing */

import {
  clamp01,
  greatCircleDistanceMetres,
  type LonLat,
  pointAlongRoute,
  timeline,
} from '@video/renderer';

export const cues = timeline({
  title: 0.5,
  rule: 1.05,
  trace: 1.7,
  push: 3.4,
  titleOut: 3.8,
  readout: 4.2,
  arrive: 13.5,
  finale: 14.05,
  outro: 17.4,
});

export interface StopSpec {
  key: string;
  label: string;
  korean: string;
  latin: string;
  call: boolean;
  at: LonLat;
}

export const STOP_SPECS: readonly StopSpec[] = [
  {
    key: 'seoul',
    label: 'SEOUL',
    korean: '서울',
    latin: 'SEOUL',
    call: false,
    at: [126.97116, 37.55377],
  },
  {
    key: 'daejeon',
    label: 'DAEJEON',
    korean: '대전',
    latin: 'DAEJEON',
    call: true,
    at: [127.43611, 36.33054],
  },
  {
    key: 'dongdaegu',
    label: 'DAEGU',
    korean: '동대구',
    latin: 'DONGDAEGU',
    call: true,
    at: [128.63003, 35.87993],
  },
  {
    key: 'busan',
    label: 'BUSAN',
    korean: '부산',
    latin: 'BUSAN',
    call: false,
    at: [129.04196, 35.1138],
  },
];

export interface TripStop extends StopSpec {
  fraction: number;
  time: number;
}

export interface Trip {
  path: LonLat[];
  km: number;
  mid: LonLat;
  stops: TripStop[];
}

const TRAVEL = { start: cues.trace, end: cues.arrive };
const SCHEDULE_MINUTES = 135;
const PACE = 0.363;

export function tripProgress(time: number): number {
  const u = clamp01((time - TRAVEL.start) / (TRAVEL.end - TRAVEL.start));
  return 0.5 - 0.5 * Math.cos(Math.PI * u);
}

export function clockMinutes(progress: number): number {
  return SCHEDULE_MINUTES * (progress + (PACE / (2 * Math.PI)) * Math.sin(2 * Math.PI * progress));
}

export function speedKmh(trip: Trip, progress: number): number {
  const average = (trip.km * 60) / SCHEDULE_MINUTES;
  return average / (1 + PACE * Math.cos(2 * Math.PI * progress));
}

export function pointAt(trip: Trip, time: number): LonLat {
  return pointAlongRoute(trip.path, tripProgress(time));
}

function progressTime(fraction: number): number {
  const u = Math.acos(1 - 2 * fraction) / Math.PI;
  return TRAVEL.start + u * (TRAVEL.end - TRAVEL.start);
}

function cumulativeKm(path: LonLat[]): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i += 1) {
    out.push(out[i - 1]! + greatCircleDistanceMetres(path[i - 1]!, path[i]!) / 1000);
  }
  return out;
}

function nearestIndex(path: LonLat[], at: LonLat): number {
  let best = 0;
  let distance = Infinity;
  path.forEach(([lon, lat], index) => {
    const d = (lon - at[0]) ** 2 + (lat - at[1]) ** 2;
    if (d < distance) {
      distance = d;
      best = index;
    }
  });
  return best;
}

function boundsCenter(path: LonLat[]): LonLat {
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const [lon, lat] of path) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return [(west + east) / 2, (south + north) / 2];
}

export function createTrip(path: LonLat[]): Trip {
  const marks = cumulativeKm(path);
  const km = marks[marks.length - 1]!;
  const stops = STOP_SPECS.map((spec) => {
    const fraction = marks[nearestIndex(path, spec.at)]! / km;
    return { ...spec, fraction, time: progressTime(fraction) };
  });
  return { path, km, mid: boundsCenter(path), stops };
}

export function tripSummary(trip: Trip): string {
  return `${Math.round(trip.km)} km · 2 h 15 min`;
}
