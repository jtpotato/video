/** @layout Declarative layer descriptors, enter/exit transitions, and layer compiler */

import { drawBlurred } from '../draw/effects.ts';
import type { Rect, ShapeStyle } from '../draw/shapes.ts';
import type { TextStyle } from '../draw/text.ts';
import { type Animatable, resolveAnimatable, VALUE_TRACK } from './animatable.ts';
import { easeOutCubic, type Easing, FADE_EASE, tween } from './animation.ts';
import type { Camera, Vec2 } from './camera.ts';
import type { ClipShape, Frame, Transform } from './frame.ts';
import {
  type Draw,
  isWindow,
  type Scene,
  type SceneLayer,
  type SceneWindow,
  sequence,
} from './scene.ts';
import {
  LAYER_TIMING,
  type LayerTiming,
  type MarkerSource,
  resolveMarkerTime,
  type TimedLayer,
  type TimeRef,
} from './timeline.ts';

export type TransitionType =
  | 'fade'
  | 'rise'
  | 'drop'
  | 'slide-left'
  | 'slide-right'
  | 'scale'
  | 'pop'
  | 'wipe'
  | 'blur'
  | 'none';

export interface TransitionSpec<K extends string = string> {
  type: TransitionType;
  duration?: number;
  ease?: Easing;
  distance?: number;
  origin?: Vec2 | 'center' | 'left' | 'right' | 'top' | 'bottom';
  from?: number;
  direction?: 'left' | 'right' | 'up' | 'down';
  blur?: number;
  delay?: TimeRef<K>;
}

export type Transition<K extends string = string> = TransitionType | TransitionSpec<K>;

export interface LayerTimingOptions<K extends string = string> {
  at?: TimeRef<K>;
  dur?: number;
  until?: TimeRef<K>;
  enter?: Transition<K>;
  exit?: Transition<K>;
  alpha?: Animatable<number, K>;
  name?: string;
  when?: (frame: Frame) => boolean;
}

export type LayerOptions<K extends string = string> = LayerTimingOptions<K> &
  Record<string, unknown>;

export const LAYER_ELEMENT: unique symbol = Symbol('video.layerElement');
export const LAYER_GROUP: unique symbol = Symbol('video.layerGroup');

export interface ElementLayer<K extends string = string> extends LayerTimingOptions<K> {
  readonly [LAYER_ELEMENT]: true;
  readonly kind: string;
  draw(frame: Frame): void;
}

export interface GroupLayer<K extends string = string> extends LayerTimingOptions<K> {
  readonly [LAYER_GROUP]: true;
  layers: readonly Layer<K>[];
  stagger?: number;
  camera?: Camera | ((frame: Frame) => Camera);
  style?: ShapeStyle & TextStyle;
}

export type LegacyLayer<K extends string = string> =
  Scene | Draw | SceneWindow<K> | LegacyLayer<K>[];

export type Layer<K extends string = string> = ElementLayer<K> | GroupLayer<K> | LegacyLayer<K>;

export function isElementLayer<K extends string = string>(
  layer: unknown,
): layer is ElementLayer<K> {
  return (
    typeof layer === 'object' &&
    layer !== null &&
    (layer as ElementLayer<K>)[LAYER_ELEMENT] === true
  );
}

export function isGroupLayer<K extends string = string>(layer: unknown): layer is GroupLayer<K> {
  return (
    typeof layer === 'object' && layer !== null && (layer as GroupLayer<K>)[LAYER_GROUP] === true
  );
}

export function group<K extends string = string>(
  options: Omit<GroupLayer<K>, typeof LAYER_GROUP>,
): GroupLayer<K>;
export function group<K extends string = string>(
  timing: Omit<GroupLayer<K>, typeof LAYER_GROUP | 'layers'>,
  layers: readonly Layer<K>[],
): GroupLayer<K>;
export function group<K extends string = string>(
  first:
    Omit<GroupLayer<K>, typeof LAYER_GROUP> | Omit<GroupLayer<K>, typeof LAYER_GROUP | 'layers'>,
  second?: readonly Layer<K>[],
): GroupLayer<K> {
  const source =
    second === undefined
      ? (first as Omit<GroupLayer<K>, typeof LAYER_GROUP>)
      : { ...first, layers: second };
  return {
    ...source,
    layers: source.layers ?? [],
    [LAYER_GROUP]: true,
  };
}

