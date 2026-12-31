/** @layout Seoul–Busan camera: a 90 mm lens framing, a cubic-bezier focus pull, and a slow follow */

import {
  type Camera,
  clamp01,
  type Easing,
  lerp,
  type LonLat,
  lonLatToWorld,
  photograph,
  photoMapCamera,
  type Vec2,
  worldToScreen,
} from '@video/renderer';

import { cues, pointAt, type Trip } from './trip.ts';

export const VIEWPORT = { width: 1920, height: 1080 };

const LENS = { focal: 90, sensorHeight: 24, stop: 2.8 } as const;
const TANGENT = LENS.sensorHeight / 2 / LENS.focal;

const SPANS = { open: 3.92, wide: 3.62, roam: 1.94, arrive: 1.24, hold: 1.1 } as const;
const ANCHORS = {
  open: [1236, 552] as Vec2,
  roam: [952, 524] as Vec2,
  arrive: [1214, 552] as Vec2,
};

function cubicBezier(x1: number, y1: number, x2: number, y2: number): Easing {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number): number => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number): number => ((ay * t + by) * t + cy) * t;
  return (x) => {
    let low = 0;
    let high = 1;
    let t = x;
    for (let i = 0; i < 14; i += 1) {
      if (Math.abs(sampleX(t) - x) < 1e-4) {
        break;
      }
      if (sampleX(t) < x) {
        low = t;
      } else {
        high = t;
      }
      t = (low + high) / 2;
    }
    return sampleY(t);
  };
}

const CAMERA_EASE = cubicBezier(0.62, 0.02, 0.24, 1);

function ramp(time: number, start: number, duration: number): number {
  return CAMERA_EASE(clamp01((time - start) / duration));
}

function mixPoint(a: Vec2, b: Vec2, t: number): Vec2 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
}

function spanAt(time: number): number {
  const open = lerp(SPANS.open, SPANS.wide, ramp(time, 0, cues.push));
  const follow = lerp(open, SPANS.roam, ramp(time, cues.push, 2.8));
  const settle = lerp(follow, SPANS.arrive, ramp(time, cues.arrive - 1.6, 3));
  return lerp(settle, SPANS.hold, ramp(time, cues.arrive + 1.4, cues.outro - cues.arrive - 0.6));
}

function anchorAt(time: number): Vec2 {
  const roam = mixPoint(ANCHORS.open, ANCHORS.roam, ramp(time, cues.push, 2.6));
  return mixPoint(roam, ANCHORS.arrive, ramp(time, cues.arrive - 1.6, 3));
}

function centerAt(time: number, trip: Trip): LonLat {
  const follow = pointAt(trip, time);
  const blend = ramp(time, cues.push, 2.4);
  return [lerp(trip.mid[0], follow[0], blend), lerp(trip.mid[1], follow[1], blend)];
}

function focusFraming(center: LonLat, span: number): Camera {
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
  const camera = focusFraming(center, spanAt(time));
  const anchor = anchorAt(time);
  const screen = worldToScreen(lonLatToWorld(center), camera, VIEWPORT);
  return {
    ...camera,
    x: camera.x - (anchor[0] - screen[0]) / camera.zoom,
    y: camera.y - (anchor[1] - screen[1]) / camera.zoom,
  };
}
