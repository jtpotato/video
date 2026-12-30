/** @layout Declarative typography layers (stubs for the Wave 2 typography thread) */

import type { ElementLayer, LayerOptions } from '../core/layer.ts';

/**
 * Title card layer: title, subtitle, alignment, and enter/exit timing.
 * Placeholder — implemented by the Wave 2 typography thread.
 *
 * @param options Title card text, position, style, and timing.
 */
export function titleCard<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('titleCard is not implemented yet');
}

/**
 * Animated number counter layer with prefix/suffix and decimal formatting.
 * Placeholder — implemented by the Wave 2 typography thread.
 *
 * @param options Counter range, formatting, position, and timing.
 */
export function counter<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('counter is not implemented yet');
}

/**
 * Kinetic typography layer with word-pop, letter-stagger, typewriter, and mask-reveal presets.
 * Placeholder — implemented by the Wave 2 typography thread.
 *
 * @param options Text, preset, stagger, and timing.
 */
export function kineticTitle<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('kineticTitle is not implemented yet');
}
