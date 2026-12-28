import { timeline, video } from '@video/renderer';
import type { Frame } from '@video/renderer';

import { THEME } from './helpers';

const cues = timeline({ array: 0.5, replace: 3.5, clear: 6.0, done: 7.0 });

const FIRST = 'const personality =';
const WITH_ARRAY = `${FIRST} [1, 3, 5, 4, 2, 1, 2, 5, 3, 1, 2, 4]`;
const VECTOR = 'new Vector12([1, 3, 5, 4, 2, 1, 2, 5, 3, 1, 2, 4])';

const CODE_X = 200;
const CODE_Y = 540;
const CODE_SIZE = 48;
const CURSOR_WIDTH = 26;

interface CodeState {
  text: string;
  reveal: number;
  alpha: number;
}

function codeAt(time: number): CodeState {
  if (time < cues.array) {
    return { text: FIRST, reveal: time / cues.array, alpha: 1 };
  }
  if (time < cues.replace) {
    const progress = (time - cues.array) / (cues.replace - cues.array);
    const count = FIRST.length + progress * (WITH_ARRAY.length - FIRST.length);
    return { text: WITH_ARRAY, reveal: count / WITH_ARRAY.length, alpha: 1 };
  }
  if (time < cues.replace + 0.3) {
    return { text: WITH_ARRAY, reveal: 1, alpha: 1 - (time - cues.replace) / 0.3 };
  }
  if (time < cues.replace + 2) {
    const progress = (time - cues.replace - 0.3) / 1.7;
    return { text: VECTOR, reveal: progress, alpha: 1 };
  }
  if (time < cues.clear) {
    return { text: VECTOR, reveal: 1, alpha: 1 };
  }
  if (time < cues.done) {
    const progress = (time - cues.clear) / (cues.done - cues.clear);
    return { text: VECTOR, reveal: 1 - progress, alpha: 1 };
  }
  return { text: VECTOR, reveal: 0, alpha: 0 };
}

function drawCode(f: Frame): void {
  const state = codeAt(f.time);
  if (state.alpha <= 0) {
    return;
  }
  const style = {
    size: CODE_SIZE,
    font: f.theme.fontMono,
    color: f.theme.foreground,
    align: 'left' as const,
  };
  f.text(state.text, CODE_X, CODE_Y, { ...style, alpha: state.alpha, reveal: state.reveal });
  const cursorX = CODE_X + f.measureText(state.text, style) * state.reveal;
  f.rect([cursorX + 4, CODE_Y - CODE_SIZE * 0.55, CURSOR_WIDTH * 0.6, CODE_SIZE * 1.1], {
    fill: f.theme.foreground,
    alpha: state.alpha,
  });
}

export default video({
  name: 'grade_array',
  duration: 7.3,
  markers: cues,
  theme: THEME,
  render: drawCode,
});