type TransitionOrigin = Vec2 | 'center' | 'left' | 'right' | 'top' | 'bottom';

type WipeDirection = 'left' | 'right' | 'up' | 'down';

interface TransitionPlan {
  type: TransitionType;
  duration: number;
  ease: Easing;
  distance: number;
  origin: TransitionOrigin;
  from: number;
  delay: number;
  blur: number;
  direction: WipeDirection;
}

interface TransitionTiming {
  start: number;
  exitStart?: number;
  out?: number;
  enter: TransitionPlan;
  exit: TransitionPlan;
}

const RESTYLE = Symbol.for('video.layer.restyle');
const TRACK_REFS = Symbol.for('video.track.refs');
const LAYER_OPTIONS = Symbol.for('video.layer.options');
const DEFAULT_TRANSITION_DURATION = 0.5;
const DEFAULT_TRANSITION_LIFETIME = 0.4;
const DEFAULT_TRANSITION_DISTANCE = 48;
const DEFAULT_SCALE_FROM = 0.92;
const DEFAULT_POP_FROM = 0.6;
const DEFAULT_TRANSITION_BLUR = 18;

function transitionEase<K extends string>(spec: TransitionSpec<K>): Easing {
  return spec.ease ?? (spec.type === 'fade' ? FADE_EASE : easeOutCubic);
}

function transitionDuration<K extends string>(
  spec: TransitionSpec<K>,
  fallbackDuration: number,
): number {
  if (spec.type === 'none') {
    return 0;
  }
  return spec.duration ?? fallbackDuration;
}

function transitionFrom<K extends string>(spec: TransitionSpec<K>): number {
  return spec.from ?? (spec.type === 'pop' ? DEFAULT_POP_FROM : DEFAULT_SCALE_FROM);
}

function planTransition<K extends string>(
  value: Transition<K>,
  fallbackDuration: number,
  markers: MarkerSource,
  context?: string,
): TransitionPlan {
  const spec: TransitionSpec<K> = typeof value === 'string' ? { type: value } : value;
  const delay = spec.delay === undefined ? 0 : resolveMarkerTime(spec.delay, markers, context);
  return {
    type: spec.type,
    duration: transitionDuration(spec, fallbackDuration),
    ease: transitionEase(spec),
    distance: spec.distance ?? DEFAULT_TRANSITION_DISTANCE,
    origin: spec.origin ?? 'center',
    from: transitionFrom(spec),
    delay,
    blur: spec.blur ?? DEFAULT_TRANSITION_BLUR,
    direction: spec.direction ?? 'right',
  };
}

function planToSpec<K extends string>(plan: TransitionPlan): TransitionSpec<K> {
  return {
    type: plan.type,
    duration: plan.duration,
    ease: plan.ease,
    distance: plan.distance,
    origin: plan.origin,
    from: plan.from,
    delay: plan.delay,
    blur: plan.blur,
    direction: plan.direction,
  };
}

function defaultEnter<K extends string>(at: TimeRef<K> | undefined, start: number): Transition<K> {
  return at !== undefined && start !== 0
    ? { type: 'fade', duration: DEFAULT_TRANSITION_LIFETIME }
    : 'none';
}

function defaultExit<K extends string>(exitStart: number | undefined): Transition<K> {
  return exitStart === undefined ? 'none' : { type: 'fade', duration: DEFAULT_TRANSITION_LIFETIME };
}

function resolveExitStart<K extends string>(
  timing: LayerTimingOptions<K>,
  start: number,
  markers: MarkerSource,
  context?: string,
): number | undefined {
  if (timing.until !== undefined) {
    return resolveMarkerTime(timing.until, markers, context);
  }
  if (timing.dur !== undefined) {
    return start + timing.dur;
  }
  return undefined;
}

