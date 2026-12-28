import { slicePolyline, video } from '@video/renderer';
import type { Vec2 } from '@video/renderer';

import { at, THEME } from './helpers';

const TRIANGLE: Vec2[] = [at(-640, 160), at(-290, 160), at(-290, -40), at(-640, 160)];
const EQUATION = at(250, 20);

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
      f.text('a² + b² = c²', EQUATION[0], EQUATION[1], {
        size: 96,
        font: 'Georgia, "Times New Roman", serif',
        fontStyle: 'italic',
        color: f.theme.foreground,
        alpha: progress,
      });
    }
  },
});
