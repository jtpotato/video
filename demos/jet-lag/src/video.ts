/** @layout Demo: jet-lag — a race leg across the low countries as a Jet Lag film beat */

import { defineScene, film, type FocusOnOptions, timeline } from '@video/renderer';

import { jetlagContent } from './content.ts';
import { design } from './design.ts';
import { basemap, regions } from './map.ts';

const beats = timeline({
  open: 0,
  routes: 0.4,
  pins: 2.0,
  caught: 4.5,
  radius: 6.1,
  card: 8.0,
  shop: 10.0,
  close: 11.8,
});

const focus: FocusOnOptions = {
  at: 'radius',
  target: [4.2, 51.3],
  overview: { west: 2.0, south: 49.4, east: 6.4, north: 52.2 },
  padding: 0.04,
  zoom: 440,
  duration: 1.1,
  ease: 'ease.camera',
};

export default defineScene({
  name: 'jet-lag',
  data: { basemap: () => basemap, regions: () => regions },
  build: ({ basemap: map, regions: teams }) =>
    film({
      name: 'jet-lag',
      design,
      width: 1920,
      height: 1080,
      duration: { beat: 'close', plus: 0.4 },
      beats,
      camera: [
        {
          at: 'open',
          bounds: { west: 2.0, south: 49.4, east: 6.4, north: 52.2 },
          padding: 0.04,
          ease: 'ease.camera',
        },
      ],
      focus,
      slots: {
        credit: { kind: 'credit', text: 'Synthetic demo map · Jet Lag style' },
        'top-right': {
          kind: 'scoreboard',
          title: 'RACE TO LILLE',
          rows: [
            { name: 'Team Red', colour: 'accent', value: 3, progress: 0.82 },
            { name: 'Team Blue', colour: 'route', value: 2, progress: 0.56 },
            { name: 'Team Gold', colour: 'emphasis', value: 1, progress: 0.28 },
          ],
        },
      },
      template: { kind: 'jetlag' },
      content: jetlagContent(map, teams),
    }),
});
