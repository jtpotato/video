/** @layout Declarative globe layers (stubs for the Wave 2 3D thread) */

import type { ElementLayer, LayerOptions } from '../core/layer.ts';

/**
 * Orthographic globe layer with land, borders, great-circle arcs, and points.
 * Placeholder — implemented by the Wave 2 3D thread.
 *
 * @param options Center/rotation, radius, colors, arcs, points, and timing.
 */
export function globe<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('globe is not implemented yet');
}
