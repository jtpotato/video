/** @layout Declarative extruded 3D solid layers (stubs for the Wave 2 3D thread) */

import type { ElementLayer, LayerOptions } from '../core/layer.ts';

export function prism<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('prism is not implemented yet');
}

export function extrude<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('extrude is not implemented yet');
}
