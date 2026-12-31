/** @layout KTX scene: Seoul → Busan on the real Gyeongbu high-speed railway alignment */

import {
  type BasemapPlace,
  type Camera,
  createHillshade,
  createTheme,
  defineScene,
  type Draw,
  type Frame,
  isAttributed,
  type JourneyCamera,
  journeyCamera,
  type JourneyLayer,
  journeyLayer,
  type JourneySpec,
  type MultiScaleBasemap,
  multiScaleBasemap,
  stationStop,
  timeline,
  video,
  type VideoSpec,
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
import { bakeWorldPlate, drawPlate, viewUnion, type WorldPlate } from './plate.ts';
import { basemapOptions, creditOptions, stopLabelOptions, theme, walkAmber } from './theme.ts';

const cues = timeline({
  departSeoul: 0.15,
  arriveBusan: ['departSeoul', 10.6],
});

const CLOSE_SPAN = 0.075;
const WIDE_SPAN = 2.6;
const BASEMAP_EDGE_FADE = 0.035;
const TERRAIN_OPACITY = 0.35;
const BASEMAP_OPAQUE_ZOOM = 496;
const BACKDROP_DENSITY = 110;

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
    seoul: stationStop({ label: ktx.stops.seoul.label, labelOptions: stopLabelOptions }),
    daejeon: stationStop({ label: ktx.stops.daejeon.label, labelOptions: stopLabelOptions }),
    dongdaegu: stationStop({ label: ktx.stops.dongdaegu.label, labelOptions: stopLabelOptions }),
    busan: stationStop({ label: ktx.stops.busan.label, labelOptions: stopLabelOptions }),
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

function backdropCameras(follow: JourneyCamera, duration: number): Camera[] {
  const cameras: Camera[] = [];
  for (let time = 0; time <= duration; time += 0.05) {
    const camera = follow.at(time, VIEWPORT, cues);
    if (camera.zoom < BASEMAP_OPAQUE_ZOOM) {
      cameras.push(camera);
    }
  }
  return cameras.length > 0 ? cameras : [follow.at(duration / 2, VIEWPORT, cues)];
}

function createBackdrop(world: KtxSceneData['world'], follow: JourneyCamera): Draw {
  const region = viewUnion(backdropCameras(follow, cues.end(0.8)));
  const palette = createTheme(theme);
  const colors = { land: palette.land, border: palette.border };
  let tried = false;
  let plate: WorldPlate | undefined;
  return (frame: Frame): void => {
    frame.credit(world);
    frame.grid({ step: 1, alpha: 0.45, labels: true });
    if (!tried) {
      tried = true;
      plate = bakeWorldPlate(world, region, BACKDROP_DENSITY, colors);
    }
    if (plate) {
      drawPlate(frame, plate);
    }
  };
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
    const alpha = (1 - basemap.scaleAlpha(frame)) * TERRAIN_OPACITY;
    if (alpha <= 0) {
      return;
    }
    if (isAttributed(grid)) {
      frame.credit(grid);
    }
    const raster = hillshade.get();
    if (raster) {
      drawPlate(frame, raster, alpha);
    }
  };
}

function buildKtxVideo(ktx: KtxSceneData): VideoSpec {
  const trip = createTrip(ktx.ktx);
  const journey = journeyLayer(trip);
  const follow = createCamera(trip);
  const basemap = createBasemap(ktx, journey, ktx.ktx.stops.daejeon.fraction);
  return video({
    name: 'south-korea-ktx',
    duration: cues.end(0.8),
    markers: cues,
    theme,
    look: printLook({ shutterAngle: 0 }),
    attribution: creditOptions,
    camera: (f: Frame) => lensCameraFor(follow(f)),
    render: [
      (f) => f.clear(f.theme.water),
      createBackdrop(ktx.world, follow),
      createTerrain(ktx.terrain, basemap),
      basemap,
      journey,
    ],
  });
}

export default defineScene({
  name: 'south-korea-ktx',
  data: { ktx: loadKtxSceneData },
  build: ({ ktx }) => buildKtxVideo(ktx),
});
