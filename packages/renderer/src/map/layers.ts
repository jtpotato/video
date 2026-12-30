/** @layout Declarative basemap and world-map scene layers */

import type { Frame } from '../core/frame.ts';
import {
  attachSources,
  type AttributedSource,
  type AttributionItem,
  isAttributed,
  type SourcedDraw,
} from '../draw/attribution.ts';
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

function drawWorldData(world: WorldMapData, frame: Frame, options: WorldLayerOptions): void {
  const land = resolveWorldStyle(
    options.land,
    frame,
    world.land ? { fill: frame.theme.land } : undefined,
  );
  if (land && world.land) {
    frame.geo(world.land, land);
  }
  const countries = resolveWorldStyle(
    options.countries,
    frame,
    world.land ? undefined : { fill: frame.theme.land },
  );
  if (countries) {
    frame.geo(world.countries, countries);
  }
  const borders = resolveWorldStyle(options.borders, frame, {
    stroke: frame.theme.border,
    width: 1.4,
    alpha: 0.85,
  });
  if (borders) {
    frame.geo(world.borders, borders);
  }
}

function worldAlpha(alpha: WorldLayerOptions['alpha'], frame: Frame): number {
  if (typeof alpha === 'function') {
    return alpha(frame);
  }
  return alpha ?? 1;
}

const WORLD_GRID_DEFAULTS: GraticuleOptions = { step: 10, alpha: 0.55, labels: true };

export function worldLayer(world: WorldMapData, options: WorldLayerOptions = {}): SourcedDraw {
  const layer = (frame: Frame): void => {
    const alpha = worldAlpha(options.alpha, frame);
    if (alpha <= 0) {
      return;
    }
    const draw = (): void => {
      if (isAttributed(world)) {
        frame.credit(world);
      }
      if (options.grid !== false) {
        frame.grid({ ...WORLD_GRID_DEFAULTS, ...options.grid });
      }
      drawWorldData(world, frame, options);
    };
    if (alpha >= 1) {
      draw();
    } else {
      frame.withAlpha(alpha, draw);
    }
  };
  return attachSources(layer, [world]);
}
