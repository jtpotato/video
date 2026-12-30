/** @layout Declarative globe layers (stubs for the Wave 2 3D thread) */

import type { ElementLayer, LayerOptions } from '../core/layer.ts';

export function globe<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('globe is not implemented yet');
}
