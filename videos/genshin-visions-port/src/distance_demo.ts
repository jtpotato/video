import { timeline, video } from '@video/renderer';
import type { Vec2 } from '@video/renderer';

import { at, distance, genshinColors, mixPoint, steppedPosition, THEME } from './helpers';
import type { PositionMove } from './helpers';

const cues = timeline({ circle2: 0.5, line: 1.5, label: 2.0, moves: 3.0, fadeOut: 9.0 });

const CIRCLE1: Vec2 = at(-400, 0);
const MOVES: PositionMove[] = [
  { at: 1.0, to: at(100, 0), duration: 1 },
  { at: cues.moves, to: at(100, 100) },
  { at: cues.moves + 1, to: at(700, 300) },
  { at: cues.moves + 2, to: at(-400, -300) },
  { at: cues.moves + 3, to: at(-500, 100) },
  { at: cues.moves + 4, to: at(300, -500) },
  { at: cues.moves + 5, to: at(0, 0) },
];

export default video({
  name: 'distance_demo',
  duration: 11.2,
  markers: cues,
  theme: THEME,
  render: (f) => {
    const circle1Pos = mixPoint(at(0, 0), CIRCLE1, f.tween(0, 1));
    const circle2Pos = steppedPosition(f.time, at(-100, 0), MOVES);
    const circle2Alpha = f.tween(cues.circle2, 1) * (1 - f.tween(cues.fadeOut + 1.0, 0.5));

    const lineProgress = f.tween(cues.line, 2);
    const lineAlpha = f.tween(cues.line, 1) * (1 - f.tween(cues.fadeOut, 0.5));
    if (lineAlpha > 0 && lineProgress > 0) {
      const tip = mixPoint(CIRCLE1, circle2Pos, lineProgress);
      f.line(CIRCLE1, tip, {
        stroke: genshinColors.cryo,
        width: 6,
        lineDash: [32, 32],
        alpha: lineAlpha,
      });
    }

    const circle1Alpha = f.tween(0, 1) * (1 - f.tween(cues.fadeOut + 1.5, 0.5));
    if (circle1Alpha > 0) {
      f.circle(circle1Pos, 16, { fill: f.theme.foreground, alpha: circle1Alpha });
    }
    if (circle2Alpha > 0) {
      f.circle(circle2Pos, 16, { fill: f.theme.foreground, alpha: circle2Alpha });
      const labelAlpha = f.tween(cues.label, 1) * (1 - f.tween(cues.fadeOut + 0.5, 0.5));
      const value = distance(CIRCLE1, circle2Pos).toFixed(2);
      f.text(`d = ${value}px`, circle2Pos[0] + 200, circle2Pos[1], {
        size: 40,
        color: '#e8d913',
        alpha: labelAlpha,
      });
    }
  },
});
