/** @layout Declarative basemap and world-map scene layers */

import type { Frame } from '../core/frame.ts';
import {
  attachSources,
  type AttributedSource,
  type AttributionItem,
  isAttributed,
  type SourcedDraw,
} from '../draw/attribution.ts';
import { dataId } from '../draw/cache.ts';
import {
  drawCachedLayer,
  type LayerCachePolicy,
  layerCachePolicyKey,
  resolveLayerCachePolicy,
} from '../draw/layer-cache.ts';
import type {
  GeoJSON,
  GeoJSONFeatureCollection,
  GeoJSONStyle,
  GraticuleOptions,
} from './geojson.ts';
import { drawOsm, type OsmOptions } from './osm.ts';

export type BasemapSource =
  GeoJSONFeatureCollection | ((frame: Frame) => GeoJSONFeatureCollection | undefined);

type BasemapDrawOptions = Omit<OsmOptions, 'camera' | 'alpha'>;

export interface BasemapLayerOptions extends BasemapDrawOptions {
  alpha?: number | ((frame: Frame) => number);
  attribution?: AttributionItem | readonly AttributionItem[];
}

function resolveOpacity(alpha: BasemapLayerOptions['alpha'], frame: Frame): number {
  if (typeof alpha === 'function') {
    return alpha(frame);
  }
  return alpha ?? 1;
}

function appendSource(sources: AttributedSource[], value: unknown): void {
  if (isAttributed(value) && !sources.includes(value)) {
    sources.push(value);
  }
}

export function basemapLayer(data: BasemapSource, options: BasemapLayerOptions = {}): SourcedDraw {
  const { alpha, attribution, ...osm } = options;
  function layer(frame: Frame): void {
    const basemap = typeof data === 'function' ? data(frame) : data;
    const opacity = resolveOpacity(alpha, frame);
    if (!basemap || opacity <= 0) {
      return;
    }
    if (typeof data === 'function') {
      appendSource(sourced.sources as AttributedSource[], basemap);
    }
    if (attribution !== undefined) {
      frame.credit(attribution as AttributionItem);
    }
    if (opacity >= 1) {
      drawOsm(frame, basemap, osm);
    } else {
      frame.withAlpha(opacity, () => drawOsm(frame, basemap, osm));
    }
  }
  const sourced = attachSources(layer, [data, attribution]);
  return sourced;
}

export interface WorldMapData {
  countries: GeoJSON;
  borders: GeoJSON;
  land?: GeoJSON;
}

export type WorldStyleValue = GeoJSONStyle | ((frame: Frame) => GeoJSONStyle) | false;

export interface WorldLayerOptions {
  grid?: GraticuleOptions | false;
  land?: WorldStyleValue;
  countries?: WorldStyleValue;
  borders?: WorldStyleValue;
  alpha?: number | ((frame: Frame) => number);
  cache?: LayerCachePolicy;
}

function resolveWorldStyle(
  value: WorldStyleValue | undefined,
  frame: Frame,
  fallback: GeoJSONStyle | undefined,
): GeoJSONStyle | undefined {
  if (value === false) {
    return undefined;
  }
  if (value === undefined) {
    return fallback;
  }
  return typeof value === 'function' ? value(frame) : value;
}

interface ResolvedWorldStyles {
  land: GeoJSONStyle | undefined;
  countries: GeoJSONStyle | undefined;
  borders: GeoJSONStyle | undefined;
}

function resolveWorldStyles(
  world: WorldMapData,
  frame: Frame,
  options: WorldLayerOptions,
): ResolvedWorldStyles {
  return {
    land: resolveWorldStyle(
      options.land,
      frame,
      world.land ? { fill: frame.theme.land } : undefined,
    ),
    countries: resolveWorldStyle(
      options.countries,
      frame,
      world.land ? undefined : { fill: frame.theme.land },
    ),
    borders: resolveWorldStyle(options.borders, frame, {
      stroke: frame.theme.border,
      width: 1.4,
      alpha: 0.85,
    }),
  };
}

