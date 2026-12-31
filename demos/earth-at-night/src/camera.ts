/** @layout Photographic push camera for earth-at-night: a long lens closing on the lit hemisphere */

import {
  clamp01,
  easeInOutCubic,
  type Frame,
  lerp,
  type LonLat,
  type PhotoCamera,
  photograph,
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
  focal: number;
  lens: PhotoCamera;
  radius: number;
}

function ease(time: number, from: number, to: number): number {
  return easeInOutCubic(clamp01((time - from) / (to - from)));
}

function unitVector([lon, lat]: LonLat): Vec3 {
  const phi = lat * DEG;
  const lambda = lon * DEG;
  return [Math.cos(phi) * Math.sin(lambda), Math.sin(phi), Math.cos(phi) * Math.cos(lambda)];
}

function aim(cues: EarthCues, time: number): { center: LonLat; held: number } {
  const drift = ease(time, cues.intro, cues.orbit);
  const orbit = ease(time, cues.orbit, cues.push);
  const push = ease(time, cues.push, cues.card);
  const held = clamp01((time - cues.card) / (cues.end - cues.card));
  const lon = lerp(lerp(lerp(26, 46, drift), 118, orbit), 127, push) + held * 3.4;
  const lat = lerp(lerp(lerp(12, 16, drift), 26, orbit), 31, push) + held * 1.1;
  return { center: [lon, lat], held };
}

function focalAt(cues: EarthCues, time: number): number {
  const drift = ease(time, cues.intro, cues.orbit);
  const orbit = ease(time, cues.orbit, cues.push);
  const push = ease(time, cues.push, cues.card);
  return lerp(lerp(lerp(START_FOCAL, ORBIT_FOCAL, drift), ORBIT_FOCAL, orbit), PUSH_FOCAL, push);
}

function shotAt(f: Frame, cues: EarthCues): PushShot {
  const { center } = aim(cues, f.time);
  const push = ease(f.time, cues.push, cues.card);
  const distance = lerp(START_DISTANCE, END_DISTANCE, push);
  const focal = focalAt(cues, f.time);
  const dir = unitVector(center);
  const eye: Vec3 = [dir[0] * distance, dir[1] * distance, dir[2] * distance];
  const lens = photograph({
    eye,
    target: dir,
    focal,
    sensorHeight: SENSOR_HEIGHT,
    stop: STOP,
    focus: distance - 1,
  });
  const radius = (f.height * lens.focal) / (lens.sensorHeight * distance);
  const framing = ease(f.time, cues.push, cues.card);
  return {
    center,
    tilt: lerp(18, 8, framing),
    x: lerp(1084, 1128, framing),
    y: lerp(545, 558, framing),
    distance,
    focal,
    lens,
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
