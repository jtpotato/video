/** @layout Point-cloud scene element built on the renderer dot-cloud primitive */

import { clamp01 } from '@video/renderer';
import type { Frame } from '@video/renderer';

import { at } from './helpers';

export interface CloudOptions {
  label: string;
  color: string;
  x: number;
  y: number;
  show: number;
  seed: number;
  radius?: number;
}

/** Draw a coloured cloud of dots with its label underneath. */
export function drawCloud(f: Frame, options: CloudOptions): void {
  const visible = clamp01(options.show);
  if (visible <= 0) {
    return;
  }
  const radius = options.radius ?? 200;
  const [cx, cy] = at(options.x, options.y);
  f.dots({
    center: [cx, cy],
    radius,
    count: 96,
    seed: options.seed,
    color: options.color,
    size: 4.5 * (0.5 + 0.5 * visible),
    alpha: visible,
  });
  f.text(options.label, cx, cy + radius + 52, {
    size: 56,
    color: options.color,
    alpha: visible,
  });
}
