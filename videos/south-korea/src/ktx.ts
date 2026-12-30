/** @layout KTX scene: Seoul → Busan on the real Gyeongbu high-speed railway alignment */

import type { OsmLayer } from '@video/data';
import {
  type BakedBasemap,
  type BBox,
  bboxViewportCoverage,
  clamp01,
  createBakedBasemap,
  defineScene,
  type Frame,
  type GeoJSONFeatureCollection,
  journeyCamera,
  type JourneyLayer,
  journeyLayer,
  type JourneySpec,
  type Size,
  stationStop,
  terrainLayer,
  timeline,
  video,
  type VideoSpec,
  visibleLonSpan,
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

const DETAIL_LAYERS: readonly OsmLayer[] = KTX_DETAIL_LAYERS;
const REGION_LAYERS: readonly OsmLayer[] = KTX_REGION_LAYERS;

const VIEWPORT: Size = { width: 1920, height: 1080 };
const CLOSE_SPAN = 0.075;
const WIDE_SPAN = 2.6;
const REGION_SPAN_MIN = 0.34;
const REGION_SPAN_MAX = 0.95;
const REGION_BAKE_SPAN = 0.2;
const DETAIL_OVERSAMPLE = 1;
const REGION_OVERSAMPLE = 0.3;
const BASEMAP_EDGE_FADE = 0.035;
const COVERAGE_FADE_START = 0.35;
const TERRAIN_OPACITY = 0.35;

interface KtxCity {
  regionBbox: BBox;
  detail: BakedBasemap;
  region: BakedBasemap;
}

interface CityInput {
  detailBbox: BBox;
  regionBbox: BBox;
  detailData: GeoJSONFeatureCollection;
  regionData: GeoJSONFeatureCollection;
}

function createCity({ detailBbox, regionBbox, detailData, regionData }: CityInput): KtxCity {
  const common = {
    ...basemapOptions,
    viewport: VIEWPORT,
    edgeFade: BASEMAP_EDGE_FADE,
    background: theme.land,
  };
  return {
    regionBbox,
    detail: createBakedBasemap(detailBbox, detailData, {
      ...common,
      layers: DETAIL_LAYERS,
      span: CLOSE_SPAN,
      oversample: DETAIL_OVERSAMPLE,
      alpha: (f) => detailAlpha(f, visibleLonSpan(f.camera, f.size), detailBbox),
    }),
    region: createBakedBasemap(regionBbox, regionData, {
      ...common,
      layers: REGION_LAYERS,
      span: REGION_BAKE_SPAN,
      oversample: REGION_OVERSAMPLE,
      alpha: (f) => regionAlpha(f, visibleLonSpan(f.camera, f.size), regionBbox),
    }),
  };
}

function createCities(ktx: KtxSceneData): { seoul: KtxCity; busan: KtxCity } {
  return {
    seoul: createCity({
      detailBbox: KTX_BBOX.seoul,
      regionBbox: KTX_BBOX.seoulRegion,
      detailData: ktx.seoulBasemap,
      regionData: ktx.seoulRegion,
    }),
    busan: createCity({
      detailBbox: KTX_BBOX.busan,
      regionBbox: KTX_BBOX.busanRegion,
      detailData: ktx.busanBasemap,
      regionData: ktx.busanRegion,
    }),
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

function coverageFade(coverage: number): number {
  const t = clamp01((coverage - COVERAGE_FADE_START) / (1 - COVERAGE_FADE_START));
  return t * t * (3 - 2 * t);
}

function basemapAlpha(zoom: number, bbox: BBox, f: Frame): number {
  return zoom * coverageFade(bboxViewportCoverage(bbox, f.camera, f.size));
}

function regionAlpha(f: Frame, span: number, bbox: BBox): number {
  const zoom = clamp01((REGION_SPAN_MAX - span) / (REGION_SPAN_MAX - REGION_SPAN_MIN));
  return basemapAlpha(zoom, bbox, f);
}

function detailAlpha(f: Frame, span: number, bbox: BBox): number {
  const coverage = bbox[2] - bbox[0];
  const zoom = clamp01((coverage - span) / (coverage - CLOSE_SPAN));
  return basemapAlpha(zoom, bbox, f);
}

function drawCity(f: Frame, city: KtxCity): void {
  city.region(f);
  city.detail(f);
}

type CityPicker = (f: Frame) => KtxCity;

function createCityPicker(
  journey: JourneyLayer,
  cities: { seoul: KtxCity; busan: KtxCity },
  switchAfter: number,
): CityPicker {
  return (f) => {
    const fraction = journey.stateAt(f.time, f.markers).legs[0]?.fraction ?? 0;
    return fraction > switchAfter ? cities.busan : cities.seoul;
  };
}

function createDrawCityBasemaps(cityAt: CityPicker): (f: Frame) => void {
  return (f) => drawCity(f, cityAt(f));
}

function createTerrain(terrain: KtxSceneData['terrain'], cityAt: CityPicker) {
  return terrainLayer(terrain, {
    alpha: (f) =>
      (1 - regionAlpha(f, visibleLonSpan(f.camera, f.size), cityAt(f).regionBbox)) *
      TERRAIN_OPACITY,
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
  const cities = createCities(ktx);
  const cityAt = createCityPicker(journey, cities, ktx.ktx.stops.daejeon.fraction);
  const terrain = createTerrain(ktx.terrain, cityAt);
  return video({
    name: 'south-korea-ktx',
    duration: cues.end(0.8),
    markers: cues,
    theme,
    camera,
    render: [
      (f) => f.clear(f.theme.water),
      createBackdrop(ktx.world),
      terrain,
      createDrawCityBasemaps(cityAt),
      journey,
    ],
  });
}

export default defineScene({
  name: 'south-korea-ktx',
  data: { ktx: loadKtxSceneData },
  build: ({ ktx }) => buildKtxVideo(ktx),
});
