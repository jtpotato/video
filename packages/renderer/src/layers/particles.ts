/** @layout Declarative particle layers (stubs for the Wave 2 particles thread) */

import type { ElementLayer, LayerOptions } from '../core/layer.ts';

/**
 * Deterministic particle emitter layer (bursts, dust, confetti).
 * Placeholder — implemented by the Wave 2 particles thread.
 *
 * @param options Count, seed, emitter origin, motion, colors, and timing.
 */
export function particles<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('particles is not implemented yet');
}
