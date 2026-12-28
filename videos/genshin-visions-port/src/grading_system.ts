import { timeline, video } from '@video/renderer';

import { at, enter, THEME } from './helpers';

const cues = timeline({ itemsIn: 0.5, itemsOut: 2.6 });

const ITEMS = [
  'Mental Stability',
  'Misc. MBTI Factors',
  'Sacrifice',
  'Energy',
  'Conflict',
  'Self-motivation',
];

const TITLE = at(-650, -400);

function itemPosition(index: number): [number, number] {
  const column = index % 3;
  const row = Math.floor(index / 3);
  return at((column - 1) * 600, 40 + row * 150);
}

export default video({
  name: 'grading_system',
  duration: 3.6,
  markers: cues,
  theme: THEME,
  render: (f) => {
    const title = enter(f, 0);
    f.text('Grading System...', TITLE[0], TITLE[1] + title.dy, {
      size: 64,
      alpha: title.alpha,
    });
    for (const [index, label] of ITEMS.entries()) {
      const start = cues.itemsIn + index * 0.1;
      const shown = enter(f, start);
      const gone = f.tween(cues.itemsOut + index * 0.1, 0.4);
      const alpha = shown.alpha * (1 - gone);
      if (alpha <= 0) {
        continue;
      }
      const [x, y] = itemPosition(index);
      f.text(label, x, y + shown.dy, { size: 48, alpha });
    }
  },
});
