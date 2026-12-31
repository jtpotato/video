/** @layout Demo: code-to-video — cues, typing pace, and outro timing */

import { timeline } from '@video/renderer';

import { SNIPPET } from './source.ts';

export const FPS = 60;
export const LINES = SNIPPET.replace(/\n$/, '').split('\n');
export const LINE_COUNT = LINES.length;
export const MAX_LEN = Math.max(1, ...LINES.map((line) => line.length));

export const TYPE_AT = 0.2;
export const TYPE_DONE = 9.3;
export const LINE_TAIL = 0.15;
export const LINE_STEP = (TYPE_DONE - TYPE_AT - LINE_TAIL) / Math.max(1, LINE_COUNT - 1);
export const ROUTE_DUR = 3;
export const END_AT = 12.4;
export const DURATION = 16.4;

export const cues = timeline({
  map: 0.2,
  push: 5.1,
  route: 7,
  plate: 9.5,
  outro: END_AT,
});

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function ramp(time: number, start: number, duration: number): number {
  return clamp01((time - start) / Math.max(1e-6, duration));
}

export function revealAt(time: number, index: number): number {
  return clamp01((time - TYPE_AT - index * LINE_STEP) / LINE_TAIL);
}

export function activeIndex(time: number): number {
  const index = Math.floor((time - TYPE_AT) / LINE_STEP);
  return Math.max(0, Math.min(LINE_COUNT - 1, index));
}

export function editorScroll(time: number, visible: number): number {
  const typed = (time - TYPE_AT) / LINE_STEP;
  const maxScroll = Math.max(0, LINE_COUNT - visible);
  return Math.max(0, Math.min(maxScroll, typed - visible * 0.72));
}
