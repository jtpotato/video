/** @layout Declarative chart layers (stubs for the Wave 2 charts thread) */

import type { ElementLayer, LayerOptions } from '../core/layer.ts';
import type { ShapeStyle } from '../draw/shapes.ts';

export function bars<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('bars is not implemented yet');
}

export function barRace<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('barRace is not implemented yet');
}

export function lineChart<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('lineChart is not implemented yet');
}

export function areaChart<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('areaChart is not implemented yet');
}

export function donut<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('donut is not implemented yet');
}

export function colorScale(
  stops: readonly [number, string][],
  domain: readonly [number, number],
): (value: number) => string {
  throw new Error('colorScale is not implemented yet');
}

export function choroplethStyle<K extends string = string>(
  values: Record<string, number>,
  options: LayerOptions<K> = {},
): ShapeStyle {
  throw new Error('choroplethStyle is not implemented yet');
}
