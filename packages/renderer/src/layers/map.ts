/** @layout Declarative map layers mirroring Frame route, marker, pin, callout, transit, journey, and geology */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import type { TimeRef } from '../core/timeline.ts';
import type { GeoJSON } from '../map/geojson.ts';
import type { GeologyOptions } from '../map/geology.ts';
import { type JourneyInput, journeyLayer, type JourneyLayerOptions } from '../map/journey.ts';
import {
  type CalloutOptions,
  type MarkerOptions,
  type PinOptions,
  type RouteOptions,
} from '../map/overlay.ts';
import type { LonLat } from '../map/projection.ts';
import { type ArrivalOptions, type StationOptions, type TrackOptions } from '../map/transit.ts';

const RESTYLE = Symbol.for('video.layer.restyle');
const LAYER_OPTIONS = Symbol.for('video.layer.options');
const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);

export type RouteLayerOptions<K extends string = string> = Omit<
  RouteOptions,
  'points' | 'alpha' | 'progress' | 'color'
> & {
  progress?: Animatable<number, K>;
  color?: Animatable<string, K>;
} & LayerTimingOptions<K>;

export type MarkerLayerOptions<K extends string = string> = Omit<
  MarkerOptions,
  'location' | 'label' | 'alpha' | 'radius' | 'size' | 'pulse' | 'color' | 'fill'
> & {
  radius?: Animatable<number, K>;
  size?: Animatable<number, K>;
  pulse?: Animatable<number, K>;
  color?: Animatable<string, K>;
  fill?: Animatable<string, K>;
} & LayerTimingOptions<K>;

export type PinLayerOptions<K extends string = string> = Omit<
  PinOptions,
  'location' | 'label' | 'alpha' | 'pulse' | 'size' | 'color' | 'ring'
> & {
  size?: Animatable<number, K>;
  color?: Animatable<string, K>;
  ring?: Animatable<string, K>;
  pulse?: Animatable<number, K>;
} & LayerTimingOptions<K>;

export type CalloutLayerOptions<K extends string = string> = Omit<
  CalloutOptions,
  'at' | 'text' | 'alpha' | 'color' | 'fontSize' | 'size'
> & {
  geo?: boolean;
  color?: Animatable<string, K>;
  fontSize?: Animatable<number, K>;
  size?: Animatable<number, K>;
} & LayerTimingOptions<K>;

export type StationLayerOptions<K extends string = string> = Omit<
  StationOptions,
  'location' | 'label' | 'alpha' | 'pulse' | 'radius' | 'color' | 'fill'
> & {
  radius?: Animatable<number, K>;
  color?: Animatable<string, K>;
  fill?: Animatable<string, K>;
  pulse?: Animatable<number, K>;
} & LayerTimingOptions<K>;

export type TrackLayerOptions<K extends string = string> = Omit<
  TrackOptions,
  'points' | 'alpha' | 'progress' | 'color'
> & {
  progress?: Animatable<number, K>;
  color?: Animatable<string, K>;
} & LayerTimingOptions<K>;

export type ArrivalLayerOptions<K extends string = string> = Omit<
  ArrivalOptions,
  'points' | 'alpha' | 'start'
> & {
  start?: TimeRef<K>;
} & LayerTimingOptions<K>;

