/** @layout HUD slot vocabulary resolved from design tokens and safe insets */

import type { Size, Vec2 } from '../core/camera.ts';
import type { SafeInsets } from '../core/frame.ts';
import { type ColourToken, resolveSpace } from '../design/tokens.ts';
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

export interface HudSlotCredit {
  readonly kind: 'credit';
  readonly text?: string;
  readonly licence?: string;
}

export interface HudSlotScoreboard {
  readonly kind: 'scoreboard';
  readonly title?: string;
  readonly rows: readonly {
    readonly name: string;
    readonly colour: ColourToken;
    readonly value: number;
    readonly progress?: number;
  }[];
  readonly at?: SlotName;
}

export type HudSlot = HudSlotCredit | HudSlotScoreboard;

export type SlotKind = HudSlot['kind'];

export type SlotsFor<K extends SlotKind> = Partial<Record<SlotName, Extract<HudSlot, { kind: K }>>>;

export type CreditSlots = SlotsFor<'credit'>;

export type JetlagSlots = SlotsFor<'credit' | 'scoreboard'>;

export interface SlotPlacement {
  readonly x: number;
  readonly y: number;
  readonly align: 'left' | 'center' | 'right';
}

export interface SlotInsets {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly action: number;
}

function insetFor(base: number, edge: number | undefined): number {
  return Math.max(base, edge ?? 0);
}

export function slotInsets(design: DesignSystem, safe?: Partial<SafeInsets>): SlotInsets {
  const base = design.space.margin;
  return {
    left: insetFor(base, safe?.left),
    right: insetFor(base, safe?.right),
    top: insetFor(base, safe?.top),
    bottom: insetFor(base, safe?.bottom),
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
  frame: Size & { readonly safe?: Partial<SafeInsets> },
  slot: SlotName,
  size: Size,
): SlotPlacement {
  const inset = slotInsets(design, frame.safe);
  const x: Record<Horizontal, number> = {
    left: inset.left,
    right: frame.width - inset.right - size.width,
    center: Math.round((frame.width - size.width) / 2),
  };
  const y: Record<Vertical, number> = {
    top: inset.top,
    bottom: frame.height - inset.bottom - size.height,
    center: Math.round((frame.height - size.height) / 2),
    third: Math.round((frame.height * 2) / 3 - size.height / 2),
  };
  const axes = SLOT_AXES[slot];
  return { x: x[axes.x], y: y[axes.y], align: axes.align };
}

export function slotPoint(
  design: DesignSystem,
  frame: Size & { readonly safe?: Partial<SafeInsets> },
  slot: SlotName,
  size: Size,
): Vec2 {
  const placement = slotPlacement(design, frame, slot, size);
  return [placement.x, placement.y];
}
