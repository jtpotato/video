/** @layout Priority-ordered place-label layout with plate collision avoidance */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { resolveTextStyle, type TextStyle } from './text.ts';

export const MIN_LABEL_PX = 22;

export function minLabelSize(height: number): number {
  return (MIN_LABEL_PX * height) / 1080;
}

export interface LabelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LabelInset {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export type PlaceLabelSide = 'left' | 'right' | 'top' | 'bottom';

export interface PlaceLabelSlot {
  side?: PlaceLabelSide;
  gap?: number;
  shift?: number;
}

export const PLACE_LABEL_SLOTS: readonly PlaceLabelSlot[] = [
  { side: 'right', gap: 16 },
  { side: 'left', gap: 16 },
  { side: 'top', gap: 16 },
  { side: 'bottom', gap: 16 },
];

export interface PlaceLabelCandidate<T = unknown> {
  text: string;
  at: Vec2;
  priority?: number;
  width?: number;
  height?: number;
  data?: T;
}

export interface LabelLayoutOptions {
  style?: TextStyle;
  paddingX?: number;
  height?: number;
  gap?: number;
  slots?: readonly PlaceLabelSlot[];
  inset?: number | LabelInset;
  avoid?: readonly LabelRect[];
  limit?: number;
  minSize?: number;
}

export interface PlaceLabelPlacement<T = unknown> {
  candidate: PlaceLabelCandidate<T>;
  text: string;
  anchor: Vec2;
  rect: LabelRect;
  side: PlaceLabelSide;
  size: number;
}

interface ResolvedInset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface LayoutContext {
  frame: Frame;
  style: TextStyle;
  paddingX: number;
  height: number;
  spacing: number;
  slots: readonly PlaceLabelSlot[];
  inset: ResolvedInset;
  occupied: LabelRect[];
}

interface SlotFit {
  rect: LabelRect;
  slot: PlaceLabelSlot;
}

function resolveInset(inset: LabelLayoutOptions['inset'], frame: Frame): ResolvedInset {
  const value: LabelInset =
    typeof inset === 'number'
      ? { top: inset, right: inset, bottom: inset, left: inset }
      : (inset ?? {});
  return {
    top: value.top ?? frame.safe.top,
    right: value.right ?? frame.safe.right,
    bottom: value.bottom ?? frame.safe.bottom,
    left: value.left ?? frame.safe.left,
  };
}

function collides(a: LabelRect, b: LabelRect, spacing: number): boolean {
  return (
    a.x < b.x + b.width + spacing &&
    a.x + a.width + spacing > b.x &&
    a.y < b.y + b.height + spacing &&
    a.y + a.height + spacing > b.y
  );
}

function slotRect(slot: PlaceLabelSlot, at: Vec2, width: number, height: number): LabelRect {
  const gap = slot.gap ?? 16;
  const shift = slot.shift ?? 0;
  const side = slot.side ?? 'right';
  if (side === 'left') {
    return { x: at[0] - gap - width, y: at[1] + shift - height / 2, width, height };
  }
  if (side === 'top') {
    return { x: at[0] + shift - width / 2, y: at[1] - gap - height, width, height };
  }
  if (side === 'bottom') {
    return { x: at[0] + shift - width / 2, y: at[1] + gap, width, height };
  }
  return { x: at[0] + gap, y: at[1] + shift - height / 2, width, height };
}

function onBoard(rect: LabelRect, frame: Frame, inset: ResolvedInset): boolean {
  const right = rect.x + rect.width <= frame.width - inset.right;
  const bottom = rect.y + rect.height <= frame.height - inset.bottom;
  return rect.x >= inset.left && rect.y >= inset.top && right && bottom;
}

function anchorVisible(at: Vec2, frame: Frame, inset: ResolvedInset): boolean {
  const horizontal = at[0] >= inset.left && at[0] <= frame.width - inset.right;
  const vertical = at[1] >= inset.top && at[1] <= frame.height - inset.bottom;
  return horizontal && vertical;
}

function resolveLayoutStyle(
  frame: Frame,
  options: LabelLayoutOptions,
): { style: TextStyle; size: number } {
  const base = resolveTextStyle(options.style ?? {});
  const floor = Math.max(options.minSize ?? 0, minLabelSize(frame.height));
  const size = Math.max(base.fontSize ?? MIN_LABEL_PX, floor);
  return { style: { ...base, fontSize: size }, size };
}

function orderedCandidates<T>(
  candidates: readonly PlaceLabelCandidate<T>[],
): PlaceLabelCandidate<T>[] {
  return candidates
    .map((candidate, index) => ({ candidate, index }))
    .sort((a, b) => (b.candidate.priority ?? 0) - (a.candidate.priority ?? 0) || a.index - b.index)
    .map((entry) => entry.candidate);
}

function findSlot(
  context: LayoutContext,
  candidate: PlaceLabelCandidate<unknown>,
  width: number,
  height: number,
): SlotFit | undefined {
  for (const slot of context.slots) {
    const rect = slotRect(slot, candidate.at, width, height);
    const inside = onBoard(rect, context.frame, context.inset);
    const blocked = context.occupied.some((other) => collides(rect, other, context.spacing));
    if (inside && !blocked) {
      return { rect, slot };
    }
  }
  return undefined;
}

function placeCandidate<T>(
  context: LayoutContext,
  candidate: PlaceLabelCandidate<T>,
  size: number,
): PlaceLabelPlacement<T> | undefined {
  if (!anchorVisible(candidate.at, context.frame, context.inset)) {
    return undefined;
  }
  const measured = context.frame.measureText(candidate.text, context.style) + context.paddingX * 2;
  const width = candidate.width ?? measured;
  const fit = findSlot(context, candidate, width, candidate.height ?? context.height);
  if (fit === undefined) {
    return undefined;
  }
  context.occupied.push(fit.rect);
  return {
    candidate,
    text: candidate.text,
    anchor: candidate.at,
    rect: fit.rect,
    side: fit.slot.side ?? 'right',
    size,
  };
}

function createContext(
  frame: Frame,
  options: LabelLayoutOptions,
): { context: LayoutContext; size: number } {
  const { style, size } = resolveLayoutStyle(frame, options);
  const context: LayoutContext = {
    frame,
    style,
    paddingX: options.paddingX ?? size * 0.75,
    height: options.height ?? size * 2,
    spacing: options.gap ?? 12,
    slots: options.slots ?? PLACE_LABEL_SLOTS,
    inset: resolveInset(options.inset, frame),
    occupied: [...(options.avoid ?? [])],
  };
  return { context, size };
}

export function layoutPlaceLabels<T = unknown>(
  frame: Frame,
  candidates: readonly PlaceLabelCandidate<T>[],
  options: LabelLayoutOptions = {},
): PlaceLabelPlacement<T>[] {
  const { context, size } = createContext(frame, options);
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const placements: PlaceLabelPlacement<T>[] = [];
  for (const candidate of orderedCandidates(candidates)) {
    if (placements.length >= limit) {
      break;
    }
    const placement = placeCandidate(context, candidate, size);
    if (placement !== undefined) {
      placements.push(placement);
    }
  }
  return placements;
}