function resolveTransitionTiming<K extends string>(
  timing: LayerTimingOptions<K>,
  markers: MarkerSource,
  context?: string,
): TransitionTiming {
  const start = resolveMarkerTime(timing.at ?? 0, markers, context);
  const exitStart = resolveExitStart(timing, start, markers, context);
  const enterValue = timing.enter ?? defaultEnter(timing.at, start);
  const exitValue = timing.exit ?? defaultExit(exitStart);
  const enter = planTransition(
    enterValue,
    timing.enter === undefined ? DEFAULT_TRANSITION_LIFETIME : DEFAULT_TRANSITION_DURATION,
    markers,
    context,
  );
  const exit = planTransition(
    exitValue,
    timing.exit === undefined ? DEFAULT_TRANSITION_LIFETIME : DEFAULT_TRANSITION_DURATION,
    markers,
    context,
  );
  return {
    start,
    exitStart,
    out: exitStart === undefined ? undefined : exitStart + exit.delay + exit.duration,
    enter,
    exit,
  };
}

function enterProgress(plan: TransitionPlan, time: number, start: number): number {
  if (plan.type === 'none') {
    return 1;
  }
  return tween(time, start + plan.delay, plan.duration, plan.ease);
}

function exitProgress(plan: TransitionPlan, time: number, exitStart: number): number {
  if (plan.type === 'none') {
    return 1;
  }
  return 1 - tween(time, exitStart + plan.delay, plan.duration, plan.ease);
}

interface WipeState {
  direction: WipeDirection;
  progress: number;
}

interface AppliedTransition {
  alpha: number;
  dx: number;
  dy: number;
  scale: number;
  origin: TransitionOrigin;
  blur: number;
  wipe?: WipeState;
}

const OFFSET_AXES: Record<string, { axis: 0 | 1; sign: number }> = {
  rise: { axis: 1, sign: 1 },
  drop: { axis: 1, sign: -1 },
  'slide-left': { axis: 0, sign: 1 },
  'slide-right': { axis: 0, sign: -1 },
};

function transitionOffset(plan: TransitionPlan, away: number, entering: boolean): Vec2 {
  const entry = OFFSET_AXES[plan.type];
  if (entry === undefined) {
    return [0, 0];
  }
  const amount = away * plan.distance * entry.sign * (entering ? 1 : -1);
  return entry.axis === 0 ? [amount, 0] : [0, amount];
}

function transitionScale(plan: TransitionPlan, progress: number): number {
  if (plan.type === 'scale' || plan.type === 'pop') {
    return plan.from + (1 - plan.from) * progress;
  }
  return 1;
}

function applyTransition(
  plan: TransitionPlan,
  progress: number,
  entering: boolean,
): AppliedTransition {
  const away = 1 - progress;
  const offset = transitionOffset(plan, away, entering);
  const blur = plan.type === 'blur' ? Math.max(0, away) * plan.blur : 0;
  const wipe =
    plan.type === 'wipe'
      ? { direction: plan.direction, progress: Math.max(0, progress) }
      : undefined;
  const alpha = plan.type === 'none' || plan.type === 'wipe' ? 1 : progress;
  return {
    alpha,
    dx: offset[0],
    dy: offset[1],
    scale: transitionScale(plan, progress),
    origin: plan.origin,
    blur,
    wipe,
  };
}

function originPoint(origin: TransitionOrigin, frame: Frame): Vec2 {
  if (Array.isArray(origin)) {
    return origin;
  }
  if (origin === 'left') {
    return [0, frame.height / 2];
  }
  if (origin === 'right') {
    return [frame.width, frame.height / 2];
  }
  if (origin === 'top') {
    return [frame.width / 2, 0];
  }
  if (origin === 'bottom') {
    return [frame.width / 2, frame.height];
  }
  return [frame.width / 2, frame.height / 2];
}

