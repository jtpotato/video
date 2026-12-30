import { timeline, video } from '@video/renderer';

import { drawCloud } from './cloud';
import type { CloudOptions } from './cloud';
import { genshinColors, THEME } from './helpers';

const cues = timeline({ beginHide: 3.2444 });

const CLOUDS: Omit<CloudOptions, 'show'>[] = [
  { label: 'Pyro', color: genshinColors.pyro, x: -660, y: -400, seed: 11 },
  { label: 'Hydro', color: genshinColors.hydro, x: -300, y: 200, seed: 12 },
  { label: 'Anemo', color: genshinColors.anemo, x: 600, y: -200, seed: 13 },
  { label: 'Electro', color: genshinColors.electro, x: -100, y: -300, seed: 14 },
  { label: 'Dendro', color: genshinColors.dendro, x: 600, y: 300, seed: 15 },
  { label: 'Cryo', color: genshinColors.cryo, x: -600, y: 0, seed: 16 },
  { label: 'Geo', color: genshinColors.geo, x: 200, y: 0, seed: 17 },
];

export default video({
  name: 'vision_graph',
  duration: cues.end(1.3556),
  markers: cues,
  theme: THEME,
  render: (f) => {
    for (const [index, cloud] of CLOUDS.entries()) {
      const show = f.stagger(index, 0, 0.1, 0.5);
      const hide = f.stagger(index, cues.beginHide, 0.1, 0.5);
      drawCloud(f, { ...cloud, show: show - hide });
    }
  },
});
