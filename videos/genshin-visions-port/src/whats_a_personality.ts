import { timeline, video } from '@video/renderer';
import type { Vec2 } from '@video/renderer';

import { at, enter, mixPoint, THEME } from './helpers';

const cues = timeline({
  trigger1: 2.9174,
  beginDisplayingFactors: 5.3765,
  collapse: ['beginDisplayingFactors', 2.0],
});

const FACTORS = ['Factors?', 'Energy?', 'MBTI?', 'Tragic backstory?', 'Braincells?'];
const CENTER = at(0, 0);

function spawnTime(index: number): number {
  return index === 0 ? cues.trigger1 : cues.beginDisplayingFactors + (index - 1) * 0.45;
}

function ringPosition(index: number): Vec2 {
  const angle = ((index * 72 - 90) * Math.PI) / 180;
  return at(Math.cos(angle) * 400, Math.sin(angle) * 400);
}

export default video({
  name: 'whats_a_personality',
  duration: 8.9,
  markers: cues,
  theme: THEME,
  render: (f) => {
    const title = enter(f, 0);
    const titleOut = f.tween(cues.collapse + 0.6, 0.5);
    f.text('The Challenges:', CENTER[0], CENTER[1] + title.dy, {
      size: 64,
      alpha: title.alpha * (1 - titleOut),
    });
    const collapse = f.tween(cues.collapse, 0.6);
    for (const [index, label] of FACTORS.entries()) {
      const shown = f.tween(spawnTime(index), 0.45);
      const alpha = shown * (1 - collapse);
      if (alpha <= 0) {
        continue;
      }
      const [x, y] = mixPoint(CENTER, ringPosition(index), shown * (1 - collapse));
      f.text(label, x, y, { size: 64, alpha });
    }
  },
});