function combinedTransform(
  enter: AppliedTransition,
  exit: AppliedTransition,
  frame: Frame,
): Transform | undefined {
  const dx = enter.dx + exit.dx;
  const dy = enter.dy + exit.dy;
  const scale = enter.scale * exit.scale;
  if (dx === 0 && dy === 0 && scale === 1) {
    return undefined;
  }
  const transform: Transform = { translate: [dx, dy] };
  if (scale !== 1) {
    transform.scale = scale;
    transform.origin = originPoint(enter.scale !== 1 ? enter.origin : exit.origin, frame);
  }
  return transform;
}

interface TransitionState {
  alpha: number;
  transform?: Transform;
  clip?: ClipShape;
  blur: number;
}

function wipeRect(wipe: WipeState, frame: Frame): Rect {
  const progress = Math.max(0, Math.min(1, wipe.progress));
  const width = frame.width * progress;
  const height = frame.height * progress;
  if (wipe.direction === 'right') {
    return { x: 0, y: 0, width, height: frame.height };
  }
  if (wipe.direction === 'left') {
    return { x: frame.width - width, y: 0, width, height: frame.height };
  }
  if (wipe.direction === 'down') {
    return { x: 0, y: 0, width: frame.width, height };
  }
  return { x: 0, y: frame.height - height, width: frame.width, height };
}

