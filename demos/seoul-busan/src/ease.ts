/** @layout Seoul–Busan easing: the cubic-bezier camera curve and a clamped ramp shared by camera and type */

import { clamp01, easeOutCubic, type Easing } from '@video/renderer';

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

export const CAMERA_EASE = cubicBezier(0.62, 0.02, 0.24, 1);

export function ramp(
  time: number,
  start: number,
  duration: number,
  ease: Easing = easeOutCubic,
): number {
  return ease(clamp01((time - start) / duration));
}
