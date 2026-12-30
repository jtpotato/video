import { fromCenter, mixPoint, timeline, video } from '@video/renderer';
import type { Vec2 } from '@video/renderer';

import { THEME } from './helpers';

const cues = timeline({
  trigger1: 2.9174,
  beginDisplayingFactors: 5.3765,
  collapse: ['beginDisplayingFactors', 2.0],
});

const FACTORS = ['Factors?', 'Energy?', 'MBTI?', 'Tragic backstory?', 'Braincells?'];
const CENTER = fromCenter(0, 0);

function spawnTime(index: number): number {
  return index === 0 ? cues.trigger1 : cues.beginDisplayingFactors + (index - 1) * 0.45;
}

function ringPosition(index: number): Vec2 {
  const angle = ((index * 72 - 90) * Math.PI) / 180;
  return fromCenter(Math.cos(angle) * 400, Math.sin(angle) * 400);
}

export default video({
  name: 'whats_a_personality',
  duration: cues.end(1.5235),
  markers: cues,
  theme: THEME,
  render: (f) => {
    const [cx, cy] = CENTER;
    const title = f.enter(0, { out: cues.collapse + 0.6, outDuration: 0.5 });
    f.text('The Challenges:', cx, cy + title.dy, { size: 64, alpha: title.alpha });
    const collapse = f.tween(cues.collapse, 0.6);
    for (const [index, label] of FACTORS.entries()) {
      const shown = f.tween(spawnTime(index), 0.45);
      const alpha = shown * (1 - collapse);
      if (alpha <= 0) {
        continue;
      }
      const [x, y] = mixPoint(CENTER, ringPosition(index), alpha);
      f.text(label, x, y, { size: 64, alpha });
    }
  },
});
