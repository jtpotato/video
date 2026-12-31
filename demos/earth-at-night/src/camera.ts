/** @layout Photographic push camera for earth-at-night: a long lens closing on the lit hemisphere */

import {
  clamp01,
  easeInOutCubic,
  type Frame,
  lerp,
  type LonLat,
  photograph,
  type PhotoLens,
  type Vec3,
} from '@video/renderer';

const DEG = Math.PI / 180;
const SENSOR_HEIGHT = 24;
const STOP = 4;
const START_FOCAL = 66.4;
const ORBIT_FOCAL = 69.3;
const PUSH_FOCAL = 34.8;
const START_DISTANCE = 6;
const END_DISTANCE = 2.8;

export interface EarthCues {
  intro: number;
  orbit: number;
  push: number;
  card: number;
  end: number;
}

export interface PushShot {
  center: LonLat;
  tilt: number;
  x: number;
  y: number;
  distance: number;
  radius: number;
}

export const PUSH_LENS: PhotoLens = {
  focal: PUSH_FOCAL,
  sensorHeight: SENSOR_HEIGHT,
  stop: STOP,
  focus: END_DISTANCE - 1,
};

interface Phases {
  drift: number;
  orbit: number;
  push: number;
  held: number;
}

function ease(time: number, from: number, to: number): number {
  return easeInOutCubic(clamp01((time - from) / (to - from)));
}

function phasesAt(time: number, cues: EarthCues): Phases {
  return {
    drift: ease(time, cues.intro, cues.orbit),
    orbit: ease(time, cues.orbit, cues.push),
    push: ease(time, cues.push, cues.card),
    held: clamp01((time - cues.card) / (cues.end - cues.card)),
  };
}

function unitVector([lon, lat]: LonLat): Vec3 {
  const phi = lat * DEG;
  const lambda = lon * DEG;
  return [Math.cos(phi) * Math.sin(lambda), Math.sin(phi), Math.cos(phi) * Math.cos(lambda)];
}

function aim(phases: Phases): LonLat {
  const { drift, orbit, push, held } = phases;
  const lon = lerp(lerp(lerp(26, 46, drift), 118, orbit), 127, push) + held * 3.4;
  const lat = lerp(lerp(lerp(12, 16, drift), 26, orbit), 31, push) + held * 1.1;
  return [lon, lat];
}

function focalOf(phases: Phases): number {
  return lerp(lerp(START_FOCAL, ORBIT_FOCAL, phases.drift), PUSH_FOCAL, phases.push);
}

function shotAt(f: Frame, cues: EarthCues): PushShot {
  const phases = phasesAt(f.time, cues);
  const center = aim(phases);
  const distance = lerp(START_DISTANCE, END_DISTANCE, phases.push);
  const direction = unitVector(center);
  const eye: Vec3 = [direction[0] * distance, direction[1] * distance, direction[2] * distance];
  const lens = photograph({
    eye,
    target: direction,
    focal: focalOf(phases),
    sensorHeight: SENSOR_HEIGHT,
    stop: STOP,
    focus: distance - 1,
  });
  const radius = (f.height * lens.focal) / (lens.sensorHeight * distance);
  return {
    center,
    tilt: lerp(18, 8, phases.push),
    x: lerp(1084, 1128, phases.push),
    y: lerp(545, 558, phases.push),
    distance,
    radius,
  };
}

let cachedTime = Number.NaN;
let cachedHeight = 0;
let cachedShot: PushShot | undefined;

export function pushShot(f: Frame, cues: EarthCues): PushShot {
  if (cachedShot && cachedTime === f.time && cachedHeight === f.height) {
    return cachedShot;
  }
  cachedShot = shotAt(f, cues);
  cachedTime = f.time;
  cachedHeight = f.height;
  return cachedShot;
}
