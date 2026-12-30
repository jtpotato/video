/** @layout Declarative chart layers (stubs for the Wave 2 charts thread) */

import type { ElementLayer, LayerOptions } from '../core/layer.ts';
import type { ShapeStyle } from '../draw/shapes.ts';

/**
 * Animated bar chart layer.
 * Placeholder — implemented by the Wave 2 charts thread.
 *
 * @param options Data rows, unit, palette, corner/inset, reveal, and timing.
 */
export function bars<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('bars is not implemented yet');
}

/**
 * Animated bar-race chart layer.
 * Placeholder — implemented by the Wave 2 charts thread.
 *
 * @param options Rows, frames, palette, layout, and timing.
 */
export function barRace<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('barRace is not implemented yet');
}

/**
 * Animated line chart layer.
 * Placeholder — implemented by the Wave 2 charts thread.
 *
 * @param options Series, axes, reveal, and timing.
 */
export function lineChart<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('lineChart is not implemented yet');
}

/**
 * Animated area chart layer.
 * Placeholder — implemented by the Wave 2 charts thread.
 *
 * @param options Series, axes, reveal, and timing.
 */
export function areaChart<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('areaChart is not implemented yet');
}

/**
 * Animated donut chart layer.
 * Placeholder — implemented by the Wave 2 charts thread.
 *
 * @param options Data slices, unit, center label, reveal, and timing.
 */
export function donut<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('donut is not implemented yet');
}

/**
 * Build a color-scale function from stops and a domain.
 * Placeholder — implemented by the Wave 2 charts thread.
 *
 * @param stops Stops as `[position 0..1, color]` pairs.
 * @param domain Numeric domain `[min, max]`.
 */
export function colorScale(
  stops: readonly [number, string][],
  domain: readonly [number, number],
): (value: number) => string {
  throw new Error('colorScale is not implemented yet');
}

/**
 * Build a choropleth GeoJSON style from values and a color scale.
 * Placeholder — implemented by the Wave 2 charts thread.
 *
 * @param values Values keyed by feature id/key.
 * @param options Key, scale, and missing color.
 */
export function choroplethStyle<K extends string = string>(
  values: Record<string, number>,
  options: LayerOptions<K> = {},
): ShapeStyle {
  throw new Error('choroplethStyle is not implemented yet');
}
