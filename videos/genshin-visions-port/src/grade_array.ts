import { timeline, video } from '@video/renderer';

import { THEME } from './helpers';

const cues = timeline({ array: 0.5, replace: 3.5, clear: 6.0, done: 7.0 });

const FIRST = 'const personality =';
const WITH_ARRAY = `${FIRST} [1, 3, 5, 4, 2, 1, 2, 5, 3, 1, 2, 4]`;
const VECTOR = 'new Vector12([1, 3, 5, 4, 2, 1, 2, 5, 3, 1, 2, 4])';

interface CodeState {
  text: string;
  alpha: number;
}

function typedPrefix(full: string, count: number): string {
  return full.slice(0, Math.max(0, Math.min(full.length, Math.floor(count))));
}

function codeAt(time: number): CodeState {
  if (time < cues.array) {
    return { text: typedPrefix(FIRST, (time / cues.array) * FIRST.length), alpha: 1 };
  }
  if (time < cues.replace) {
    const extra = WITH_ARRAY.length - FIRST.length;
    const count = FIRST.length + ((time - cues.array) / (cues.replace - cues.array)) * extra;
    return { text: typedPrefix(WITH_ARRAY, count), alpha: 1 };
  }
  if (time < cues.replace + 0.3) {
    return { text: WITH_ARRAY, alpha: 1 - (time - cues.replace) / 0.3 };
  }
  if (time < cues.replace + 2) {
    const span = cues.replace + 2 - (cues.replace + 0.3);
    return {
      text: typedPrefix(VECTOR, ((time - cues.replace - 0.3) / span) * VECTOR.length),
      alpha: 1,
    };
  }
  if (time < cues.clear) {
    return { text: VECTOR, alpha: 1 };
  }
  if (time < cues.done) {
    const span = cues.done - cues.clear;
    return {
      text: typedPrefix(VECTOR, VECTOR.length * (1 - (time - cues.clear) / span)),
      alpha: 1,
    };
  }
  return { text: '', alpha: 0 };
}

export default video({
  name: 'grade_array',
  duration: 7.3,
  markers: cues,
  theme: THEME,
  render: (f) => {
    const state = codeAt(f.time);
    if (state.alpha <= 0) {
      return;
    }
    const cursor = '▌';
    f.text(`${state.text}${cursor}`, 200, 540, {
      size: 48,
      font: f.theme.fontMono,
      color: f.theme.foreground,
      align: 'left',
      alpha: state.alpha,
    });
  },
});
