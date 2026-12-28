/** @layout Maxwell arrival scene: pin landing on Maxwell MRT (TE18) over the North-South Line */

import { easeOutCubic, type Frame, type LonLat, timeline, video } from '@video/renderer';

import { maxwellBasemap } from './data/basemap.ts';
import { maxwellStation } from './data/stations.ts';
import { drawAttributions, drawMaxwellBasemap, drawNsl } from './map.ts';
import { pinStyle, stationStyle, telBrown, theme } from './theme.ts';

const cues = timeline({
  approach: 0.15,
  arrive: 6.55,
});

const approach: LonLat[] = [[103.8402, 1.2772], maxwellStation];

function drawJourney(f: Frame): void {
  f.journey([
    {
      mode: 'rail',
      points: approach,
      start: 'approach',
      duration: cues.arrive - cues.approach,
      from: 0.45,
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
    [cues.arrive, [103.837, 1.2755, 103.851, 1.286, 0.12]],
  ],
  render: [drawMaxwellBasemap, drawNsl, drawJourney, (f) => drawAttributions(f, maxwellBasemap)],
});
