/** @layout Declarative solar terminator layer */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import type { TimeRef } from '../core/timeline.ts';
import { drawTerminator, type TerminatorDrawOptions } from '../draw/terminator.ts';
import type { GlobeViewLayerOptions } from './globe.ts';

const TIMING_KEYS = new Set(['dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

export interface TerminatorLayerOptions<K extends string = string>
  extends GlobeViewLayerOptions<K>, Omit<LayerTimingOptions<K>, 'at'> {
  at: string;
  start?: TimeRef<K>;
  speed?: number;
  night?: string;
  day?: string;
  line?: string | false;
  lineWidth?: number;
  softness?: number;
}

function splitOptions<K extends string>(
  options: TerminatorLayerOptions<K>,
): { timing: LayerTimingOptions<K>; rest: Record<string, unknown> } {
  const timing: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (TIMING_KEYS.has(key)) {
      timing[key] = value;
    } else {
      rest[key] = value;
    }
  }
  if (options.start !== undefined) {
    timing.at = options.start;
  }
  delete rest.start;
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

export function terminator<K extends string = string>(
  options: TerminatorLayerOptions<K>,
): ElementLayer<K> {
  const { timing, rest } = splitOptions<K>(options);
  return {
    ...timing,
    [LAYER_ELEMENT]: true,
    kind: 'terminator',
    draw: (frame) => {
      drawTerminator(frame, resolveFields(rest, frame) as unknown as TerminatorDrawOptions);
    },
  };
}
