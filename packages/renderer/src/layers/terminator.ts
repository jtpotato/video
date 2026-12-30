/** @layout Declarative solar terminator layers (stubs for the Wave 2 3D thread) */

import type { ElementLayer, LayerOptions } from '../core/layer.ts';

/**
 * Solar terminator overlay layer (needs globe projection).
 * Placeholder — implemented by the Wave 2 3D thread.
 *
 * @param options Start UTC time, speed, night/day colors, softness, and timing.
 */
export function terminator<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('terminator is not implemented yet');
}