function intersectRects(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

function combinedClip(
  enter: AppliedTransition,
  exit: AppliedTransition,
  frame: Frame,
): ClipShape | null | undefined {
  const wipes = [enter.wipe, exit.wipe].filter((wipe): wipe is WipeState => wipe !== undefined);
  if (wipes.length === 0) {
    return undefined;
  }
  const rect = wipes.map((wipe) => wipeRect(wipe, frame)).reduce(intersectRects);
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  return { rect };
}

interface WindowProgress {
  resolved: TransitionTiming;
  enterP: number;
  exitP: number;
}

function windowProgress<K extends string>(
  timing: LayerTimingOptions<K>,
  frame: Frame,
): WindowProgress | undefined {
  const resolved = resolveTransitionTiming(timing, frame.markers);
  if (frame.time < resolved.start) {
    return undefined;
  }
  if (resolved.out !== undefined && frame.time >= resolved.out) {
    return undefined;
  }
  const enterP = enterProgress(resolved.enter, frame.time, resolved.start);
  const exitP =
    resolved.exitStart === undefined
      ? 1
      : exitProgress(resolved.exit, frame.time, resolved.exitStart);
  return { resolved, enterP, exitP };
}

function transitionState<K extends string>(
  timing: LayerTimingOptions<K>,
  frame: Frame,
): TransitionState | undefined {
  if (timing.when !== undefined && !timing.when(frame)) {
    return undefined;
  }
  const progress = windowProgress(timing, frame);
  if (progress === undefined) {
    return undefined;
  }
  const layerAlpha = timing.alpha === undefined ? 1 : resolveAnimatable(timing.alpha, frame);
  const enter = applyTransition(progress.resolved.enter, progress.enterP, true);
  const exit = applyTransition(progress.resolved.exit, progress.exitP, false);
  const alpha = layerAlpha * enter.alpha * exit.alpha;
  if (alpha <= 0) {
    return undefined;
  }
  const clip = combinedClip(enter, exit, frame);
  if (clip === null) {
    return undefined;
  }
  return {
    alpha,
    transform: combinedTransform(enter, exit, frame),
    clip,
    blur: Math.max(enter.blur, exit.blur),
  };
}

function paintWithAlpha(frame: Frame, alpha: number, draw: Draw): void {
  if (alpha < 1) {
    frame.withAlpha(alpha, () => draw(frame));
  } else {
    draw(frame);
  }
}

function paintOn(frame: Frame, state: TransitionState, draw: Draw): void {
  const paint = (): void => paintWithAlpha(frame, state.alpha, draw);
  const place = (): void => {
    if (state.transform === undefined) {
      paint();
    } else {
      frame.withTransform(state.transform, paint);
    }
  };
  if (state.clip === undefined) {
    place();
  } else {
    frame.withClip(state.clip, place);
  }
}

function renderTransition(frame: Frame, state: TransitionState, draw: Draw): void {
  if (state.blur <= 0) {
    paintOn(frame, state, draw);
    return;
  }
  drawBlurred(frame, state.blur, (inner) => paintOn(inner, state, draw));
}

export function withTransition<K extends string = string>(
  draw: Draw,
  timing: LayerTimingOptions<K>,
): Draw {
  return (frame) => {
    const state = transitionState(timing, frame);
    if (state === undefined) {
      return;
    }
    renderTransition(frame, state, draw);
  };
}

interface CompileContext<K extends string = string> {
  markers: MarkerSource;
  context?: string;
  baseAt?: TimeRef<K>;
  until?: TimeRef<K>;
  enter?: Transition<K>;
  exit?: Transition<K>;
  style?: ShapeStyle & TextStyle;
  camera?: Camera | ((frame: Frame) => Camera);
  alpha?: Animatable<number, K>;
  when?: (frame: Frame) => boolean;
}

interface ElementTiming<K extends string = string> {
  at?: TimeRef<K>;
  until?: TimeRef<K>;
  dur?: number;
  enter?: Transition<K>;
  exit?: Transition<K>;
  alpha?: Animatable<number, K>;
  when?: (frame: Frame) => boolean;
  name?: string;
}

function combineAlpha<K extends string>(
  outer: Animatable<number, K> | undefined,
  inner: Animatable<number, K> | undefined,
): Animatable<number, K> | undefined {
  if (outer === undefined) {
    return inner;
  }
  if (inner === undefined) {
    return outer;
  }
  return {
    [VALUE_TRACK]: true,
    resolve: (frame, markers) => resolveAnimatable(outer, frame) * resolveAnimatable(inner, frame),
  };
}

function combineWhen(
  outer: ((frame: Frame) => boolean) | undefined,
  inner: ((frame: Frame) => boolean) | undefined,
): ((frame: Frame) => boolean) | undefined {
  if (outer === undefined) {
    return inner;
  }
  if (inner === undefined) {
    return outer;
  }
  return (frame) => outer(frame) && inner(frame);
}

function mergeStyle(
  outer: (ShapeStyle & TextStyle) | undefined,
  inner: (ShapeStyle & TextStyle) | undefined,
): (ShapeStyle & TextStyle) | undefined {
  if (outer === undefined) {
    return inner;
  }
  if (inner === undefined) {
    return outer;
  }
  return { ...outer, ...inner };
}

function shiftTimeRef<K extends string>(
  ref: TimeRef<K>,
  offset: number,
  markers: MarkerSource,
  context?: string,
): TimeRef<K> {
  resolveMarkerTime(ref, markers, context);
  if (offset === 0) {
    return ref;
  }
  if (typeof ref === 'number') {
    return ref + offset;
  }
  if (typeof ref === 'string') {
    return [ref, offset];
  }
  return [ref[0], ref[1] + offset];
}

function effectiveTiming<K extends string>(
  layer: ElementLayer<K>,
  ctx: CompileContext<K>,
): ElementTiming<K> {
  const inheritedUntil = layer.dur === undefined ? ctx.until : undefined;
  return {
    at: layer.at !== undefined ? layer.at : ctx.baseAt,
    until: layer.until !== undefined ? layer.until : inheritedUntil,
    dur: layer.dur,
    enter: layer.enter ?? ctx.enter,
    exit: layer.exit ?? ctx.exit,
    alpha: combineAlpha(ctx.alpha, layer.alpha),
    when: combineWhen(ctx.when, layer.when),
    name: layer.name,
  };
}

function exitOutRef<K extends string>(
  timing: ElementTiming<K>,
  start: number,
  shift: number,
  ctx: CompileContext<K>,
): TimeRef<K> | undefined {
  if (timing.until !== undefined) {
    return shiftTimeRef(timing.until, shift, ctx.markers, ctx.context);
  }
  if (timing.dur !== undefined) {
    return start + timing.dur + shift;
  }
  return undefined;
}

function restyleElement<K extends string>(
  layer: ElementLayer<K>,
  style: ShapeStyle & TextStyle,
): ElementLayer<K> {
  const hook = (layer as unknown as Record<symbol, unknown>)[RESTYLE];
  if (typeof hook === 'function') {
    return (hook as (style: ShapeStyle & TextStyle) => ElementLayer<K>)(style);
  }
  return layer;
}

function wrapCamera(draw: Draw, camera: Camera | ((frame: Frame) => Camera)): Draw {
  return (frame) => {
    const value = typeof camera === 'function' ? camera(frame) : camera;
    frame.withCamera(value, () => draw(frame));
  };
}

function combinedTiming(
  name: string,
  windowEnd: number | undefined,
  inner: LayerTiming | undefined,
): LayerTiming | undefined {
  if (windowEnd === undefined && inner === undefined) {
    return undefined;
  }
  return {
    name,
    end: (markers) => {
      const innerEnd = inner === undefined ? -Infinity : inner.end(markers);
      if (windowEnd === undefined) {
        return innerEnd;
      }
      return Math.max(windowEnd, innerEnd);
    },
  };
}

function collectTrackRefs(value: unknown, refs: TimeRef[], seen: Set<object>): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return;
  }
  seen.add(value);
  const own = (value as Record<symbol, unknown>)[TRACK_REFS];
  if (Array.isArray(own)) {
    refs.push(...(own as TimeRef[]));
    return;
  }
  for (const child of Object.values(value)) {
    collectTrackRefs(child, refs, seen);
  }
  collectTrackRefs((value as Record<symbol, unknown>)[LAYER_OPTIONS], refs, seen);
}

