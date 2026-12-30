/** @layout Seoul–Busan camera: country framing easing into a route follow */

import {
  type Camera,
  cameraForSpan,
  clamp01,
  lerp,
  type LonLat,
  lonLatToWorld,
  smoothstep,
  type Vec2,
  worldToScreen,
} from '@video/renderer';

import { cues, pointAt, type Trip } from './trip.ts';

export const VIEWPORT = { width: 1920, height: 1080 };

const WIDE_SPAN = 3.55;
const ROAM_SPAN = 1.92;
const SETTLE_SPAN = 1.2;
const LON_PER_LAT = 2.24;

const ANCHORS = {
  open: [1228, 546] as Vec2,
  roam: [884, 540] as Vec2,
  arrive: [1234, 552] as Vec2,
};

function ramp(time: number, start: number, duration: number): number {
  return smoothstep(clamp01((time - start) / duration));
}

function mixPoint(a: Vec2, b: Vec2, t: number): Vec2 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
}

function spanAt(time: number): number {
  const open = lerp(WIDE_SPAN * 1.06, WIDE_SPAN, ramp(time, 0, cues.push));
  const roam = lerp(open, ROAM_SPAN, ramp(time, cues.push, 3));
  return lerp(roam, SETTLE_SPAN, ramp(time, cues.arrive - 1.6, 2.8));
}

function anchorAt(time: number): Vec2 {
  const roam = mixPoint(ANCHORS.open, ANCHORS.roam, ramp(time, cues.push, 2.6));
  return mixPoint(roam, ANCHORS.arrive, ramp(time, cues.arrive - 1.6, 2.8));
}

function centerAt(time: number, trip: Trip): LonLat {
  const follow = pointAt(trip, time);
  const blend = ramp(time, cues.push, 2.4);
  return [lerp(trip.mid[0], follow[0], blend), lerp(trip.mid[1], follow[1], blend)];
}

export function cameraAt(time: number, trip: Trip): Camera {
  const center = centerAt(time, trip);
  const span = spanAt(time);
  const camera = cameraForSpan(center, [span * LON_PER_LAT, span], VIEWPORT);
  const anchor = anchorAt(time);
  const screen = worldToScreen(lonLatToWorld(center), camera, VIEWPORT);
  return {
    ...camera,
    x: camera.x - (anchor[0] - screen[0]) / camera.zoom,
    y: camera.y - (anchor[1] - screen[1]) / camera.zoom,
  };
}