function makeElement<K extends string>(
  kind: string,
  timing: LayerTimingOptions<K>,
  draw: (frame: Frame) => void,
  options?: Record<string, unknown>,
): ElementLayer<K> {
  const element: ElementLayer<K> = { ...timing, [LAYER_ELEMENT]: true, kind, draw };
  if (options !== undefined) {
    Object.defineProperty(element, LAYER_OPTIONS, { value: options, enumerable: false });
  }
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

function buildMapLayer<K extends string>(
  kind: string,
  own: Record<string, unknown>,
  draw: (frame: Frame, rest: Record<string, unknown>) => void,
  restyle = true,
): ElementLayer<K> {
  const build = (options: Record<string, unknown>): ElementLayer<K> => {
    const { timing, rest } = extractTiming<K>(options);
    const element = makeElement(
      kind,
      timing,
      (frame) => {
        draw(frame, resolveFields(rest, frame));
      },
      options,
    );
    return restyle ? withRestyle(element, (style) => build({ ...style, ...own })) : element;
  };
  return build(own);
}

function labelOptions(
  label: string | object | undefined,
  options: object | undefined,
): Record<string, unknown> {
  if (typeof label === 'string') {
    return { ...(options ?? {}), label };
  }
  return { ...((label ?? options) as object | undefined) };
}

export function route<K extends string = string>(
  points: LonLat[],
  options: RouteLayerOptions<K> = {},
): ElementLayer<K> {
  const own = { ...options } as unknown as Record<string, unknown>;
  return buildMapLayer<K>('route', own, (frame, rest) => {
    frame.route(points, rest as Omit<RouteOptions, 'points'>);
  });
}

export function marker<K extends string = string>(
  location: LonLat,
  label?: string | MarkerLayerOptions<K>,
  options?: Omit<MarkerLayerOptions<K>, 'location' | 'label'>,
): ElementLayer<K> {
  const own = labelOptions(label, options);
  return buildMapLayer<K>('marker', own, (frame, rest) => {
    const { label: text, ...markerOptions } = rest;
    if (typeof text === 'string') {
      frame.marker(location, text, markerOptions as Omit<MarkerOptions, 'location' | 'label'>);
    } else {
      frame.marker(location, { ...markerOptions, location } as MarkerOptions);
    }
  });
}

export function pin<K extends string = string>(
  location: LonLat,
  label?: string | PinLayerOptions<K>,
  options?: Omit<PinLayerOptions<K>, 'location' | 'label'>,
): ElementLayer<K> {
  const own = labelOptions(label, options);
  return buildMapLayer<K>('pin', own, (frame, rest) => {
    const { label: text, ...pinOptions } = rest;
    if (typeof text === 'string') {
      frame.pin(location, text, pinOptions as Omit<PinOptions, 'location' | 'label'>);
    } else {
      frame.pin(location, { ...pinOptions, location } as PinOptions);
    }
  });
}

export function callout<K extends string = string>(
  anchor: Vec2 | LonLat,
  value: string,
  options: CalloutLayerOptions<K> = {},
): ElementLayer<K> {
  const own = { ...options } as unknown as Record<string, unknown>;
  return buildMapLayer<K>('callout', own, (frame, rest) => {
    const { geo, ...calloutOptions } = rest;
    const at = geo === true ? frame.screen(anchor as LonLat) : (anchor as Vec2);
    frame.callout(at, value, calloutOptions as Omit<CalloutOptions, 'at' | 'text'>);
  });
}

export function station<K extends string = string>(
  location: LonLat,
  label?: string | StationLayerOptions<K>,
  options?: Omit<StationLayerOptions<K>, 'location' | 'label'>,
): ElementLayer<K> {
  const own = labelOptions(label, options);
  return buildMapLayer<K>('station', own, (frame, rest) => {
    const { label: text, ...stationOptions } = rest;
    if (typeof text === 'string') {
      frame.station(location, text, stationOptions as Omit<StationOptions, 'location' | 'label'>);
    } else {
      frame.station(location, { ...stationOptions, location } as StationOptions);
    }
  });
}

export function track<K extends string = string>(
  points: LonLat[],
  options: TrackLayerOptions<K> = {},
): ElementLayer<K> {
  const own = { ...options } as unknown as Record<string, unknown>;
  return buildMapLayer<K>('track', own, (frame, rest) => {
    frame.track(points, rest as Omit<TrackOptions, 'points'>);
  });
}

export function journey<K extends string = string>(
  input: JourneyInput,
  options: Omit<JourneyLayerOptions, 'alpha'> & LayerTimingOptions<K> = {},
): ElementLayer<K> {
  const own = { ...options } as unknown as Record<string, unknown>;
  const { timing, rest } = extractTiming<K>(own);
  const inner = journeyLayer(input, rest as JourneyLayerOptions);
  return makeElement('journey', timing, inner, { alpha: timing.alpha, when: timing.when });
}

export function arrival<K extends string = string>(
  points: LonLat[],
  options: ArrivalLayerOptions<K>,
): ElementLayer<K> {
  const own = { ...options } as unknown as Record<string, unknown>;
  return buildMapLayer<K>(
    'arrival',
    own,
    (frame, rest) => {
      const start = rest.start === undefined ? (options.at ?? 0) : rest.start;
      frame.arrival(points, {
        ...(rest as Omit<ArrivalOptions, 'points' | 'start'>),
        start: start as TimeRef,
      });
    },
    false,
  );
}

export function geology<K extends string = string>(
  data: GeoJSON,
  options: Omit<GeologyOptions, 'alpha'> & LayerTimingOptions<K>,
): ElementLayer<K> {
  const own = { ...options } as unknown as Record<string, unknown>;
  return buildMapLayer<K>(
    'geology',
    own,
    (frame, rest) => {
      frame.geology(data, rest as unknown as GeologyOptions);
    },
    false,
  );
}
