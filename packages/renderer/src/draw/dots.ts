/** @layout Deterministic seeded dot clouds for decorative scatter */

import type { Vec2 } from '../core/camera.ts';

/** Options for a deterministic cloud of dots scattered inside a circle. */
export interface DotCloudOptions {
  /** Cloud center in pixels. */
  center: Vec2;
  /** Cloud radius in pixels. */
  radius: number;
  /** Number of dots (default 64). */
  count?: number;
  /** Seed for the deterministic scatter (default 1). */
  seed?: number;
  /** Dot color (default `theme.foreground`). */
  color?: string;
  /** Base dot radius in pixels; each dot varies around it (default 4). */
  size?: number;
  /** Opacity multiplier for the whole cloud, 0..1 (default 1). */
  alpha?: number;
  /** Fraction of the radius left empty around the center, 0..1 (default 0.1). */
  hollow?: number;
}

/** One placed dot of a dot cloud. */
export interface DotPlacement {
  /** Offset from the cloud center in pixels. */
  dx: number;
  /** Offset from the cloud center in pixels. */
  dy: number;
  /** Dot radius in pixels. */
  radius: number;
  /** Relative opacity, 0..1. */
  alpha: number;
}

const FALLBACK_SEED = 1;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Compute a deterministic dot layout inside a circle (radial `sqrt` scatter).
 *
 * @param options Cloud center, radius, and scatter options.
 */
export function dotCloudPlacements(options: DotCloudOptions): DotPlacement[] {
  const count = Math.max(0, Math.floor(options.count ?? 64));
  const hollow = Math.min(1, Math.max(0, options.hollow ?? 0.1));
  const size = options.size ?? 4;
  const rand = mulberry32(options.seed ?? FALLBACK_SEED);
  const dots: DotPlacement[] = [];
  for (let index = 0; index < count; index += 1) {
    const angle = rand() * Math.PI * 2;
    const spread = options.radius * Math.sqrt(hollow + (1 - hollow) * rand());
    dots.push({
      dx: Math.cos(angle) * spread,
      dy: Math.sin(angle) * spread,
      radius: size * (0.6 + rand() * 0.8),
      alpha: 0.45 + rand() * 0.55,
    });
  }
  return dots;
}

/**
 * Draw a deterministic cloud of dots with one fill color and varied dot sizes/opacities.
 *
 * @param ctx Canvas2D context.
 * @param options Cloud center, radius, and scatter options.
 * @param defaultColor Fallback dot color when `options.color` is unset.
 */
export function drawDotCloud(
  ctx: CanvasRenderingContext2D,
  options: DotCloudOptions,
  defaultColor = '#ffffff',
): void {
  const alpha = Math.min(1, Math.max(0, options.alpha ?? 1));
  if (alpha <= 0) {
    return;
  }
  ctx.save();
  ctx.fillStyle = options.color ?? defaultColor;
  for (const dot of dotCloudPlacements(options)) {
    ctx.globalAlpha = alpha * dot.alpha;
    ctx.beginPath();
    ctx.arc(options.center[0] + dot.dx, options.center[1] + dot.dy, dot.radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
