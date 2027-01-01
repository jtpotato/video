/** @layout KTX scene: Seoul → Busan on the real Gyeongbu high-speed railway alignment */

import { defineScene, film, timeline } from '@video/renderer';

import { KTX_BBOX, loadKtxSceneData } from './data/ktx-scene.ts';
import { design } from './design.ts';

const beats = timeline({
  departSeoul: 0.15,
  arriveBusan: ['departSeoul', 10.6],
});

export default defineScene({
  name: 'south-korea-ktx',
  data: { ktx: loadKtxSceneData },
  build: ({ ktx }) =>
    film({
      name: 'south-korea-ktx',
      design,
      duration: { beat: 'arriveBusan', plus: 0.8 },
      beats,
      content: {
        world: ktx.world,
        places: [
          {
            key: 'seoul',
            detail: { bbox: KTX_BBOX.seoul, data: ktx.seoulBasemap },
            region: { bbox: KTX_BBOX.seoulRegion, data: ktx.seoulRegion },
          },
          {
            key: 'busan',
            detail: { bbox: KTX_BBOX.busan, data: ktx.busanBasemap },
            region: { bbox: KTX_BBOX.busanRegion, data: ktx.busanRegion },
          },
        ],
        switchAfter: ktx.ktx.stops.daejeon.fraction,
        path: ktx.ktx.path,
        start: 'departSeoul',
        end: 'arriveBusan',
        origin: { label: ktx.ktx.stops.seoul.label },
        destination: { label: ktx.ktx.stops.busan.label },
        via: [
          {
            fraction: ktx.ktx.stops.daejeon.fraction,
            label: ktx.ktx.stops.daejeon.label,
          },
          {
            fraction: ktx.ktx.stops.dongdaegu.fraction,
            label: ktx.ktx.stops.dongdaegu.label,
          },
        ],
      },
      template: { kind: 'ktx' },
    }),
});
