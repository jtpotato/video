/** @layout Declarative photoreal Earth layer driven by day and night equirectangular rasters */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import { isAttributed } from '../draw/attribution.ts';
import {
  drawEarth,
  type EarthDrawOptions,
  type EarthSource,
  type EarthSunSource,
} from '../draw/earth.ts';
import type { LonLat } from '../map/projection.ts';

const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

export type EarthLayerOptions<K extends string = string> = LayerTimingOptions<K> &
  Omit<
    EarthDrawOptions,
    | 'center'
    | 'rotation'
    | 'tilt'
    | 'radius'
    | 'distance'
    | 'x'
    | 'y'
    | 'sun'
    | 'fov'
    | 'zoom'
    | 'glint'
  > & {
    center?: Animatable<LonLat, K>;
    rotation?: Animatable<number, K>;
    tilt?: Animatable<number, K>;
    radius?: Animatable<number, K>;
    distance?: Animatable<number, K>;
    fov?: Animatable<number, K>;
    zoom?: Animatable<number, K>;
    x?: Animatable<number, K>;
    y?: Animatable<number, K>;
    glint?: Animatable<number, K>;
    sun?: EarthSunSource;
  };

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

function creditRaster(frame: Frame, source: EarthSource | undefined): void {
  if (isAttributed(source)) {
    frame.credit(source);
  }
}

export function earth<K extends string = string>(options: EarthLayerOptions<K>): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options as unknown as Record<string, unknown>);
  const day = rest['day'] as EarthSource | undefined;
  const night = rest['night'] as EarthSource | undefined;
  delete rest['day'];
  delete rest['night'];
  return {
    ...timing,
    [LAYER_ELEMENT]: true,
    kind: 'earth',
    draw: (frame) => {
      creditRaster(frame, day);
      creditRaster(frame, night);
      const resolved = resolveFields(rest, frame);
      resolved['day'] = day;
      resolved['night'] = night;
      drawEarth(frame, resolved as unknown as EarthDrawOptions);
    },
  };
}
