/** @layout KTX scene: Seoul → Busan on the real Gyeongbu high-speed railway alignment */

import {
  type BasemapPlace,
  type Camera,
  createHillshade,
  defineScene,
  type Draw,
  type Frame,
  isAttributed,
  journeyCamera,
  type JourneyLayer,
  journeyLayer,
  type JourneySpec,
  type LonLat,
  type MarkerSource,
  type MultiScaleBasemap,
  multiScaleBasemap,
  pointAlongRoute,
  stationStop,
  timeline,
  video,
  type VideoSpec,
  worldLayer,
} from '@video/renderer';

import { lensCameraFor, printLook, VIEWPORT } from './camera.ts';
import {
  KTX_BBOX,
  KTX_DETAIL_LAYERS,
  KTX_REGION_LAYERS,
  type KtxSceneData,
  loadKtxSceneData,
} from './data/ktx-scene.ts';
import type { KtxData } from './data/ktx.ts';
import { drawFadedLabels, exitTime, type FadedLabel, fadeWindow, withoutLabel } from './labels.ts';
import { drawPlate } from './plate.ts';
import { basemapOptions, creditOptions, stopLabelOptions, theme, walkAmber } from './theme.ts';

const cues = timeline({
  departSeoul: 0.15,
  arriveBusan: ['departSeoul', 10.6],
});

const CLOSE_SPAN = 0.075;
const WIDE_SPAN = 2.6;
const BASEMAP_EDGE_FADE = 0.035;
const TERRAIN_OPACITY = 0.35;
const STOP_REVEAL = 0.35;
const STOP_FADE = 0.6;
const VIA_LEAD = 0.45;
const VIA_FADE = 0.4;
const VIA_HOLD = 1.3;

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

function createStops(ktx: KtxData) {
  return {
    seoul: stationStop({ label: ktx.stops.seoul.label, labelOptions: stopLabelOptions }),
    daejeon: stationStop({ label: ktx.stops.daejeon.label, labelOptions: stopLabelOptions }),
    dongdaegu: stationStop({ label: ktx.stops.dongdaegu.label, labelOptions: stopLabelOptions }),
    busan: stationStop({ label: ktx.stops.busan.label, labelOptions: stopLabelOptions }),
  };
}

type KtxStops = ReturnType<typeof createStops>;

function createTrip(ktx: KtxData, stops: KtxStops): JourneySpec {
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
        stop: withoutLabel(stops.busan),
        via: [
          { fraction: ktx.stops.daejeon.fraction, ...withoutLabel(stops.daejeon) },
          { fraction: ktx.stops.dongdaegu.fraction, ...withoutLabel(stops.dongdaegu) },
        ],
      },
    ],
    origin: withoutLabel(stops.seoul),
  };
}

function createCamera(trip: JourneySpec) {
  return journeyCamera(trip, {
    span: ({ progress }) =>
      CLOSE_SPAN + (WIDE_SPAN - CLOSE_SPAN) * Math.sin(Math.PI * progress) ** 2,
  });
}

interface KtxLabelInput {
  ktx: KtxData;
  stops: KtxStops;
  journey: JourneyLayer;
  cameraAtTime: (time: number) => Camera;
  duration: number;
}

