/** @layout Declarative particle layers (stubs for the Wave 2 particles thread) */

import type { ElementLayer, LayerOptions } from '../core/layer.ts';

export function particles<K extends string = string>(options: LayerOptions<K>): ElementLayer<K> {
  throw new Error('particles is not implemented yet');
}
