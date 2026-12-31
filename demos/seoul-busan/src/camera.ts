/** @layout Seoul–Busan camera: 90 mm lens framing where focus distance sets the zoom, cubic-bezier moved */

import {
  type Camera,
  lerp,
  type LonLat,
  lonLatToWorld,
  photograph,
  photoMapCamera,
  type Vec2,
  worldToScreen,
} from '@video/renderer';

import { CAMERA_EASE, ramp } from './ease.ts';
import { cues, pointAt, type Trip } from './trip.ts';

export const VIEWPORT = { width: 1920, height: 1080 };

const LENS = { focal: 90, sensorHeight: 24 } as const;
const TANGENT = LENS.sensorHeight / 2 / LENS.focal;

const SPANS = { open: 3.92, wide: 3.62, roam: 1.94, arrive: 1.24, hold: 0.9 } as const;
const ANCHORS = {
  open: [1236, 552] as Vec2,
  roam: [952, 524] as Vec2,
  arrive: [1214, 552] as Vec2,
};

function cameraRamp(time: number, start: number, duration: number): number {
  return ramp(time, start, duration, CAMERA_EASE);
}

function mixPoint(a: Vec2, b: Vec2, t: number): Vec2 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
}

function spanAt(time: number): number {
  const open = lerp(SPANS.open, SPANS.wide, cameraRamp(time, 0, cues.push));
  const follow = lerp(open, SPANS.roam, cameraRamp(time, cues.push, 2.8));
  const settle = lerp(follow, SPANS.arrive, cameraRamp(time, cues.arrive - 1.6, 3));
  return lerp(
    settle,
    SPANS.hold,
    cameraRamp(time, cues.arrive + 1.4, cues.outro - cues.arrive + 1.1),
  );
}

function anchorAt(time: number): Vec2 {
  const roam = mixPoint(ANCHORS.open, ANCHORS.roam, cameraRamp(time, cues.push, 2.6));
  return mixPoint(roam, ANCHORS.arrive, cameraRamp(time, cues.arrive - 1.6, 3));
}

function centerAt(time: number, trip: Trip): LonLat {
  const follow = pointAt(trip, time);
  const blend = cameraRamp(time, cues.push, 2.4);
  return [lerp(trip.mid[0], follow[0], blend), lerp(trip.mid[1], follow[1], blend)];
}

function lensFraming(center: LonLat, span: number): Camera {
  const [tx, ty] = lonLatToWorld(center);
  const [, north] = lonLatToWorld([center[0], center[1] + span / 2]);
  const [, south] = lonLatToWorld([center[0], center[1] - span / 2]);
  const focus = Math.max(1e-6, south - north) / (2 * TANGENT);
  const lens = photograph({
    eye: [tx, ty - focus * 0.4, focus],
    target: [tx, ty, 0],
    ...LENS,
    focus,
  });
  return photoMapCamera(lens, VIEWPORT);
}

export function cameraAt(time: number, trip: Trip): Camera {
  const center = centerAt(time, trip);
  const camera = lensFraming(center, spanAt(time));
  const anchor = anchorAt(time);
  const screen = worldToScreen(lonLatToWorld(center), camera, VIEWPORT);
  return {
    ...camera,
    x: camera.x - (anchor[0] - screen[0]) / camera.zoom,
    y: camera.y - (anchor[1] - screen[1]) / camera.zoom,
  };
}
