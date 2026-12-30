/** @layout Example: lazy dataset descriptors with bundled world map provenance */

import { datasets, provenanceOf } from '@video/data';
import { defineScene, timeline, video, worldLayer } from '@video/renderer';

export const title = 'Dataset descriptors';
export const summary =
  'datasets(import.meta.url).worldMap() is lazy, bundled, attributed, and provenance-tracked.';

const data = datasets(import.meta.url);
const cues = timeline({ intro: 0, zoom: 0.6, outro: 3.2 });

export default defineScene({
  name: 'datasets',
  data: { world: data.worldMap() },
  build: ({ world }) => {
    const source = provenanceOf(world)?.source ?? 'bundled';
    return video({
      name: 'datasets',
      width: 960,
      height: 540,
      markers: cues,
      duration: cues.end(0.8),
      camera: [
        [0, [-170, -60, 170, 75, 0.04]],
        ['zoom', [-12, 34, 20, 58, 0.12]],
      ],
      render: [
        (f) => f.clear(f.theme.water),
        worldLayer(world, { grid: { labels: false } }),
        (f) => f.text(`source: ${source}`, 60, 60, { size: 24, color: f.theme.muted }),
      ],
    });
  },
});
