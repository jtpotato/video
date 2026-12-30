/** @layout Declarative audio-envelope layers (stubs for the Wave 2 audio thread) */

import type { ValueTrack } from '../core/animatable.ts';
import type { TimeRef } from '../core/timeline.ts';

/** Audio-reactive envelope track helpers returned by `envelope()`. */
export interface EnvelopeTrack {
  /** Track sampling a named frequency band at a time offset (seconds). */
  band(name: string, offset?: number): ValueTrack<number>;
  /** Track sampling the overall level over a window starting at `start`. */
  level(start: TimeRef, duration?: number): ValueTrack<number>;
}

/**
 * Build an audio-reactive envelope from decoded envelope data.
 * Placeholder — implemented by the Wave 2 audio thread.
 *
 * @param audio Decoded audio envelope data.
 * @param options Sampling options.
 */
export function envelope(
  audio: unknown,
  options: Record<string, unknown> = {},
): ValueTrack<number> & EnvelopeTrack {
  throw new Error('envelope is not implemented yet');
}
