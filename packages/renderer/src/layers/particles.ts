/** @layout Declarative particle and ripple layers */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import { mapScale, type Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import { type Rect, type RectLike, toRect } from '../draw/shapes.ts';
import type { LonLat } from '../map/projection.ts';

const TAU = Math.PI * 2;
const DEGREES = Math.PI / 180;
const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);
const LAYER_OPTIONS = Symbol.for('video.layer.options');

export type Range = number | readonly [number, number];

export type ParticleSource = Vec2 | readonly Vec2[] | ((frame: Frame) => Vec2 | readonly Vec2[]);

export interface ParticleOptions<K extends string = string> extends LayerTimingOptions<K> {
  count?: number;
  seed?: number;
  from?: ParticleSource;
  area?: RectLike;
  direction?: number;
  spread?: number;
  speed?: Range;
  gravity?: number | Vec2;
  life?: Range;
  fade?: number;
  size?: Range;
  opacity?: Range;
  color?: Animatable<string, K> | readonly string[];
  twinkle?: number;
  glow?: boolean | number;
  wrap?: boolean;
  bounds?: RectLike;
}

export interface RippleOrigin {
  at: Vec2;
  scale?: number;
  color?: string;
  delay?: number;
}

export interface RippleOptions<K extends string = string> extends LayerTimingOptions<K> {
  origin?: Vec2;
  origins?: readonly (Vec2 | RippleOrigin)[];
  geo?: boolean;
  radius?: number;
  rings?: number;
  period?: number;
  width?: number;
  color?: Animatable<string, K>;
  falloff?: number;
  glow?: boolean | number;
  stagger?: number;
}

type ParticleFields = Omit<ParticleOptions, keyof LayerTimingOptions>;
type RippleFields = Omit<RippleOptions, keyof LayerTimingOptions>;

interface ParticleSeed {
  origin: Vec2;
  velocity: Vec2;
  size: number;
  opacity: number;
  color: number;
  life?: number;
  phase: number;
  twinkle: number;
}

interface ParticleStyle {
  palette: string[];
  gravity: Vec2;
  start: number;
  fade: number;
  twinkle: number;
  glowBlur: number;
  wrap?: Rect;
}

