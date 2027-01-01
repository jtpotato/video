/** @layout Component contracts: components draw from a frame and design system in screen space */

import type { Frame } from '../core/frame.ts';
import type { DesignSystem } from '../design/types.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';

export interface ComponentContext {
  readonly frame: Frame;
  readonly design: DesignSystem;
}

export type Component<Props = undefined> = (
  ctx: ComponentContext,
  props: Props,
) => LayoutFootprint | undefined;
