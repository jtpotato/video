/** @layout Declarative particle fields and map ripple layers */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import type { TimeRef } from '../core/timeline.ts';
import {
  drawParticleField,
  drawRippleRing,
  type ParticleField,
  type ParticleShape,
} from '../draw/particles.ts';
import { type LonLat, lonLatToWorld } from '../map/projection.ts';

const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);
const LAYER_OPTIONS = Symbol.for('video.layer.options');

export type ParticleRange = readonly [number, number];

export type ParticleOrigin = { geo: LonLat } | { world: Vec2 } | Vec2;

export interface ParticleOptions<K extends string = string> extends LayerTimingOptions<K> {
  count?: number;
  seed?: number;
  emit?: 'burst' | 'drift';
  origin?: ParticleOrigin;
  speed?: ParticleRange;
  gravity?: number | Vec2;
  drag?: number;
  life?: ParticleRange;
  size?: ParticleRange;
  colors?: readonly string[];
  shape?: ParticleShape;
  glow?: boolean | number;
}

export interface RipplePoint<K extends string = string> {
  at: LonLat;
  start: TimeRef<K>;
  radius: number;
  color?: string;
}

export interface RippleLayerOptions<K extends string = string> extends LayerTimingOptions<K> {
  rings?: number;
  duration?: number;
  maxAlpha?: number;
  width?: number;
  glow?: boolean | number;
}

type ParticleFields = Omit<ParticleOptions, keyof LayerTimingOptions>;
type RippleFields = Omit<RippleLayerOptions, keyof LayerTimingOptions>;

interface RippleConfig {
  at: Vec2;
  radius: number;
  color: string;
  zoom: number;
  rings: number;
  duration: number;
  maxAlpha: number;
  width: number;
  glow: number;
  start: number;
}

function makeElement<K extends string>(
  kind: string,
  timing: LayerTimingOptions<K>,
  draw: (frame: Frame) => void,
  options: Record<string, unknown>,
): ElementLayer<K> {
  const element: ElementLayer<K> = { ...timing, [LAYER_ELEMENT]: true, kind, draw };
  Object.defineProperty(element, LAYER_OPTIONS, { value: options, enumerable: false });
  return element;
}

function splitTiming<K extends string, T extends LayerTimingOptions<K>>(
  options: T,
): { timing: LayerTimingOptions<K>; rest: Omit<T, keyof LayerTimingOptions<K>> } {
  const timing: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (TIMING_KEYS.has(key)) {
      timing[key] = value;
    } else {
      rest[key] = value;
    }
  }
  return {
    timing: timing as LayerTimingOptions<K>,
    rest: rest as Omit<T, keyof LayerTimingOptions<K>>,
  };
}

function startTime<K extends string>(timing: LayerTimingOptions<K>, frame: Frame): number {
  return timing.at === undefined ? 0 : frame.at(timing.at);
}

function glowRadius(glow: boolean | number | undefined): number {
  if (glow === true) {
    return 16;
  }
  return typeof glow === 'number' && glow > 0 ? glow : 0;
}

function gravityOf(gravity: number | Vec2 | undefined): Vec2 {
  if (gravity === undefined) {
    return [0, 0];
  }
  return typeof gravity === 'number' ? [0, gravity] : gravity;
}

function isCoordinate(origin: ParticleOrigin): origin is Vec2 {
  return Array.isArray(origin);
}

function resolveOrigin(origin: ParticleOrigin | undefined, frame: Frame): Vec2 {
  if (origin === undefined) {
    return [frame.width / 2, frame.height / 2];
  }
  if (isCoordinate(origin)) {
    return origin;
  }
  return 'geo' in origin ? frame.screen(origin.geo) : frame.worldToScreen(origin.world);
}

function colorList(colors: readonly string[] | undefined, frame: Frame): readonly string[] {
  return colors === undefined || colors.length === 0 ? [frame.theme.accent] : colors;
}

function particleMotion(
  rest: ParticleFields,
  drift: boolean,
): Pick<ParticleField, 'speed' | 'gravity' | 'drag' | 'life' | 'size'> {
  return {
    speed: rest.speed ?? (drift ? [4, 16] : [40, 180]),
    gravity: gravityOf(rest.gravity),
    drag: Math.max(0, rest.drag ?? 0),
    life: rest.life ?? [1, 2.5],
    size: rest.size ?? [1, 3.5],
  };
}

function particleField(rest: ParticleFields, frame: Frame): ParticleField {
  const drift = rest.emit === 'drift';
  return {
    count: Math.max(0, Math.floor(rest.count ?? 64)),
    seed: Math.floor(rest.seed ?? 1),
    drift,
    origin: resolveOrigin(rest.origin, frame),
    bounds: { x: 0, y: 0, width: frame.width, height: frame.height },
    colors: colorList(rest.colors, frame),
    shape: rest.shape ?? 'circle',
    glow: glowRadius(rest.glow),
    ...particleMotion(rest, drift),
  };
}

export function particles<K extends string = string>(
  options: ParticleOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K, ParticleOptions<K>>(options);
  return makeElement<K>(
    'particles',
    timing,
    (frame) => drawParticleField(frame, particleField(rest, frame), startTime(timing, frame)),
    options as Record<string, unknown>,
  );
}

function rippleConfig<K extends string>(
  point: RipplePoint<K>,
  rest: RippleFields,
  frame: Frame,
): RippleConfig {
  return {
    at: frame.worldToScreen(lonLatToWorld(point.at)),
    radius: point.radius,
    color: point.color ?? frame.theme.accent,
    zoom: frame.camera.zoom,
    rings: Math.max(1, Math.floor(rest.rings ?? 3)),
    duration: Math.max(0.05, rest.duration ?? 2),
    maxAlpha: rest.maxAlpha ?? 0.75,
    width: rest.width ?? 3,
    glow: glowRadius(rest.glow),
    start: frame.at(point.start),
  };
}

function drawPointRipples(frame: Frame, config: RippleConfig): void {
  for (let ring = 0; ring < config.rings; ring += 1) {
    const progress =
      (frame.time - config.start - (ring * config.duration) / config.rings) / config.duration;
    if (progress < 0 || progress > 1) {
      continue;
    }
    drawRippleRing(frame, {
      at: config.at,
      radius: config.radius * config.zoom * progress,
      alpha: config.maxAlpha * (1 - progress),
      color: config.color,
      width: config.width,
      glow: config.glow,
    });
  }
}

export function ripples<K extends string = string>(
  points: readonly RipplePoint<K>[],
  options: RippleLayerOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K, RippleLayerOptions<K>>(options);
  return makeElement<K>(
    'ripples',
    timing,
    (frame) => {
      for (const point of points) {
        drawPointRipples(frame, rippleConfig(point, rest, frame));
      }
    },
    options as Record<string, unknown>,
  );
}
