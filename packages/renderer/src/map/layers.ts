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

/** Loaded basemap data, or a per-frame resolver returning data (or `undefined` to skip). */
export type BasemapSource =
  GeoJSONFeatureCollection | ((frame: Frame) => GeoJSONFeatureCollection | undefined);

type BasemapDrawOptions = Omit<OsmOptions, 'camera' | 'alpha'>;

/** Options for `basemapLayer()`. */
export interface BasemapLayerOptions extends BasemapDrawOptions {
  /** Opacity multiplier 0..1, or a per-frame function (default 1). */
  alpha?: number | ((frame: Frame) => number);
  /** Extra attribution entries/sources to collect when the basemap draws. */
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

/**
 * Render layer: draw a basemap in world space. Never clears the canvas — add
 * `(f) => f.clear(color)` as an earlier layer for a background. Alpha composes with
 * `scene()`/`reveal()` fades and per-frame functions. Attributed data is credited
 * automatically; `sources` exposes attributed static/resolved data for diagnostics.
 *
 * @param data Basemap FeatureCollection, or a function returning one (or undefined to skip).
 * @param options Opacity, attribution extras, and OSM drawing options.
 */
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

/** World datasets drawn by `worldLayer()` (e.g. the result of `loadWorldMap()`). */
export interface WorldMapData {
  /** Country polygons. */
  countries: GeoJSON;
  /** Shared country borders (stroked once, without duplicate country outlines). */
  borders: GeoJSON;
  /**
   * Optional land polygons (from `loadWorldMap().land`). When present, `worldLayer()`
   * fills them by default and skips the default country fill so coastlines come from
   * one source.
   */
  land?: GeoJSON;
}

/** A style value or a per-frame style factory for `worldLayer()`. */
export type WorldStyleValue = GeoJSONStyle | ((frame: Frame) => GeoJSONStyle) | false;

/** Options for `worldLayer()`. */
export interface WorldLayerOptions {
  /**
   * Graticule options merged over the world defaults `{ step: 10, alpha: 0.55, labels: true }`,
   * or `false` to skip the grid entirely. Pass `{ labels: false }` to hide the coordinate
   * labels while keeping the grid lines.
   */
  grid?: GraticuleOptions | false;
  /**
   * Land fill style for `world.land`, or `false` to skip it (default `{ fill: theme.land }`
   * when `world.land` is present).
   */
  land?: WorldStyleValue;
  /**
   * Country style, or `false` to skip it. Defaults to a fill-only `{ fill: theme.land }`
   * when `world.land` is absent, and to skipped when `world.land` provides the land fill.
   * Borders are stroked once by `borders`.
   */
  countries?: WorldStyleValue;
  /** Shared-border style, or `false` to skip it (default 1.4px `theme.border` at 0.85 alpha). */
  borders?: WorldStyleValue;
  /** Opacity multiplier 0..1, or a per-frame function (default 1). */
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

/**
 * Render layer: draw the graticule, land/country fill, and shared borders for a
 * whole-world backdrop. Never clears the canvas — add `(f) => f.clear(color)` as an
 * earlier layer for a background. Shared borders are stroked once by default (country
 * fills have no outline), so borders never double-stroke.
 *
 * @param world World datasets (`countries`, `borders`, and optional `land`).
 * @param options Grid, land/country/border styles, and opacity.
 */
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
