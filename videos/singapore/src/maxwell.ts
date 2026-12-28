/** @layout Maxwell arrival scene: pin riding the TEL from Marina Bay into Maxwell (TE18) */

import { easeOutCubic, type Frame, timeline, video } from '@video/renderer';

import { maxwellBasemap } from './data/basemap.ts';
import { telApproach } from './data/lines.ts';
import { drawAttributions, drawMaxwellBasemap, drawNsl, drawTel } from './map.ts';
import { pinStyle, stationStyle, telBrown, theme } from './theme.ts';

const cues = timeline({
  approach: 0.15,
  arrive: 6.55,
});

function drawJourney(f: Frame): void {
  f.journey([
    {
      mode: 'rail',
      points: telApproach,
      start: 'approach',
      duration: cues.arrive - cues.approach,
      ease: easeOutCubic,
      path: false,
      marker: { pin: pinStyle },
      stop: {
        symbol: 'station',
        station: { ...stationStyle, code: 'TE18', color: telBrown },
        label: { primary: 'Maxwell', secondary: 'Maxwell MRT · TE18' },
        labelOffset: [0, -178],
      },
    },
  ]);
}

export default video({
  name: 'singapore-maxwell',
  duration: 7.35,
  markers: cues,
  theme,
  camera: [
    [0, [103.834, 1.273, 103.862, 1.298, 0.05]],
    [cues.arrive, [103.837, 1.2735, 103.858, 1.2875, 0.1]],
  ],
  render: [
    drawMaxwellBasemap,
    drawTel,
    drawNsl,
    drawJourney,
    (f) => drawAttributions(f, maxwellBasemap),
  ],
});
