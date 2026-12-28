import { timeline, video } from '@video/renderer';

import { drawCloud } from './cloud';
import type { CloudOptions } from './cloud';
import { at, genshinColors, mixColor, mixPoint, THEME } from './helpers';

const cues = timeline({ clouds: 0.6, moveHolder: 3.7, hideClouds: 5.0, fadeHolder: 6.0 });

const CLOUDS: Omit<CloudOptions, 'show'>[] = [
  { label: 'Dendro', color: genshinColors.dendro, x: -700, y: 0, seed: 21 },
  { label: 'Pyro', color: genshinColors.pyro, x: -300, y: -400, seed: 22 },
  { label: 'Hydro', color: genshinColors.hydro, x: 300, y: -300, seed: 23 },
  { label: 'Cryo', color: genshinColors.cryo, x: 630, y: 100, seed: 24 },
];

const HOLDER_START = at(0, 0);
const HOLDER_END = at(370, 60);

export default video({
  name: 'new_vision_grant',
  duration: 6.7,
  markers: cues,
  theme: THEME,
  render: (f) => {
    for (const [index, cloud] of CLOUDS.entries()) {
      const show = f.stagger(index, cues.clouds, 0.8, 0.6);
      const hide = f.stagger(index, cues.hideClouds, 0.1, 0.5);
      drawCloud(f, { ...cloud, show: show - hide });
    }
    const enterAlpha = f.tween(0, 0.5);
    const exitAlpha = f.tween(cues.fadeHolder, 0.5);
    const alpha = enterAlpha - exitAlpha;
    if (alpha <= 0) {
      return;
    }
    const move = f.tween(cues.moveHolder, 1);
    const [x, y] = mixPoint(HOLDER_START, HOLDER_END, move);
    f.circle([x, y], 16, { fill: mixColor('#ffffff', genshinColors.cryo, move), alpha });
  },
});