function drawWorldData(
  world: WorldMapData,
  frame: Frame,
  options: WorldLayerOptions,
  styles: ResolvedWorldStyles,
): void {
  if (styles.land && world.land) {
    frame.geo(world.land, styles.land);
  }
  if (styles.countries) {
    frame.geo(world.countries, styles.countries);
  }
  if (styles.borders) {
    frame.geo(world.borders, styles.borders);
  }
}

const styleFunctionIds = new WeakMap<object, number>();
let nextStyleFunctionId = 1;

function styleFunctionId(fn: object): number {
  const existing = styleFunctionIds.get(fn);
  if (existing !== undefined) {
    return existing;
  }
  const id = nextStyleFunctionId++;
  styleFunctionIds.set(fn, id);
  return id;
}

function worldStyleKey(style: GeoJSONStyle | undefined): string {
  if (!style) {
    return 'null';
  }
  return JSON.stringify(style, (_key, value) =>
    typeof value === 'function' ? `fn:${styleFunctionId(value)}` : value,
  );
}

function worldZoomBucket(zoom: number): number {
  return Math.floor(Math.log2(Math.max(zoom, 1e-6)) * 2);
}

function worldCacheSignature(
  world: WorldMapData,
  options: WorldLayerOptions,
  styles: ResolvedWorldStyles,
  zoom: number,
): string {
  const grid = options.grid === false ? false : (options.grid ?? null);
  return JSON.stringify([
    dataId(world),
    grid,
    worldStyleKey(styles.land),
    worldStyleKey(styles.countries),
    worldStyleKey(styles.borders),
    layerCachePolicyKey(options.cache),
    worldZoomBucket(zoom),
  ]);
}

function worldAlpha(alpha: WorldLayerOptions['alpha'], frame: Frame): number {
  if (typeof alpha === 'function') {
    return alpha(frame);
  }
  return alpha ?? 1;
}

const WORLD_GRID_DEFAULTS: GraticuleOptions = { step: 10, alpha: 0.55, labels: true };

const WARM_LIMIT = 64;
const worldWarm = new Map<string, number>();

function shouldWarmWorld(signature: string): boolean {
  const stable = worldWarm.get(signature);
  if (stable === undefined) {
    worldWarm.set(signature, 0);
    if (worldWarm.size > WARM_LIMIT) {
      const oldest = worldWarm.keys().next().value;
      if (oldest !== undefined) {
        worldWarm.delete(oldest);
      }
    }
    return true;
  }
  if (stable < 2) {
    worldWarm.set(signature, stable + 1);
    return true;
  }
  return false;
}

export function worldLayer(world: WorldMapData, options: WorldLayerOptions = {}): SourcedDraw {
  const layer = (frame: Frame): void => {
    const alpha = worldAlpha(options.alpha, frame);
    if (alpha <= 0) {
      return;
    }
    if (isAttributed(world)) {
      frame.credit(world);
    }
    const styles = resolveWorldStyles(world, frame, options);
    const signature = worldCacheSignature(world, options, styles, frame.camera.zoom);
    const draw = (target: Frame = frame): void => {
      if (options.grid !== false) {
        target.grid({ ...WORLD_GRID_DEFAULTS, ...options.grid });
      }
      drawWorldData(world, target, options, styles);
    };
    const render = (): void => {
      if (shouldWarmWorld(signature)) {
        draw();
        return;
      }
      const key = `world|${signature}`;
      const policy = resolveLayerCachePolicy(options.cache);
      if (drawCachedLayer(frame, key, { camera: frame.camera, ...policy }, draw)) {
        return;
      }
      draw();
    };
    if (alpha >= 1) {
      render();
    } else {
      frame.withAlpha(alpha, render);
    }
  };
  return attachSources(layer, [world]);
}
