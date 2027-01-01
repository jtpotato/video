/** @layout Animated translucent region fills with centroid wipe reveal and team borders */

import { type Animatable, resolveAnimatable } from '../core/animatable.ts';
import { clamp01, easeOutCubic } from '../core/animation.ts';
import type { Camera, Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { type ElementLayer, LAYER_ELEMENT, type LayerTimingOptions } from '../core/layer.ts';
import { resolveColour } from '../design/tokens.ts';
import type { DesignSystem } from '../design/types.ts';
import { drawGeoJSON, type GeoJSON, type GeoJSONFeature, type Position } from '../map/geojson.ts';
import { type LonLat, lonLatToWorld } from '../map/projection.ts';

const DEFAULT_FILL_ALPHA = 0.28;
const DEFAULT_BORDER_WIDTH = 3;
const DEFAULT_OUTLINE_WIDTH = 1;
const OUTLINE_ALPHA = 0.7;
const TIMING_KEYS = new Set(['at', 'dur', 'until', 'enter', 'exit', 'alpha', 'name', 'when']);
const RESTYLE = Symbol.for('video.layer.restyle');
const LAYER_OPTIONS = Symbol.for('video.layer.options');

export type RegionWipe = 'centroid' | LonLat;

export interface RegionFillOptions {
  progress?: number;
  delay?: number | ((feature: GeoJSONFeature, index: number) => number);
  stagger?: number;
  colour?: string;
  colours?:
    | Readonly<Record<string, string>>
    | ((feature: GeoJSONFeature, index: number) => string | undefined);
  colourProperty?: string;
  fillAlpha?: number;
  borderWidth?: number;
  outline?: boolean;
  outlineWidth?: number;
  wipe?: RegionWipe;
  camera?: Camera;
  design?: DesignSystem;
  alpha?: number;
  ease?: (progress: number) => number;
}

export type RegionFillLayerOptions<K extends string = string> = Omit<
  RegionFillOptions,
  'progress' | 'alpha'
> & {
  progress?: Animatable<number, K>;
} & LayerTimingOptions<K>;

function featureOf(data: GeoJSON): GeoJSONFeature {
  if ('type' in data && data.type === 'Feature') {
    return data;
  }
  if ('type' in data && data.type === 'FeatureCollection') {
    return data.features[0] ?? { type: 'Feature', geometry: null };
  }
  return { type: 'Feature', geometry: data as GeoJSONFeature['geometry'] };
}

function outerRings(feature: GeoJSONFeature): Position[][] {
  const geometry = feature.geometry;
  if (!geometry) {
    return [];
  }
  if (geometry.type === 'Polygon') {
    return geometry.coordinates.slice(0, 1);
  }
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates
      .map((polygon) => polygon[0] ?? [])
      .filter((ring) => ring.length > 0);
  }
  return [];
}

interface RingArea {
  area: number;
  cx: number;
  cy: number;
}

function ringArea(ring: Position[]): RingArea {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const cross = (a[0] as number) * (b[1] as number) - (b[0] as number) * (a[1] as number);
    area += cross;
    cx += ((a[0] as number) + (b[0] as number)) * cross;
    cy += ((a[1] as number) + (b[1] as number)) * cross;
  }
  return { area: area / 2, cx, cy };
}

function featureCentroid(feature: GeoJSONFeature): LonLat {
  let totalArea = 0;
  let x = 0;
  let y = 0;
  for (const ring of outerRings(feature)) {
    const entry = ringArea(ring);
    if (Math.abs(entry.area) < 1e-12) {
      continue;
    }
    totalArea += entry.area;
    x += entry.cx;
    y += entry.cy;
  }
  if (Math.abs(totalArea) > 1e-12) {
    return [x / (6 * totalArea), y / (6 * totalArea)];
  }
  const points = outerRings(feature).flat();
  if (points.length === 0) {
    return [0, 0];
  }
  const lon = points.reduce((sum, point) => sum + (point[0] as number), 0) / points.length;
  const lat = points.reduce((sum, point) => sum + (point[1] as number), 0) / points.length;
  return [lon, lat];
}

function propertyColour(feature: GeoJSONFeature, options: RegionFillOptions): string | undefined {
  const key = options.colourProperty ?? 'team';
  const properties = feature.properties ?? {};
  const raw = properties[key] ?? properties.colour ?? properties.color;
  if (typeof raw !== 'string') {
    return undefined;
  }
  if (options.colours && typeof options.colours !== 'function') {
    return options.colours[raw];
  }
  return raw;
}

function defaultColour(frame: Frame, options: RegionFillOptions): string {
  if (options.colour !== undefined) {
    return options.colour;
  }
  const design = options.design ?? frame.design;
  return design ? resolveColour(design, 'accent') : frame.theme.accent;
}

function regionColour(
  frame: Frame,
  feature: GeoJSONFeature,
  index: number,
  options: RegionFillOptions,
): string {
  const mapped =
    typeof options.colours === 'function'
      ? options.colours(feature, index)
      : propertyColour(feature, options);
  return mapped ?? defaultColour(frame, options);
}

function featureDelay(options: RegionFillOptions, feature: GeoJSONFeature, index: number): number {
  if (typeof options.delay === 'function') {
    return clamp01(options.delay(feature, index));
  }
  return clamp01((options.delay ?? 0) + (options.stagger ?? 0) * index);
}

