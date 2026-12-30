/** @layout Declarative extruded 3D building and prism layers over the perspective camera */

import { type Animatable, resolveAnimatable, VALUE_TRACK } from '../core/animatable.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import { drawExtrude, drawPrism, type ExtrudeOptions, type PrismOptions } from '../draw/extrude.ts';
import type { GeoJSON } from '../map/geojson.ts';

const LAYER_OPTIONS = Symbol.for('video.layer.options');
const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

export type PrismLayerOptions<K extends string = string> = Omit<PrismOptions, 'height'> & {
  height: Animatable<number, K>;
} & LayerTimingOptions<K>;

export type ExtrudeLayerOptions<K extends string = string> = ExtrudeOptions & LayerTimingOptions<K>;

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

function extractTiming<K extends string>(
  options: Record<string, unknown>,
): {
  timing: LayerTimingOptions<K>;
  rest: Record<string, unknown>;
} {
  const timing: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (TIMING_KEYS.has(key)) {
      timing[key] = value;
    } else {
      rest[key] = value;
    }
  }
  return { timing: timing as LayerTimingOptions<K>, rest };
}

function isTrack(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<symbol, unknown>)[VALUE_TRACK] === true
  );
}

function resolveTracks(fields: Record<string, unknown>, frame: Frame): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      resolved[key] = isTrack(value)
        ? resolveAnimatable(value as Animatable<unknown>, frame)
        : value;
    }
  }
  return resolved;
}

function resolveAnimatableFields(
  fields: Record<string, unknown>,
  frame: Frame,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      resolved[key] = resolveAnimatable(value as Animatable<unknown>, frame);
    }
  }
  return resolved;
}

export function prism<K extends string = string>(options: PrismLayerOptions<K>): ElementLayer<K> {
  const { timing, rest } = extractTiming<K>({ ...options });
  return makeElement<K>(
    'prism',
    timing,
    (frame) => {
      drawPrism(frame, resolveAnimatableFields(rest, frame) as unknown as PrismOptions);
    },
    { ...options },
  );
}

export function extrude<K extends string = string>(
  data: GeoJSON,
  options: ExtrudeLayerOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = extractTiming<K>({ ...options });
  return makeElement<K>(
    'extrude',
    timing,
    (frame) => {
      drawExtrude(frame, data, resolveTracks(rest, frame) as ExtrudeOptions);
    },
    { ...options },
  );
}
