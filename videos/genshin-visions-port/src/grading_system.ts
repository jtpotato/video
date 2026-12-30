import { fromCenter, timeline, video } from '@video/renderer';
import type { Vec2 } from '@video/renderer';

import { THEME } from './helpers';

const cues = timeline({ itemsIn: 0.5, itemsOut: 2.6 });

const ITEMS = [
  'Mental Stability',
  'Misc. MBTI Factors',
  'Sacrifice',
  'Energy',
  'Conflict',
  'Self-motivation',
];

const TITLE = fromCenter(-650, -400);

function itemPosition(index: number): Vec2 {
  const column = index % 3;
  const row = Math.floor(index / 3);
  return fromCenter((column - 1) * 600, 40 + row * 150);
}

export default video({
  name: 'grading_system',
  duration: cues.end(1.0),
  markers: cues,
  theme: THEME,
  render: (f) => {
    const title = f.enter(0);
    f.text('Grading System...', TITLE[0], TITLE[1] + title.dy, { size: 64, alpha: title.alpha });
    for (const [index, label] of ITEMS.entries()) {
      const shown = f.enter(cues.itemsIn + index * 0.1, { out: cues.itemsOut + index * 0.1 });
      if (shown.alpha <= 0) {
        continue;
      }
      const [x, y] = itemPosition(index);
      f.text(label, x, y + shown.dy, { size: 48, alpha: shown.alpha });
    }
  },
});
