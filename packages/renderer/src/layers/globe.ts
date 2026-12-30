/** @layout Declarative orthographic globe layer */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import { isAttributed } from '../draw/attribution.ts';
import {
  drawGlobe,
  drawGlobeLights,
  type GlobeArc,
  type GlobeDayNight,
  type GlobeDrawOptions,
  type GlobeLightsOptions,
  type GlobePoint,
  type GlobeWorld,
  isFeatureCollection,
} from '../draw/globe.ts';
import type { LonLat } from '../map/projection.ts';

const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

export interface GlobeViewLayerOptions<K extends string = string> {
  center?: Animatable<LonLat, K>;
  rotation?: Animatable<number, K>;
  tilt?: Animatable<number, K>;
  radius?: Animatable<number, K>;
  x?: Animatable<number, K>;
  y?: Animatable<number, K>;
}

export interface GlobeArcOptions<K extends string = string> extends Omit<GlobeArc, 'progress'> {
  progress?: Animatable<number, K>;
}

export interface GlobeLayerOptions<K extends string = string>
  extends GlobeViewLayerOptions<K>, LayerTimingOptions<K> {
  world: GlobeWorld;
  sphere?: string | false;
  land?: string;
  borders?: string | false;
  grid?: string | false;
  gridStep?: number;
  glow?: string | false;
  arcs?: readonly GlobeArcOptions<K>[];
  points?: readonly GlobePoint[];
  labels?: boolean;
  dayNight?: GlobeDayNight;
}

export interface GlobeLightsLayerOptions<K extends string = string>
  extends GlobeViewLayerOptions<K>, LayerTimingOptions<K> {
  points: readonly GlobePoint[];
  dayNight?: GlobeDayNight;
  labels?: boolean;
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

function resolveArcs<K extends string>(
  arcs: readonly GlobeArcOptions<K>[] | undefined,
  frame: Frame,
): GlobeArc[] | undefined {
  return arcs?.map((arc) => ({
    ...arc,
    progress: arc.progress === undefined ? 1 : resolveAnimatable(arc.progress, frame),
  }));
}

function worldCreditSource(world: GlobeWorld): unknown {
  return isFeatureCollection(world) ? world : (world.land ?? world.countries);
}

export function globe<K extends string = string>(options: GlobeLayerOptions<K>): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options as unknown as Record<string, unknown>);
  const { world, arcs, ...fields } = rest;
  const source = world as GlobeWorld;
  return {
    ...timing,
    [LAYER_ELEMENT]: true,
    kind: 'globe',
    draw: (frame) => {
      const credited = worldCreditSource(source);
      if (isAttributed(credited)) {
        frame.credit(credited);
      }
      const resolved = resolveFields(fields, frame);
      resolved.arcs = resolveArcs(arcs as readonly GlobeArcOptions<K>[] | undefined, frame);
      drawGlobe(frame, source, resolved as GlobeDrawOptions);
    },
  };
}

export function lights<K extends string = string>(
  options: GlobeLightsLayerOptions<K>,
): ElementLayer<K> {
  const { timing, rest } = splitTiming<K>(options as unknown as Record<string, unknown>);
  const { points, ...fields } = rest;
  return {
    ...timing,
    [LAYER_ELEMENT]: true,
    kind: 'lights',
    draw: (frame) => {
      const resolved = resolveFields(fields, frame);
      resolved.points = points;
      drawGlobeLights(frame, resolved as unknown as GlobeLightsOptions);
    },
  };
}
