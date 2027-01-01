/** @layout HUD slot vocabulary resolved from design tokens and safe insets */

import type { Size, Vec2 } from '../core/camera.ts';
import { resolveSpace } from '../design/tokens.ts';
import type { DesignSystem } from '../design/types.ts';

export const SLOT_NAMES = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
  'top-center',
  'bottom-center',
  'center',
  'lower-third',
  'credit',
] as const;

export type SlotName = (typeof SLOT_NAMES)[number];

export interface SlotPlacement {
  readonly x: number;
  readonly y: number;
  readonly align: 'left' | 'center' | 'right';
}

export interface SlotInsets {
  readonly title: number;
  readonly action: number;
}

export function slotInsets(design: DesignSystem): SlotInsets {
  return {
    title: design.space.margin,
    action: resolveSpace(design, 'space.6'),
  };
}

type Horizontal = 'left' | 'center' | 'right';
type Vertical = 'top' | 'center' | 'bottom' | 'third';

const SLOT_AXES: Readonly<Record<SlotName, { x: Horizontal; y: Vertical; align: Horizontal }>> = {
  'top-left': { x: 'left', y: 'top', align: 'left' },
  'top-right': { x: 'right', y: 'top', align: 'right' },
  'top-center': { x: 'center', y: 'top', align: 'center' },
  'bottom-left': { x: 'left', y: 'bottom', align: 'left' },
  'bottom-right': { x: 'right', y: 'bottom', align: 'right' },
  'bottom-center': { x: 'center', y: 'bottom', align: 'center' },
  center: { x: 'center', y: 'center', align: 'center' },
  'lower-third': { x: 'left', y: 'third', align: 'left' },
  credit: { x: 'right', y: 'bottom', align: 'right' },
};

export function slotPlacement(
  design: DesignSystem,
  frame: Size,
  slot: SlotName,
  size: Size,
): SlotPlacement {
  const inset = slotInsets(design);
  const x: Record<Horizontal, number> = {
    left: inset.title,
    right: frame.width - inset.title - size.width,
    center: Math.round((frame.width - size.width) / 2),
  };
  const y: Record<Vertical, number> = {
    top: inset.title,
    bottom: frame.height - inset.action - size.height,
    center: Math.round((frame.height - size.height) / 2),
    third: Math.round((frame.height * 2) / 3 - size.height / 2),
  };
  const axes = SLOT_AXES[slot];
  return { x: x[axes.x], y: y[axes.y], align: axes.align };
}

export function slotPoint(design: DesignSystem, frame: Size, slot: SlotName, size: Size): Vec2 {
  const placement = slotPlacement(design, frame, slot, size);
  return [placement.x, placement.y];
}