function validateTrackRefs<K extends string>(
  layer: Layer<K>,
  markers: MarkerSource,
  context?: string,
): void {
  const refs: TimeRef[] = [];
  collectTrackRefs(layer, refs, new Set());
  for (const ref of refs) {
    resolveMarkerTime(ref, markers, context);
  }
}

function attachTiming(draw: Draw, timing: LayerTiming | undefined): void {
  if (timing !== undefined) {
    Object.defineProperty(draw, LAYER_TIMING, { value: timing, enumerable: false });
  }
}

interface ElementPlans {
  enter: TransitionPlan;
  exit: TransitionPlan;
  exitEnd?: number;
}

function elementPlans<K extends string>(
  timing: ElementTiming<K>,
  start: number,
  exitStart: number | undefined,
  ctx: CompileContext<K>,
): ElementPlans {
  const enterValue = timing.enter ?? defaultEnter(timing.at, start);
  const exitValue = timing.exit ?? defaultExit(exitStart);
  const enter = planTransition(
    enterValue,
    timing.enter === undefined ? DEFAULT_TRANSITION_LIFETIME : DEFAULT_TRANSITION_DURATION,
    ctx.markers,
    ctx.context,
  );
  const exit = planTransition(
    exitValue,
    timing.exit === undefined ? DEFAULT_TRANSITION_LIFETIME : DEFAULT_TRANSITION_DURATION,
    ctx.markers,
    ctx.context,
  );
  return {
    enter,
    exit,
    exitEnd: exitStart === undefined ? undefined : exitStart + exit.delay + exit.duration,
  };
}

function resolvedElementTiming<K extends string>(
  plans: ElementPlans,
  timing: ElementTiming<K>,
  start: number,
  exitStart: number | undefined,
): LayerTimingOptions<K> {
  const resolved: LayerTimingOptions<K> = {
    at: start,
    enter: planToSpec<K>(plans.enter),
    exit: planToSpec<K>(plans.exit),
  };
  if (exitStart !== undefined) {
    resolved.until = exitStart;
  }
  if (timing.alpha !== undefined) {
    resolved.alpha = timing.alpha;
  }
  if (timing.when !== undefined) {
    resolved.when = timing.when;
  }
  return resolved;
}

