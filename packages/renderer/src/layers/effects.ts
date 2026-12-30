/** @layout Declarative effect layers (stubs for the Wave 2 effects thread) */

import type { ElementLayer, Layer, LayerOptions } from '../core/layer.ts';

export function glow<K extends string = string>(
  layer: Layer<K>,
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('glow is not implemented yet');
}

export function vignette<K extends string = string>(
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('vignette is not implemented yet');
}

export function grain<K extends string = string>(options: LayerOptions<K> = {}): ElementLayer<K> {
  throw new Error('grain is not implemented yet');
}

export function backdrop<K extends string = string>(
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('backdrop is not implemented yet');
}

export function blend<K extends string = string>(
  layer: Layer<K>,
  mode: GlobalCompositeOperation,
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('blend is not implemented yet');
}

export function mask<K extends string = string>(
  layer: Layer<K>,
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('mask is not implemented yet');
}

export function gradient<K extends string = string>(
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('gradient is not implemented yet');
}
