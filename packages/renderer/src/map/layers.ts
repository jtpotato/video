/** @layout Declarative basemap and world-map scene layers */

import type { Frame } from '../core/frame.ts';
import type { Draw } from '../core/scene.ts';
import type { GeoJSON, GeoJSONStyle, GraticuleOptions } from './geojson.ts';
import { drawOsm, type OsmOptions } from './osm.ts';

/** Options for `basemapLayer()`. */
export interface BasemapLayerOptions extends OsmOptions {
  /** Clear color before drawing; `false` skips clearing (default `theme.background`). */
  clear?: string | false;
  /** Opacity multiplier 0..1, or a per-frame function (default 1). */
  alpha?: number | ((frame: Frame) => number);
}

type BasemapSource = unknown | ((frame: Frame) => unknown | undefined);

function resolveOpacity(alpha: BasemapLayerOptions['alpha'], frame: Frame): number {
  if (typeof alpha === 'function') {
    return alpha(frame);
  }
  return alpha ?? 1;
}

/**
 * Render layer: clear the canvas and draw a styled OSM basemap. Pass a function for a
 * per-frame basemap (e.g. switching cities) or a per-frame `alpha` to fade it in and out.
 *
 * @param data Basemap FeatureCollection, or a function returning one (or undefined to skip).
 * @param options Clear color, opacity, and OSM drawing options.
 */
export function basemapLayer(data: BasemapSource, options: BasemapLayerOptions = {}): Draw {
  const { clear, alpha, ...osm } = options;
  return (frame) => {
    if (clear !== false) {
      frame.clear(clear ?? frame.theme.background);
    }
    const basemap = typeof data === 'function' ? (data as (f: Frame) => unknown)(frame) : data;
    const opacity = resolveOpacity(alpha, frame);
    if (!basemap || opacity <= 0) {
      return;
    }
    if (opacity >= 1) {
      drawOsm(frame, basemap, osm);
    } else {
      frame.withAlpha(opacity, () => drawOsm(frame, basemap, osm));
    }
  };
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
  /** Clear color before drawing; `false` skips clearing (default `theme.water`). */
  clear?: string | false;
  /** Graticule options, or `false` to skip it (default `{ step: 10, alpha: 0.55, labels: true }`). */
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
  /** Opacity multiplier 0..1 (default 1). */
  alpha?: number;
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

/**
 * Render layer: clear to water color, draw the graticule, land/country fill, and shared
 * borders for a whole-world backdrop. Shared borders are stroked once by default
 * (country fills have no outline), so borders never double-stroke.
 *
 * @param world World datasets (`countries`, `borders`, and optional `land`).
 * @param options Clear color, grid, land/country/border styles, and opacity.
 */
export function worldLayer(world: WorldMapData, options: WorldLayerOptions = {}): Draw {
  return (frame) => {
    const draw = (): void => {
      if (options.clear !== false) {
        frame.clear(options.clear ?? frame.theme.water);
      }
      if (options.grid !== false) {
        frame.grid(options.grid ?? { step: 10, alpha: 0.55, labels: true });
      }
      drawWorldData(world, frame, options);
    };
    const alpha = options.alpha ?? 1;
    if (alpha >= 1) {
      draw();
    } else if (alpha > 0) {
      frame.withAlpha(alpha, draw);
    }
  };
}
