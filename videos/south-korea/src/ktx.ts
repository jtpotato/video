/** @layout KTX scene: Seoul → Busan on the real Gyeongbu high-speed railway alignment */

import {
  type BasemapPlace,
  defineScene,
  type Frame,
  journeyCamera,
  type JourneyLayer,
  journeyLayer,
  type JourneySpec,
  type MultiScaleBasemap,
  multiScaleBasemap,
  stationStop,
  terrainLayer,
  timeline,
  video,
  type VideoSpec,
  worldLayer,
} from '@video/renderer';

import {
  KTX_BBOX,
  KTX_DETAIL_LAYERS,
  KTX_REGION_LAYERS,
  type KtxSceneData,
  loadKtxSceneData,
} from './data/ktx-scene.ts';
import type { KtxData } from './data/ktx.ts';
import { basemapOptions, theme, walkAmber } from './theme.ts';

const cues = timeline({
  departSeoul: 0.15,
  arriveBusan: ['departSeoul', 10.6],
});

const CLOSE_SPAN = 0.075;
const WIDE_SPAN = 2.6;
const BASEMAP_EDGE_FADE = 0.035;
const TERRAIN_OPACITY = 0.35;

type CityKey = 'seoul' | 'busan';

function city(key: CityKey, ktx: KtxSceneData): BasemapPlace<CityKey> {
  const detailBbox = KTX_BBOX[key];
  return {
    key,
    scales: [
      {
        bbox: KTX_BBOX[`${key}Region`],
        data: ktx[`${key}Region`],
        span: 0.2,
        layers: KTX_REGION_LAYERS,
        oversample: 0.3,
        fade: { from: 0.34, to: 0.95 },
      },
      {
        bbox: detailBbox,
        data: ktx[`${key}Basemap`],
        span: CLOSE_SPAN,
        layers: KTX_DETAIL_LAYERS,
        oversample: 1,
        fade: { from: CLOSE_SPAN, to: detailBbox[2] - detailBbox[0] },
      },
    ],
  };
}

function createTrip(ktx: KtxData): JourneySpec {
  const stops = {
    seoul: stationStop({ label: ktx.stops.seoul.label }),
    daejeon: stationStop({ label: ktx.stops.daejeon.label }),
    dongdaegu: stationStop({ label: ktx.stops.dongdaegu.label }),
    busan: stationStop({ label: ktx.stops.busan.label }),
  };
  const routeStyle = {
    color: walkAmber,
    width: 8,
    casing: { color: '#ffffff', width: 14 },
    glow: false,
  };
  return {
    legs: [
      {
        mode: 'rail',
        points: ktx.path,
        start: 'departSeoul',
        end: 'arriveBusan',
        path: routeStyle,
        marker: { kind: 'train', train: { color: walkAmber, length: 74, width: 24, cars: 4 } },
        stop: stops.busan,
        via: [
          { fraction: ktx.stops.daejeon.fraction, ...stops.daejeon },
          { fraction: ktx.stops.dongdaegu.fraction, ...stops.dongdaegu },
        ],
      },
    ],
    origin: stops.seoul,
  };
}

function createCamera(trip: JourneySpec) {
  return journeyCamera(trip, {
    span: ({ progress }) =>
      CLOSE_SPAN + (WIDE_SPAN - CLOSE_SPAN) * Math.sin(Math.PI * progress) ** 2,
  });
}

function createBasemap(
  ktx: KtxSceneData,
  journey: JourneyLayer,
  switchAfter: number,
): MultiScaleBasemap<CityKey> {
  return multiScaleBasemap<CityKey>({
    places: [city('seoul', ktx), city('busan', ktx)],
    viewport: { width: 1920, height: 1080 },
    basemap: { ...basemapOptions, edgeFade: BASEMAP_EDGE_FADE },
    select: (f: Frame) => {
      const fraction = journey.stateAt(f.time, f.markers).legs[0]?.fraction ?? 0;
      return fraction > switchAfter ? 'busan' : 'seoul';
    },
  });
}

function createBackdrop(world: KtxSceneData['world']) {
  return worldLayer(world, {
    grid: { step: 1, alpha: 0.45, labels: true },
    countries: (f) => ({ fill: f.theme.land }),
    borders: (f) => ({ stroke: f.theme.border, width: 1.3, alpha: 0.85 }),
  });
}

function buildKtxVideo(ktx: KtxSceneData): VideoSpec {
  const trip = createTrip(ktx.ktx);
  const journey = journeyLayer(trip);
  const camera = createCamera(trip);
  const basemap = createBasemap(ktx, journey, ktx.ktx.stops.daejeon.fraction);
  const terrain = terrainLayer(ktx.terrain, {
    alpha: (f) => (1 - basemap.scaleAlpha(f)) * TERRAIN_OPACITY,
  });
  return video({
    name: 'south-korea-ktx',
    duration: cues.end(0.8),
    markers: cues,
    theme,
    camera,
    render: [(f) => f.clear(f.theme.water), createBackdrop(ktx.world), terrain, basemap, journey],
  });
}

export default defineScene({
  name: 'south-korea-ktx',
  data: { ktx: loadKtxSceneData },
  build: ({ ktx }) => buildKtxVideo(ktx),
});