function elementScene<K extends string>(
  timing: ElementTiming<K>,
  outRef: TimeRef<K> | undefined,
  wrapped: Draw,
): Scene {
  const sceneValue: Scene = { in: timing.at ?? 0, fadeIn: 0, fadeOut: 0, draw: wrapped };
  if (timing.name !== undefined) {
    sceneValue.name = timing.name;
  }
  if (outRef !== undefined) {
    sceneValue.out = outRef;
  }
  return sceneValue;
}

function buildElementScene<K extends string>(
  layer: ElementLayer<K>,
  ctx: CompileContext<K>,
  timing: ElementTiming<K>,
): Scene {
  const start =
    timing.at === undefined ? 0 : resolveMarkerTime(timing.at, ctx.markers, ctx.context);
  const exitStart = resolveExitStart(timing, start, ctx.markers, ctx.context);
  const plans = elementPlans(timing, start, exitStart, ctx);
  const outRef = exitOutRef(timing, start, plans.exit.delay + plans.exit.duration, ctx);
  const restyled = ctx.style === undefined ? layer : restyleElement(layer, ctx.style);
  const baseDraw: Draw = (frame) => restyled.draw(frame);
  const innerTiming = (restyled.draw as TimedLayer)[LAYER_TIMING];
  const cameraDraw = ctx.camera === undefined ? baseDraw : wrapCamera(baseDraw, ctx.camera);
  const resolvedTiming = resolvedElementTiming(plans, timing, start, exitStart);
  const wrapped = withTransition(cameraDraw, resolvedTiming);
  const name = timing.name ?? layer.kind ?? innerTiming?.name ?? 'layer';
  attachTiming(wrapped, combinedTiming(name, plans.exitEnd, innerTiming));
  return elementScene(timing, outRef, wrapped);
}

function compileElement<K extends string>(layer: ElementLayer<K>, ctx: CompileContext<K>): Scene {
  validateTrackRefs(layer, ctx.markers, ctx.context);
  return buildElementScene(layer, ctx, effectiveTiming(layer, ctx));
}

function flattenLayers<K extends string>(layers: readonly Layer<K>[]): Layer<K>[] {
  const result: Layer<K>[] = [];
  for (const layer of layers) {
    if (Array.isArray(layer)) {
      result.push(...flattenLayers(layer as readonly Layer<K>[]));
    } else {
      result.push(layer);
    }
  }
  return result;
}

function groupUntil<K extends string>(
  layer: GroupLayer<K>,
  ctx: CompileContext<K>,
  start: number,
): TimeRef<K> | undefined {
  if (layer.until !== undefined) {
    resolveMarkerTime(layer.until, ctx.markers, ctx.context);
    return layer.until;
  }
  if (layer.dur !== undefined) {
    return start + layer.dur;
  }
  return ctx.until;
}

function legacyDraw<K extends string>(child: Layer<K>): Draw {
  if (typeof child === 'function') {
    return child as Draw;
  }
  const runner = sequence([child as SceneLayer]);
  return (frame) => runner(frame);
}

function childBase<K extends string>(
  base: TimeRef<K> | undefined,
  offset: number,
  markers: MarkerSource,
  context?: string,
): TimeRef<K> | undefined {
  if (base === undefined) {
    return offset === 0 ? undefined : offset;
  }
  return shiftTimeRef(base, offset, markers, context);
}

function hasInheritedContext<K extends string>(ctx: CompileContext<K>): boolean {
  const values = [
    ctx.baseAt,
    ctx.until,
    ctx.enter,
    ctx.exit,
    ctx.camera,
    ctx.alpha,
    ctx.when,
    ctx.style,
  ];
  return values.some((value) => value !== undefined);
}

function compileLegacyChild<K extends string>(
  child: Layer<K>,
  ctx: CompileContext<K>,
): LegacyLayer {
  if (!hasInheritedContext(ctx)) {
    return child as LegacyLayer;
  }
  const synthetic: ElementLayer<K> = {
    [LAYER_ELEMENT]: true,
    kind: typeof child === 'function' ? 'draw' : 'layer',
    draw: legacyDraw(child),
  };
  return compileElement(synthetic, ctx);
}