function localProgress(progress: number, delay: number): number {
  if (progress <= 0 || delay >= 1) {
    return 0;
  }
  return clamp01((progress - delay) / Math.max(1e-6, 1 - delay));
}

function originScreen(
  feature: GeoJSONFeature,
  options: RegionFillOptions,
  frame: Frame,
  camera: Camera,
): Vec2 {
  const origin =
    options.wipe === undefined || options.wipe === 'centroid'
      ? featureCentroid(feature)
      : options.wipe;
  return frame.worldToScreen(lonLatToWorld(origin), camera);
}

function wipeRadius(feature: GeoJSONFeature, origin: Vec2, frame: Frame, camera: Camera): number {
  let radius = 0;
  for (const ring of outerRings(feature)) {
    for (const point of ring) {
      const screen = frame.worldToScreen(
        lonLatToWorld([point[0] as number, point[1] as number]),
        camera,
      );
      radius = Math.max(radius, Math.hypot(screen[0] - origin[0], screen[1] - origin[1]));
    }
  }
  return Math.max(radius, 1);
}

interface RegionDrawState {
  frame: Frame;
  options: RegionFillOptions;
  camera: Camera;
  colour: string;
}

function applyWipeClip(state: RegionDrawState, feature: GeoJSONFeature, local: number): void {
  const { frame, options, camera } = state;
  const origin = originScreen(feature, options, frame, camera);
  const radius = wipeRadius(feature, origin, frame, camera) * local;
  const { ctx } = frame;
  ctx.beginPath();
  ctx.arc(origin[0], origin[1], radius, 0, Math.PI * 2);
  ctx.clip();
}

function drawFeatureBody(state: RegionDrawState, feature: GeoJSONFeature, local: number): void {
  const { frame, options, camera, colour } = state;
  const ctx = frame.ctx;
  ctx.save();
  if (local < 1) {
    applyWipeClip(state, feature, local);
  }
  drawGeoJSON(frame, feature, {
    camera,
    fill: colour,
    alpha: options.fillAlpha ?? DEFAULT_FILL_ALPHA,
  });
  ctx.restore();
}

function drawFeatureBorder(state: RegionDrawState, feature: GeoJSONFeature): void {
  const { frame, options, camera, colour } = state;
  drawGeoJSON(frame, feature, {
    camera,
    stroke: colour,
    lineWidth: options.borderWidth ?? DEFAULT_BORDER_WIDTH,
  });
  if (!options.outline) {
    return;
  }
  drawGeoJSON(frame, feature, {
    camera,
    stroke: colour,
    lineWidth: options.outlineWidth ?? DEFAULT_OUTLINE_WIDTH,
    alpha: OUTLINE_ALPHA,
  });
}

interface RegionDrawContext {
  frame: Frame;
  options: RegionFillOptions;
  camera: Camera;
  progress: number;
}

function drawRegionFeature(
  context: RegionDrawContext,
  feature: GeoJSONFeature,
  index: number,
): void {
  const { frame, options, camera, progress } = context;
  const local = localProgress(progress, featureDelay(options, feature, index));
  if (local <= 0) {
    return;
  }
  const eased = (options.ease ?? easeOutCubic)(local);
  const state: RegionDrawState = {
    frame,
    options,
    camera,
    colour: regionColour(frame, feature, index, options),
  };
  frame.withAlpha(options.alpha ?? 1, () => {
    drawFeatureBody(state, feature, eased);
    drawFeatureBorder(state, feature);
  });
}

export function drawRegionFill(frame: Frame, data: GeoJSON, options: RegionFillOptions = {}): void {
  const context: RegionDrawContext = {
    frame,
    options,
    camera: options.camera ?? frame.camera,
    progress: clamp01(options.progress ?? 1),
  };
  const features = data.type === 'FeatureCollection' ? data.features : [featureOf(data)];
  features.forEach((feature, index) => drawRegionFeature(context, feature, index));
}

function timingKeys(options: Record<string, unknown>): {
  timing: LayerTimingOptions;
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
  return { timing: timing as LayerTimingOptions, rest };
}

export function regionFill<K extends string = string>(
  data: GeoJSON,
  options: RegionFillLayerOptions<K> = {},
): ElementLayer<K> {
  const raw = options as unknown as Record<string, unknown>;
  const { timing, rest } = timingKeys(raw);
  const build = (style: Record<string, unknown>): ElementLayer<K> => {
    const { timing: ownTiming, rest: ownRest } = timingKeys(style);
    const element: ElementLayer<K> = {
      ...(ownTiming as LayerTimingOptions<K>),
      [LAYER_ELEMENT]: true,
      kind: 'regionFill',
      draw: (frame) => {
        const progress = resolveAnimatable(ownRest.progress as Animatable<number, K>, frame);
        drawRegionFill(frame, data, {
          ...(ownRest as Omit<RegionFillOptions, 'progress'>),
          progress,
        });
      },
    };
    Object.defineProperty(element, LAYER_OPTIONS, { value: style, enumerable: false });
    Object.defineProperty(element, RESTYLE, {
      value: (next: Record<string, unknown>) => build({ ...next, ...style }),
      enumerable: false,
    });
    return element;
  };
  return build({ ...rest, ...timing });
}
