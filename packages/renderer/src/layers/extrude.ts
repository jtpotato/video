/** @layout Declarative extruded 3D solid layers (stubs for the Wave 2 3D thread) */

import type { ElementLayer, LayerOptions } from '../core/layer.ts';

/**
 * Extruded prism layer (buildings or 3D bars over a 3D camera).
 * Placeholder — implemented by the Wave 2 3D thread.
 *
 * @param options Base footprint, height, face colors, camera, and timing.
 */
export function prism<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('prism is not implemented yet');
}

/**
 * Extruded GeoJSON features layer over a 3D camera.
 * Placeholder — implemented by the Wave 2 3D thread.
 *
 * @param options Data, height resolver, face colors, camera, and timing.
 */
export function extrude<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('extrude is not implemented yet');
}
