import { fromCenter, slicePolyline, video } from '@video/renderer';
import type { Vec2 } from '@video/renderer';

import { THEME } from './helpers';

const TRIANGLE: Vec2[] = [
  fromCenter(-640, 160),
  fromCenter(-290, 160),
  fromCenter(-290, -40),
  fromCenter(-640, 160),
];
const [EX, EY] = fromCenter(250, 20);

export default video({
  name: 'pythag_explainer',
  duration: 6,
  theme: THEME,
  render: (f) => {
    const progress = f.tween(0, 2) - f.tween(3, 2);
    const points = slicePolyline(TRIANGLE, progress);
    if (points.length > 1) {
      f.polyline(points, { stroke: f.theme.foreground, lineWidth: 4 });
    }
    if (progress > 0) {
      f.text('a² + b² = c²', EX, EY, {
        size: 96,
        font: 'Georgia, "Times New Roman", serif',
        fontStyle: 'italic',
        color: f.theme.foreground,
        alpha: progress,
      });
    }
  },
});
