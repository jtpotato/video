/** @layout Demo: jet-lag — a Kansai race leg over real OSM coast, roads and rail as a Jet Lag film beat */

import {
  defineScene,
  film,
  type FocusOnOptions,
  type LonLat,
  type LonLatBounds,
  lonLatToWorld,
  timeline,
  worldToLonLat,
} from '@video/renderer';

import { jetlagContent } from './content.ts';
import { basemap, prefectures } from './data/sources.ts';
import { design } from './design.ts';
import { teamRegions } from './map.ts';

const TARGET: LonLat = [135.6185, 34.846];
const HALF_WIDTH_DEG = 0.68;

function overviewBounds(): LonLatBounds {
  const [tx, ty] = lonLatToWorld(TARGET);
  const halfW = lonLatToWorld([TARGET[0] + HALF_WIDTH_DEG, TARGET[1]])[0] - tx;
  const halfH = (halfW * 9) / 16;
  const [west, north] = worldToLonLat([tx - halfW, ty - halfH]);
  const [east, south] = worldToLonLat([tx + halfW, ty + halfH]);
  return { west, south, east, north };
}

const OVERVIEW = overviewBounds();

const beats = timeline({
  open: 0,
  routes: 0.3,
  pins: 1.4,
  radius: 3.2,
  card: 5.8,
  shop: 8.0,
  close: 10.6,
});

const focus: FocusOnOptions = {
  at: 'radius',
  target: TARGET,
  overview: OVERVIEW,
  padding: 0,
  zoom: 210,
  duration: 1.2,
  ease: 'ease.camera',
};

export default defineScene({
  name: 'jet-lag',
  data: { basemap, prefectures },
  build: ({ basemap: map, prefectures: boundaries }) =>
    film({
      name: 'jet-lag',
      design,
      width: 1920,
      height: 1080,
      duration: { beat: 'close', plus: 0.4 },
      beats,
      camera: [{ at: 'open', bounds: OVERVIEW, padding: 0, ease: 'ease.camera' }],
      focus,
      slots: {
        credit: {
          kind: 'credit',
          text: '© OpenStreetMap contributors (ODbL 1.0) · Kansai, Japan · Prefectures: Natural Earth',
        },
        'top-right': {
          kind: 'scoreboard',
          title: 'RACE TO KYOTO',
          rows: [
            { name: 'Team Red', colour: 'accent', value: 3, progress: 0.82 },
            { name: 'Team Blue', colour: 'route', value: 2, progress: 0.56 },
            { name: 'Team Gold', colour: 'emphasis', value: 1, progress: 0.28 },
          ],
        },
      },
      template: { kind: 'jetlag' },
      content: jetlagContent(map, teamRegions(boundaries)),
    }),
});
