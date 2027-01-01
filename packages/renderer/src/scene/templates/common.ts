/** @layout Shared template helpers: ease resolution, credit attribution, and duration resolution */

import type { Easing } from '../../core/animation.ts';
import { type MarkerSource, resolveMarkerTime } from '../../core/timeline.ts';
import { resolveColour, resolveSpace } from '../../design/tokens.ts';
import type { DesignSystem } from '../../design/types.ts';
import type {
  AttributionItem,
  AttributionOptions,
  AttributionPosition,
} from '../../draw/attribution.ts';
import type { HudSlot, SlotName } from '../slots.ts';

export function resolveEase(design: DesignSystem, token: string | undefined): Easing | undefined {
  if (token === undefined) {
    return undefined;
  }
  const key = token.replace(/^ease\./, '') as keyof DesignSystem['motion']['ease'];
  const ease = design.motion.ease[key];
  if (ease === undefined) {
    throw new Error(`Unknown ease token "${token}"`);
  }
  return ease;
}

export interface CreditAttributionOptions {
  readonly alpha?: number;
  readonly margin?: number;
  readonly position?: AttributionPosition;
  readonly maxWidth?: number;
}

function creditEntry(slot: HudSlot | undefined) {
  if (slot?.kind !== 'credit' || slot.text === undefined) {
    return undefined;
  }
  return slot.licence === undefined
    ? { text: slot.text }
    : { text: slot.text, licence: slot.licence };
}

export function creditAttribution(
  design: DesignSystem,
  slots: Partial<Record<SlotName, HudSlot>>,
  options: CreditAttributionOptions = {},
): AttributionItem | readonly AttributionItem[] {
  const attribution: AttributionOptions = {
    position: options.position ?? 'bottom-right',
    ...(options.margin === undefined ? {} : { margin: options.margin }),
    ...(options.maxWidth === undefined ? {} : { maxWidth: options.maxWidth }),
    fontSize: design.type.role.credit.fontSize ?? 24,
    color: resolveColour(design, 'credit'),
    ...(options.alpha === undefined ? {} : { alpha: options.alpha }),
  };
  const entry = creditEntry(slots.credit);
  return entry === undefined ? attribution : [entry, attribution];
}

export function creditMargin(design: DesignSystem): number {
  return resolveSpace(design, 'space.6');
}

export function durationSeconds(
  duration: number | { readonly beat: string; readonly plus?: number },
  beats: MarkerSource,
  name: string,
): number {
  if (typeof duration === 'number') {
    return duration;
  }
  return resolveMarkerTime(duration.beat, beats, name) + (duration.plus ?? 0);
}
