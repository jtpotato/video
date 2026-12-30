/** @layout Declarative extruded 3D prism and building layers over the perspective camera */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import {
  drawExtrude,
  drawPrism,
  type ExtrudeBuilding,
  type ExtrudeOptions,
  type Footprint,
  type PrismOptions,
  type RiseOptions,
} from '../map/extrude.ts';

const RESTYLE = Symbol.for('video.layer.restyle');
const LAYER_OPTIONS = Symbol.for('video.layer.options');
const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

interface PrismAnimatable<K extends string> {
  base?: Animatable<number, K>;
  fill?: Animatable<string, K>;
  stroke?: Animatable<string, K>;
  lineWidth?: Animatable<number, K>;
  progress?: Animatable<number, K>;
  walls?: Animatable<boolean, K>;
  lighting?: Animatable<number, K>;
  light?: Animatable<Vec2, K>;
}

export type PrismLayerOptions<K extends string = string> = Omit<
  PrismOptions,
  | 'height'
  | 'base'
  | 'fill'
  | 'stroke'
  | 'lineWidth'
  | 'alpha'
  | 'progress'
  | 'walls'
  | 'lighting'
  | 'light'
> & { height: Animatable<number, K> } & PrismAnimatable<K> &
  LayerTimingOptions<K>;

export type ExtrudeLayerOptions<K extends string = string> = Omit<
  ExtrudeOptions,
  | 'height'
  | 'base'
  | 'fill'
  | 'stroke'
  | 'lineWidth'
  | 'alpha'
  | 'progress'
  | 'walls'
  | 'lighting'
  | 'light'
> & {
  height?: Animatable<number, K>;
} & PrismAnimatable<K> & { rise?: RiseOptions } & LayerTimingOptions<K>;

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

function withRestyle<K extends string>(
  element: ElementLayer<K>,
  rebuild: (style: Record<string, unknown>) => ElementLayer<K>,
): ElementLayer<K> {
  Object.defineProperty(element, RESTYLE, { value: rebuild, enumerable: false });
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

function resolveFields(fields: Record<string, unknown>, frame: Frame): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      resolved[key] = resolveAnimatable(value as Animatable<unknown>, frame);
    }
  }
  return resolved;
}

export function prism<K extends string = string>(
  footprint: Footprint,
  options: PrismLayerOptions<K>,
): ElementLayer<K> {
  const own = { ...options } as unknown as Record<string, unknown>;
  const build = (fields: Record<string, unknown>): ElementLayer<K> => {
    const { timing, rest } = extractTiming<K>(fields);
    const element = makeElement<K>(
      'prism',
      timing,
      (frame) => {
        drawPrism(frame, footprint, resolveFields(rest, frame) as unknown as PrismOptions);
      },
      fields,
    );
    return withRestyle(element, (style) => build({ ...style, ...own }));
  };
  return build(own);
}

export function extrude<K extends string = string>(
  buildings: readonly ExtrudeBuilding[],
  options: ExtrudeLayerOptions<K> = {},
): ElementLayer<K> {
  const own = { ...options } as unknown as Record<string, unknown>;
  const build = (fields: Record<string, unknown>): ElementLayer<K> => {
    const { timing, rest } = extractTiming<K>(fields);
    const element = makeElement<K>(
      'extrude',
      timing,
      (frame) => {
        drawExtrude(frame, buildings, resolveFields(rest, frame) as unknown as ExtrudeOptions);
      },
      fields,
    );
    return withRestyle(element, (style) => build({ ...style, ...own }));
  };
  return build(own);
}