interface RippleStyle {
  radius: number;
  rings: number;
  period: number;
  width: number;
  falloff: number;
  glowBlur: number;
  geoScale: number;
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

function mod(value: number, span: number): number {
  return ((value % span) + span) % span;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smooth(value: number): number {
  return value * value * (3 - 2 * value);
}

function pair(range: Range | undefined, fallback: number): readonly [number, number] {
  if (range === undefined) {
    return [fallback, fallback];
  }
  return typeof range === 'number' ? [range, range] : [range[0], range[1]];
}

function pick(rand: () => number, range: readonly [number, number]): number {
  return range[0] + (range[1] - range[0]) * rand();
}

function glowRadius(glow: boolean | number | undefined): number {
  if (glow === true) {
    return 16;
  }
  return typeof glow === 'number' && glow > 0 ? glow : 0;
}

function wrapRange(value: number, start: number, span: number): number {
  return span <= 0 ? start : start + mod(value - start, span);
}

function isPoint(value: Vec2 | readonly Vec2[]): value is Vec2 {
  return typeof value[0] === 'number';
}

function resolveSources(from: ParticleSource | undefined, frame: Frame): readonly Vec2[] {
  const value = typeof from === 'function' ? from(frame) : from;
  if (value === undefined) {
    return [[frame.width / 2, frame.height / 2]];
  }
  return isPoint(value) ? [value] : (value as readonly Vec2[]);
}

function randomOrigin(
  sources: readonly Vec2[],
  area: RectLike | undefined,
  rand: () => number,
): Vec2 {
  if (area !== undefined) {
    const { x, y, width, height } = toRect(area);
    return [x + rand() * width, y + rand() * height];
  }
  const index = Math.min(sources.length - 1, Math.floor(rand() * sources.length));
  return sources[index] ?? [0, 0];
}

function seedParticle(
  sources: readonly Vec2[],
  fields: ParticleFields,
  paletteSize: number,
  rand: () => number,
): ParticleSeed {
  const speed = pick(rand, pair(fields.speed, 0));
  const angle = ((fields.direction ?? 0) + (rand() - 0.5) * (fields.spread ?? 360)) * DEGREES;
  const life = fields.life === undefined ? undefined : pick(rand, pair(fields.life, 1));
  return {
    origin: randomOrigin(sources, fields.area, rand),
    velocity: [Math.cos(angle) * speed, Math.sin(angle) * speed],
    size: pick(rand, pair(fields.size, 3)),
    opacity: pick(rand, pair(fields.opacity, 1)),
    color: Math.floor(rand() * Math.max(1, paletteSize)),
    life: life === undefined ? undefined : Math.max(0.001, life),
    phase: rand(),
    twinkle: rand() * TAU,
  };
}

function seedParticles(fields: ParticleFields, frame: Frame, paletteSize: number): ParticleSeed[] {
  const count = Math.max(0, Math.floor(fields.count ?? 64));
  const rand = mulberry32(Math.floor(fields.seed ?? 1));
  const sources = resolveSources(fields.from, frame);
  const seeds: ParticleSeed[] = [];
  for (let index = 0; index < count; index += 1) {
    seeds.push(seedParticle(sources, fields, paletteSize, rand));
  }
  return seeds;
}

function resolvePalette<K extends string>(
  color: ParticleOptions<K>['color'],
  frame: Frame,
): string[] {
  if (Array.isArray(color)) {
    return color.length > 0 ? [...color] : [frame.theme.accent];
  }
  if (color === undefined) {
    return [frame.theme.accent];
  }
  return [resolveAnimatable(color as Animatable<string, K>, frame)];
}

function gravityOf(gravity: number | Vec2 | undefined): Vec2 {
  if (gravity === undefined) {
    return [0, 0];
  }
  return typeof gravity === 'number' ? [0, gravity] : gravity;
}

function particleAge(
  elapsed: number,
  seed: ParticleSeed,
  fade: number,
): { age: number; alpha: number } {
  if (seed.life === undefined) {
    return { age: Math.max(0, elapsed), alpha: 1 };
  }
  const age = mod(elapsed + seed.phase * seed.life, seed.life);
  const t = age / seed.life;
  const rise = fade > 0 ? smooth(clamp01(t / fade)) : 1;
  const fall = fade > 0 ? smooth(clamp01((1 - t) / fade)) : 1;
  return { age, alpha: Math.min(rise, fall) };
}

function particlePosition(seed: ParticleSeed, age: number, gravity: Vec2): Vec2 {
  return [
    seed.origin[0] + seed.velocity[0] * age + 0.5 * gravity[0] * age * age,
    seed.origin[1] + seed.velocity[1] * age + 0.5 * gravity[1] * age * age,
  ];
}

function wrapPoint(point: Vec2, bounds: Rect | undefined): Vec2 {
  if (bounds === undefined) {
    return point;
  }
  return [
    wrapRange(point[0], bounds.x, bounds.width),
    wrapRange(point[1], bounds.y, bounds.height),
  ];
}

function drawParticle(frame: Frame, seed: ParticleSeed, style: ParticleStyle): void {
  const elapsed = frame.time - style.start;
  const state = particleAge(elapsed, seed, style.fade);
  const color = style.palette[seed.color % style.palette.length] ?? frame.theme.accent;
  const twinkle =
    style.twinkle > 0 ? 0.5 + 0.5 * Math.sin(TAU * style.twinkle * elapsed + seed.twinkle) : 1;
  const alpha = clamp01(state.alpha * seed.opacity * twinkle);
  if (alpha <= 0.002) {
    return;
  }
  const at = wrapPoint(particlePosition(seed, state.age, style.gravity), style.wrap);
  frame.circle(at, Math.max(0.1, seed.size), {
    fill: color,
    alpha,
    ...(style.glowBlur > 0 ? { shadowColor: color, shadowBlur: style.glowBlur } : {}),
  });
}

function particleBounds(
  wrap: boolean | undefined,
  bounds: RectLike | undefined,
  frame: Frame,
): Rect | undefined {
  if (wrap === false) {
    return undefined;
  }
  return bounds === undefined ? toRect([0, 0, frame.width, frame.height]) : toRect(bounds);
}

function drawParticles<K extends string>(
  frame: Frame,
  fields: ParticleFields,
  timing: LayerTimingOptions<K>,
): void {
  const palette = resolvePalette(fields.color, frame);
  const seeds = seedParticles(fields, frame, palette.length);
  const style: ParticleStyle = {
    palette,
    gravity: gravityOf(fields.gravity),
    start: startTime(timing, frame),
    fade: Math.min(0.5, clamp01(fields.fade ?? 0.25)),
    twinkle: fields.twinkle ?? 0,
    glowBlur: glowRadius(fields.glow),
    wrap: particleBounds(fields.wrap ?? fields.life === undefined, fields.bounds, frame),
  };
  for (const seed of seeds) {
    drawParticle(frame, seed, style);
  }
}

export function particles<K extends string = string>(
  options: ParticleOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K, ParticleOptions<K>>(options);
  return makeElement<K>(
    'particles',
    timing,
    (frame) => drawParticles(frame, rest, timing),
    options as Record<string, unknown>,
  );
}

function isRippleOrigin(value: Vec2 | RippleOrigin): value is RippleOrigin {
  return !Array.isArray(value);
}

function rippleOrigins(fields: RippleFields): RippleOrigin[] {
  const raw = fields.origins ?? (fields.origin === undefined ? [] : [fields.origin]);
  const stagger = fields.stagger ?? 0;
  return raw.map((value, index) =>
    isRippleOrigin(value)
      ? { ...value, delay: (value.delay ?? 0) + index * stagger }
      : { at: value, delay: index * stagger },
  );
}

function rippleStyle(fields: RippleFields, geoScale: number): RippleStyle {
  return {
    radius: Math.max(0, fields.radius ?? 120) * geoScale,
    rings: Math.max(1, Math.floor(fields.rings ?? 3)),
    period: Math.max(0.05, fields.period ?? 1.8),
    width: Math.max(0.25, fields.width ?? 3),
    falloff: Math.max(0.1, fields.falloff ?? 1.4),
    glowBlur: glowRadius(fields.glow),
    geoScale,
  };
}

interface RippleRing {
  at: Vec2;
  radius: number;
  phase: number;
  color: string;
}

function drawRippleRing(frame: Frame, ring: RippleRing, style: RippleStyle): void {
  const alpha = Math.pow(1 - ring.phase, style.falloff);
  if (alpha <= 0.002 || ring.radius <= 0) {
    return;
  }
  const lineWidth = style.width * style.geoScale * (0.4 + 0.6 * (1 - ring.phase));
  frame.circle(ring.at, ring.radius, {
    stroke: ring.color,
    lineWidth,
    alpha,
    ...(style.glowBlur > 0
      ? { shadowColor: ring.color, shadowBlur: style.glowBlur * style.geoScale }
      : {}),
  });
}

interface RippleEmission {
  at: Vec2;
  scale: number;
  color: string;
  elapsed: number;
}

function drawRippleEmission(frame: Frame, emission: RippleEmission, style: RippleStyle): void {
  const radius = style.radius * emission.scale;
  for (let ring = 0; ring < style.rings; ring += 1) {
    const phase = mod(emission.elapsed / style.period + ring / style.rings, 1);
    drawRippleRing(
      frame,
      { at: emission.at, radius: radius * phase, phase, color: emission.color },
      style,
    );
  }
}

interface RippleContext {
  start: number;
  geo: boolean;
  color: string;
}

function rippleEmission(
  frame: Frame,
  source: RippleOrigin,
  context: RippleContext,
): RippleEmission | undefined {
  const elapsed = frame.time - context.start - (source.delay ?? 0);
  if (elapsed < 0) {
    return undefined;
  }
  return {
    at: context.geo ? frame.screen(source.at as LonLat) : source.at,
    scale: source.scale ?? 1,
    color: source.color ?? context.color,
    elapsed,
  };
}

function drawRipples<K extends string>(
  frame: Frame,
  fields: RippleFields,
  timing: LayerTimingOptions<K>,
): void {
  const geo = fields.geo === true;
  const style = rippleStyle(fields, geo ? mapScale(frame.camera) : 1);
  const baseColor =
    fields.color === undefined
      ? frame.theme.accent
      : resolveAnimatable(fields.color as Animatable<string, K>, frame);
  const context: RippleContext = { start: startTime(timing, frame), geo, color: baseColor };
  for (const source of rippleOrigins(fields)) {
    const emission = rippleEmission(frame, source, context);
    if (emission !== undefined) {
      drawRippleEmission(frame, emission, style);
    }
  }
}

export function ripples<K extends string = string>(
  options: RippleOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K, RippleOptions<K>>(options);
  return makeElement<K>(
    'ripples',
    timing,
    (frame) => drawRipples(frame, rest, timing),
    options as Record<string, unknown>,
  );
}
