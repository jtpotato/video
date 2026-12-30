/** @layout Transition presets for declarative enter and exit timings */

import type { TransitionSpec } from '../core/layer.ts';

export const transitionPresets = {
  fade: { type: 'fade' },
  rise: { type: 'rise' },
  drop: { type: 'drop' },
  slideLeft: { type: 'slide-left' },
  slideRight: { type: 'slide-right' },
  scale: { type: 'scale' },
  pop: { type: 'pop' },
  wipeRight: { type: 'wipe', direction: 'right', duration: 0.6 },
  wipeLeft: { type: 'wipe', direction: 'left', duration: 0.6 },
  wipeDown: { type: 'wipe', direction: 'down', duration: 0.6 },
  wipeUp: { type: 'wipe', direction: 'up', duration: 0.6 },
  blur: { type: 'blur', duration: 0.7, blur: 18 },
} as const satisfies Record<string, TransitionSpec>;

export type TransitionPresetName = keyof typeof transitionPresets;
