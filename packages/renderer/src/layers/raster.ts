/** @layout Declarative raster imagery layer: world-space equirectangular imagery */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import type { LoadedRaster } from '../core/raster.ts';
import { isAttributed } from '../draw/attribution.ts';
import { drawRaster, type RasterStyle } from '../draw/raster.ts';

const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

export interface RasterLayerOptions<K extends string = string>
  extends Omit<RasterStyle, 'alpha'>, LayerTimingOptions<K> {
  alpha?: Animatable<number, K>;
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

function creditStock(frame: Frame, raster: LoadedRaster): void {
  if (isAttributed(raster)) {
    frame.credit(raster);
  }
}

export function raster<K extends string = string>(
  image: LoadedRaster,
  options: RasterLayerOptions<K> = {},
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options as unknown as Record<string, unknown>);
  return {
    ...timing,
    [LAYER_ELEMENT]: true,
    kind: 'raster',
    draw: (frame) => {
      creditStock(frame, image);
      drawRaster(frame, image, resolveFields(rest, frame));
    },
  };
}
