/** @layout Example: lazy defineScene with typed data loaders and marker-timed video */

import { loadWorldMap } from '@video/data';
import {
  defineScene,
  type GeoJSONFeature,
  scene,
  timeline,
  video,
  worldLayer,
} from '@video/renderer';

export const title = 'Lazy scene definitions';
export const summary =
  'defineScene() loads data lazily, then build() returns a marker-timed video.';

const cues = timeline({ intro: 0, focus: 0.7, outro: 3.4 });
const HIGHLIGHT = new Set(['826', '250', '380']);
const highlightStyle = (feature: GeoJSONFeature) =>
  HIGHLIGHT.has(String(feature.id)) ? { fill: '#2c4d7a' } : undefined;

export default defineScene({
  name: 'scene-definition',
  data: { world: () => loadWorldMap() },
  build: ({ world }) =>
    video({
      name: 'scene-definition',
      width: 960,
      height: 540,
      markers: cues,
      duration: cues.end(0.8),
      camera: [
        [0, [-170, -60, 170, 75, 0.04]],
        ['focus', [-12, 34, 20, 58, 0.12]],
      ],
      render: [
        (f) => f.clear(f.theme.water),
        worldLayer(world, {
          grid: { labels: false },
          countries: (f) => ({
            fill: f.theme.land,
            stroke: f.theme.border,
            width: 1,
            featureStyle: highlightStyle,
          }),
        }),
        scene({ in: 0.2, out: 'outro', fadeIn: 0.4, fadeOut: 0.4 }, (f) =>
          f.text('defineScene()', 480, 90, { size: 52, align: 'center', weight: 700 }),
        ),
      ],
    }),
});
