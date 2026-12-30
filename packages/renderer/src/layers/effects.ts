/** @layout Declarative effect layers (stubs for the Wave 2 effects thread) */

import type { ElementLayer, Layer, LayerOptions } from '../core/layer.ts';

/**
 * Glow/bloom effect wrapping another layer.
 * Placeholder — implemented by the Wave 2 effects thread.
 *
 * @param layer Layer to draw with a glow pass.
 * @param options Blur radius, strength, tint, and timing.
 */
export function glow<K extends string = string>(
  layer: Layer<K>,
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('glow is not implemented yet');
}

/**
 * Vignette overlay layer.
 * Placeholder — implemented by the Wave 2 effects thread.
 *
 * @param options Strength, color, and timing.
 */
export function vignette<K extends string = string>(
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('vignette is not implemented yet');
}

/**
 * Deterministic film-grain overlay layer.
 * Placeholder — implemented by the Wave 2 effects thread.
 *
 * @param options Amount, size, seed, and timing.
 */
export function grain<K extends string = string>(options: LayerOptions<K> = {}): ElementLayer<K> {
  throw new Error('grain is not implemented yet');
}

/**
 * Gradient backdrop layer with optional grain/vignette.
 * Placeholder — implemented by the Wave 2 effects thread.
 *
 * @param options Paint, grain, vignette, and timing.
 */
export function backdrop<K extends string = string>(
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('backdrop is not implemented yet');
}

/**
 * Blend a layer with a Canvas2D composite mode.
 * Placeholder — implemented by the Wave 2 effects thread.
 *
 * @param layer Layer to composite.
 * @param mode Composite operation such as `'screen'` or `'overlay'`.
 * @param options Opacity and timing.
 */
export function blend<K extends string = string>(
  layer: Layer<K>,
  mode: GlobalCompositeOperation,
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('blend is not implemented yet');
}

/**
 * Mask a layer with a hard or feathered shape.
 * Placeholder — implemented by the Wave 2 effects thread.
 *
 * @param layer Layer to mask.
 * @param options Mask shape, center, radius, feather, and timing.
 */
export function mask<K extends string = string>(
  layer: Layer<K>,
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('mask is not implemented yet');
}

/**
 * Gradient paint layer.
 * Placeholder — implemented by the Wave 2 effects thread.
 *
 * @param options Gradient stops, direction, and timing.
 */
export function gradient<K extends string = string>(
  options: LayerOptions<K> = {},
): ElementLayer<K> {
  throw new Error('gradient is not implemented yet');
}