function viaPassTime(journey: JourneyLayer, fraction: number, markers: MarkerSource): number {
  let lo = cues.departSeoul;
  let hi = cues.arriveBusan;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    const value = journey.stateAt(mid, markers).legs[0]?.fraction ?? 0;
    if (value < fraction) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

function viaWindow(input: KtxLabelInput, fraction: number, at: LonLat) {
  const pass = viaPassTime(input.journey, fraction, cues);
  const exit = exitTime(input.cameraAtTime, at, input.duration);
  return fadeWindow(pass - VIA_LEAD, VIA_FADE, Math.min(pass + VIA_HOLD, exit));
}

function createKtxLabels(input: KtxLabelInput): Draw {
  const { ktx, stops, cameraAtTime, duration } = input;
  const route = ktx.path;
  const seoulAt = route[0]!;
  const busanAt = route[route.length - 1]!;
  const daejeonAt = pointAlongRoute(route, ktx.stops.daejeon.fraction);
  const dongdaeguAt = pointAlongRoute(route, ktx.stops.dongdaegu.fraction);
  const labels: FadedLabel[] = [
    {
      stop: stops.seoul,
      at: seoulAt,
      window: fadeWindow(-1, 0, exitTime(cameraAtTime, seoulAt, duration)),
    },
    {
      stop: stops.daejeon,
      at: daejeonAt,
      window: viaWindow(input, ktx.stops.daejeon.fraction, daejeonAt),
    },
    {
      stop: stops.dongdaegu,
      at: dongdaeguAt,
      window: viaWindow(input, ktx.stops.dongdaegu.fraction, dongdaeguAt),
    },
    {
      stop: stops.busan,
      at: busanAt,
      window: fadeWindow(
        cues.arriveBusan - STOP_REVEAL,
        STOP_FADE,
        exitTime(cameraAtTime, busanAt, duration),
      ),
    },
  ];
  return (frame) => drawFadedLabels(frame, labels);
}

function createBasemap(
  ktx: KtxSceneData,
  journey: JourneyLayer,
  switchAfter: number,
): MultiScaleBasemap<CityKey> {
  return multiScaleBasemap<CityKey>({
    places: [city('seoul', ktx), city('busan', ktx)],
    viewport: { width: VIEWPORT.width, height: VIEWPORT.height },
    basemap: { ...basemapOptions, edgeFade: BASEMAP_EDGE_FADE },
    select: (f: Frame) => {
      const fraction = journey.stateAt(f.time, f.markers).legs[0]?.fraction ?? 0;
      return fraction > switchAfter ? 'busan' : 'seoul';
    },
  });
}

function createTerrain(
  terrain: KtxSceneData['terrain'],
  basemap: MultiScaleBasemap<CityKey>,
): Draw {
  const grid = terrain;
  if (!grid) {
    return () => {};
  }
  const hillshade = createHillshade(grid);
  return (frame: Frame): void => {
    if (isAttributed(grid)) {
      frame.credit(grid);
    }
    const alpha = (1 - basemap.scaleAlpha(frame)) * TERRAIN_OPACITY;
    if (alpha <= 0) {
      return;
    }
    const raster = hillshade.get();
    if (raster) {
      drawPlate(frame, raster, alpha);
    }
  };
}

function buildKtxVideo(ktx: KtxSceneData): VideoSpec {
  const stops = createStops(ktx.ktx);
  const trip = createTrip(ktx.ktx, stops);
  const journey = journeyLayer(trip);
  const follow = createCamera(trip);
  const duration = cues.end(0.8);
  const cameraAtTime = (time: number) => lensCameraFor(follow.at(time, VIEWPORT, cues));
  const labels = createKtxLabels({ ktx: ktx.ktx, stops, journey, cameraAtTime, duration });
  const basemap = createBasemap(ktx, journey, ktx.ktx.stops.daejeon.fraction);
  return video({
    name: 'south-korea-ktx',
    duration,
    markers: cues,
    theme,
    look: printLook({ shutterAngle: 0 }),
    attribution: creditOptions,
    camera: (f: Frame) => lensCameraFor(follow(f)),
    render: [
      (f) => f.clear(f.theme.water),
      worldLayer(ktx.world, { grid: { step: 1, alpha: 0.45, labels: false } }),
      createTerrain(ktx.terrain, basemap),
      basemap,
      journey,
      labels,
    ],
  });
}

export default defineScene({
  name: 'south-korea-ktx',
  data: { ktx: loadKtxSceneData },
  build: ({ ktx }) => buildKtxVideo(ktx),
});
