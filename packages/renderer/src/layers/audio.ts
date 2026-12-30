/** @layout Declarative audio-envelope layers (stubs for the Wave 2 audio thread) */

import type { ValueTrack } from '../core/animatable.ts';
import type { TimeRef } from '../core/timeline.ts';

export interface EnvelopeTrack {
  band(name: string, offset?: number): ValueTrack<number>;
  level(start: TimeRef, duration?: number): ValueTrack<number>;
}

export function envelope(
  audio: unknown,
  options: Record<string, unknown> = {},
): ValueTrack<number> & EnvelopeTrack {
  throw new Error('envelope is not implemented yet');
}
