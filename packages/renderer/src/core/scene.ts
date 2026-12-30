/** @layout Scene windows, sequence composition, reveal helpers, and scene-tree walking */

import { type Easing, fadeWindow } from './animation.ts';
import type { Frame } from './frame.ts';
import type { Layer } from './layer.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from './timeline.ts';

export type { RelativeTime, TimeRef } from './timeline.ts';

export interface RevealOptions {
  in?: TimeRef;
  out?: TimeRef;
  fadeIn?: number;
  fadeOut?: number;
  ease?: Easing;
}

export interface Scene extends RevealOptions {
  name?: string;
  draw: (frame: Frame) => void;
}

export type Draw = (frame: Frame) => void;

export type SceneWindow<K extends string = string> =
  | [inAt: TimeRef<K>, draw: Draw]
  | [inAt: TimeRef<K>, outAt: TimeRef<K>, draw: Draw]
  | [inAt: TimeRef<K>, outAt: TimeRef<K>, draw: Draw, fade: [fadeIn: number, fadeOut: number]];

export type SceneLayer<K extends string = string> = Layer<K> | SceneLayer<K>[];

export const SEQUENCE_LAYERS: unique symbol = Symbol('video.sequenceLayers');

export type SequencedDraw = Draw & {
  readonly [SEQUENCE_LAYERS]?: readonly (Scene | Draw)[];
};

export interface SceneTreeEntry {
  scene?: Scene;
  draw: Draw;
  path: number[];
}

export interface SceneTimeRef {
  ref: TimeRef;
  field: 'in' | 'out';
  path: number[];
  scene?: Scene;
}

function resolveTime(frame: Frame, ref: TimeRef): number {
  return resolveMarkerTime(ref, frame.markers);
}

function isTimeRef(value: unknown): value is TimeRef {
  if (typeof value === 'number' || typeof value === 'string') {
    return true;
  }
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'string' &&
    typeof value[1] === 'number'
  );
}

export function isWindow(value: unknown): value is SceneWindow {
  if (!Array.isArray(value) || !isTimeRef(value[0]) || value.length < 2 || value.length > 4) {
    return false;
  }
  return typeof (value.length === 4 ? value[2] : value[value.length - 1]) === 'function';
}

function isScene(value: unknown): value is Scene {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Scene).draw === 'function'
  );
}

function windowToScene(window: SceneWindow): Scene {
  if (window.length === 2) {
    return { in: window[0], draw: window[1] };
  }
  if (window.length === 3) {
    return { in: window[0], out: window[1], draw: window[2] };
  }
  return {
    in: window[0],
    out: window[1],
    draw: window[2],
    fadeIn: window[3][0],
    fadeOut: window[3][1],
  };
}

function sequenceLayersOf(layer: unknown): readonly (Scene | Draw)[] | undefined {
  if (typeof layer !== 'function') {
    return undefined;
  }
  return (layer as SequencedDraw)[SEQUENCE_LAYERS];
}

export function revealAlpha(frame: Frame, options: RevealOptions): number {
  const inAt = resolveTime(frame, options.in ?? 0);
  const outAt = options.out === undefined ? Infinity : resolveTime(frame, options.out);
  return fadeWindow(frame.time, {
    inAt,
    inDuration: options.fadeIn ?? 0.5,
    outAt,
    outDuration: options.fadeOut ?? 0.5,
    ease: options.ease,
  });
}

export function reveal(frame: Frame, options: RevealOptions, draw: () => void): void {
  const alpha = revealAlpha(frame, options);
  if (alpha <= 0) {
    return;
  }
  frame.withAlpha(alpha, draw);
}

function isRevealOptions(value: TimeRef | RevealOptions): value is RevealOptions {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function scene(inAt: TimeRef, draw: Draw): Scene;
export function scene(inAt: TimeRef, outAt: TimeRef, draw: Draw): Scene;
export function scene(options: RevealOptions & { name?: string }, draw: Draw): Scene;
export function scene(a: TimeRef | RevealOptions, b: TimeRef | Draw, c?: Draw): Scene {
  if (isRevealOptions(a)) {
    return { ...a, draw: b as Draw };
  }
  if (typeof b === 'function') {
    return { in: a, draw: b };
  }
  return { in: a, out: b, draw: c! };
}

function flatten(layers: SceneLayer[]): (Scene | Draw)[] {
  const result: (Scene | Draw)[] = [];
  for (const layer of layers) {
    if (isWindow(layer)) {
      result.push(windowToScene(layer));
    } else if (Array.isArray(layer)) {
      result.push(...flatten(layer));
    } else if (typeof layer === 'function' && sequenceLayersOf(layer) !== undefined) {
      result.push(...sequenceLayersOf(layer)!);
    } else {
      result.push(layer as Scene | Draw);
    }
  }
  return result;
}

export function sequence(...layers: SceneLayer[]): SequencedDraw {
  const ordered = flatten(layers);
  const draw: Draw = (frame) => {
    for (const layer of ordered) {
      if (typeof layer === 'function') {
        layer(frame);
      } else {
        reveal(frame, layer, () => layer.draw(frame));
      }
    }
  };
  Object.defineProperty(draw, SEQUENCE_LAYERS, { value: ordered, enumerable: false });
  return draw as SequencedDraw;
}

function walkAt(layer: SceneLayer, path: number[], visit: (entry: SceneTreeEntry) => void): void {
  if (Array.isArray(layer)) {
    if (isWindow(layer)) {
      const sceneValue = windowToScene(layer);
      visit({ scene: sceneValue, draw: sceneValue.draw, path });
      return;
    }
    layer.forEach((child, index) => walkAt(child, [...path, index], visit));
    return;
  }
  if (typeof layer === 'function') {
    const nested = sequenceLayersOf(layer);
    if (nested !== undefined) {
      nested.forEach((child, index) => walkAt(child, [...path, index], visit));
      return;
    }
    visit({ draw: layer, path });
    return;
  }
  if (isScene(layer)) {
    visit({ scene: layer, draw: layer.draw, path });
  }
}

export function walkSceneTree(layer: SceneLayer, visit: (entry: SceneTreeEntry) => void): void {
  walkAt(layer, [], visit);
}

export function walkLayers(layer: SceneLayer, visit: (draw: Draw) => void): void {
  walkSceneTree(layer, (entry) => visit(entry.draw));
}

export function sceneTimeRefs(layer: SceneLayer): SceneTimeRef[] {
  const refs: SceneTimeRef[] = [];
  walkSceneTree(layer, (entry) => {
    if (entry.scene === undefined) {
      return;
    }
    for (const field of ['in', 'out'] as const) {
      const ref = entry.scene[field];
      if (ref !== undefined && typeof ref !== 'number') {
        refs.push({ ref, field, path: entry.path, scene: entry.scene });
      }
    }
  });
  return refs;
}

export function validateSceneTimes(
  layer: SceneLayer,
  markers: MarkerSource,
  context?: string,
): void {
  for (const ref of sceneTimeRefs(layer)) {
    resolveMarkerTime(ref.ref, markers, context);
  }
}