function hasExplicitAt<K extends string>(child: Layer<K>): boolean {
  if (isElementLayer(child) || isGroupLayer(child)) {
    return child.at !== undefined;
  }
  return false;
}

function compileGroupChild<K extends string>(
  child: Layer<K>,
  ctx: CompileContext<K>,
  index: number,
  stagger: number,
): LegacyLayer[] {
  const offset = hasExplicitAt(child) ? 0 : index * stagger;
  const baseAt = hasExplicitAt(child)
    ? ctx.baseAt
    : childBase(ctx.baseAt, offset, ctx.markers, ctx.context);
  const childCtx: CompileContext<K> = { ...ctx, baseAt };
  if (isGroupLayer(child)) {
    return compileGroup(child, childCtx);
  }
  if (isElementLayer(child)) {
    return [compileElement(child, childCtx)];
  }
  return [compileLegacyChild(child, childCtx)];
}

function nextGroupContext<K extends string>(
  layer: GroupLayer<K>,
  ctx: CompileContext<K>,
  groupAt: TimeRef<K> | undefined,
  until: TimeRef<K> | undefined,
): CompileContext<K> {
  return {
    markers: ctx.markers,
    context: ctx.context,
    baseAt: groupAt,
    until,
    enter: layer.enter ?? ctx.enter,
    exit: layer.exit ?? ctx.exit,
    style: mergeStyle(ctx.style, layer.style),
    camera: layer.camera ?? ctx.camera,
    alpha: combineAlpha(ctx.alpha, layer.alpha),
    when: combineWhen(ctx.when, layer.when),
  };
}

function compileGroup<K extends string>(
  layer: GroupLayer<K>,
  ctx: CompileContext<K>,
): LegacyLayer[] {
  validateTrackRefs(layer, ctx.markers, ctx.context);
  if (layer.at !== undefined) {
    resolveMarkerTime(layer.at, ctx.markers, ctx.context);
  }
  const groupAt = layer.at ?? ctx.baseAt;
  const start = groupAt === undefined ? 0 : resolveMarkerTime(groupAt, ctx.markers, ctx.context);
  const until = groupUntil(layer, ctx, start);
  const next = nextGroupContext(layer, ctx, groupAt, until);
  const stagger = layer.stagger ?? 0;
  return flattenLayers(layer.layers).flatMap((child, index) =>
    compileGroupChild(child, next, index, stagger),
  );
}

function containsDescriptor<K extends string>(layer: Layer<K>): boolean {
  if (Array.isArray(layer)) {
    return layer.some((child) => containsDescriptor(child as Layer<K>));
  }
  return isElementLayer(layer) || isGroupLayer(layer);
}

function compileList<K extends string>(
  layers: readonly Layer<K>[],
  markers: MarkerSource,
  context?: string,
): LegacyLayer[] {
  const result: LegacyLayer[] = [];
  for (const layer of layers) {
    if (Array.isArray(layer) && !isWindow(layer)) {
      result.push(...compileList(layer as readonly Layer<K>[], markers, context));
      continue;
    }
    if (isGroupLayer(layer)) {
      result.push(...compileGroup(layer, { markers, context }));
      continue;
    }
    if (isElementLayer(layer)) {
      result.push(compileElement(layer, { markers, context }));
      continue;
    }
    result.push(layer as LegacyLayer);
  }
  return result;
}

export function compileLayer<K extends string = string>(
  layer: Layer<K>,
  markers: MarkerSource = {},
  context?: string,
): LegacyLayer {
  if (!containsDescriptor(layer)) {
    return layer as LegacyLayer;
  }
  if (Array.isArray(layer) && !isElementLayer(layer) && !isGroupLayer(layer)) {
    return compileList(layer as readonly Layer<K>[], markers, context);
  }
  if (isGroupLayer(layer)) {
    return compileGroup(layer, { markers, context });
  }
  if (isElementLayer(layer)) {
    return compileElement(layer, { markers, context });
  }
  return layer as LegacyLayer;
}
