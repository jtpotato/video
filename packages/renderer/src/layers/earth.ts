/** @layout Declarative photoreal Earth layer driven by day and night equirectangular rasters */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import type { RasterPixels } from '../core/raster.ts';
import { drawEarth, type EarthDrawOptions, type EarthSunSource } from '../draw/earth.ts';
import type { LonLat } from '../map/projection.ts';

const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

export interface EarthLayerOptions<K extends string = string> extends LayerTimingOptions<K> {
  day?: RasterPixels;
  night?: RasterPixels;
  center?: Animatable<LonLat, K>;
  rotation?: Animatable<number, K>;
  tilt?: Animatable<number, K>;
  radius?: Animatable<number, K>;
  distance?: Animatable<number, K>;
  x?: Animatable<number, K>;
  y?: Animatable<number, K>;
  sun?: EarthSunSource;
  dayGain?: number;
  nightGain?: number;
  nightTint?: string;
  exposure?: number;
  ambient?: number;
  atmosphere?: number;
  limb?: number;
  halo?: number;
  bloom?: number;
}

function splitTiming<K extends string>(
  options: Record<string, unknown>,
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

export function earth<K extends string = string>(options: EarthLayerOptions<K>): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options as unknown as Record<string, unknown>);
  return {
    ...timing,
    [LAYER_ELEMENT]: true,
    kind: 'earth',
    draw: (frame) => {
      drawEarth(frame, resolveFields(rest, frame) as unknown as EarthDrawOptions);
    },
  };
}
