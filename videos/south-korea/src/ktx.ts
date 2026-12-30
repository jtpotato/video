/** @layout KTX scene: Seoul → Busan on the real Gyeongbu high-speed railway alignment */

import type { OsmLayer, TerrainGrid, WithAttribution } from '@video/data';
import {
  type BakedBasemap,
  type BBox,
  bboxViewportCoverage,
  clamp01,
  createBakedBasemap,
  createOffscreenSurface,
  defineScene,
  type Frame,
  type GeoJSONFeatureCollection,
  journeyCamera,
  type JourneyLayer,
  journeyLayer,
  type JourneySpec,
  lonLatToWorld,
  type Size,
  stationStop,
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
import { basemapOptions, stationStyle, theme, walkAmber } from './theme.ts';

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

interface KtxCity {
  detailBbox: BBox;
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
    detailBbox,
    regionBbox,
    detail: createBakedBasemap(detailBbox, detailData, {
      ...common,
      layers: DETAIL_LAYERS,
      span: CLOSE_SPAN,
      oversample: DETAIL_OVERSAMPLE,
    }),
    region: createBakedBasemap(regionBbox, regionData, {
      ...common,
      layers: REGION_LAYERS,
      span: REGION_BAKE_SPAN,
      oversample: REGION_OVERSAMPLE,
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
    seoul: stationStop({ ...stationStyle, label: ktx.stops.seoul.label }),
    daejeon: stationStop({ ...stationStyle, label: ktx.stops.daejeon.label }),
    dongdaegu: stationStop({ ...stationStyle, label: ktx.stops.dongdaegu.label }),
    busan: stationStop({ ...stationStyle, label: ktx.stops.busan.label }),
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

interface CityAlphas {
  region: number;
  detail: number;
}

function cityAlphas(f: Frame, city: KtxCity, span: number): CityAlphas {
  return {
    region: regionAlpha(f, span, city.regionBbox),
    detail: detailAlpha(f, span, city.detailBbox),
  };
}

function drawCity(f: Frame, city: KtxCity, alphas: CityAlphas): void {
  if (alphas.region > 0) {
    f.withAlpha(alphas.region, () => city.region(f));
  }
  if (alphas.detail > 0) {
    f.withAlpha(alphas.detail, () => city.detail(f));
  }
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
  return (f) => {
    const city = cityAt(f);
    const span = visibleLonSpan(f.camera, f.size);
    const alphas = cityAlphas(f, city, span);
    if (alphas.region <= 0 && alphas.detail <= 0) {
      return;
    }
    drawCity(f, city, alphas);
  };
}

const HILLSHADE_LIGHT = { x: -0.55, y: -0.55, z: 0.63 };
const HILLSHADE_LIGHT_LENGTH = Math.hypot(HILLSHADE_LIGHT.x, HILLSHADE_LIGHT.y, HILLSHADE_LIGHT.z);
const HILLSHADE_PAPER = [244, 242, 236] as const;
const HILLSHADE_SHADOW = [178, 171, 156] as const;
const HILLSHADE_HIGHLIGHT = [255, 255, 255] as const;
const HILLSHADE_EXAGGERATION = 4;
const HILLSHADE_ALPHA = 255;
const HILLSHADE_SHADOW_RANGE = 0.5;
const HILLSHADE_HIGHLIGHT_RANGE = 0.35;
const TERRAIN_OPACITY = 0.35;
const HILLSHADE_SMOOTH_PASSES = 4;

interface HillshadeInput {
  heights: Float64Array;
  grid: TerrainGrid;
  cellX: number;
  cellY: number;
}

interface HillshadeRaster {
  image: CanvasImageSource;
  at: [number, number];
  size: Size;
}

function boxAverage(heights: Float64Array, grid: TerrainGrid, x: number, y: number): number {
  let sum = 0;
  let count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const xx = Math.min(grid.cols - 1, Math.max(0, x + dx));
      const yy = Math.min(grid.rows - 1, Math.max(0, y + dy));
      sum += heights[yy * grid.cols + xx]!;
      count++;
    }
  }
  return sum / count;
}

function smoothedHeights(grid: TerrainGrid): Float64Array {
  let heights = Float64Array.from(grid.heights);
  for (let pass = 0; pass < HILLSHADE_SMOOTH_PASSES; pass++) {
    const next = new Float64Array(heights.length);
    for (let y = 0; y < grid.rows; y++) {
      for (let x = 0; x < grid.cols; x++) {
        next[y * grid.cols + x] = boxAverage(heights, grid, x, y);
      }
    }
    heights = next;
  }
  return heights;
}

function sampleHeight(input: HillshadeInput, x: number, y: number): number {
  const { grid, heights } = input;
  const xx = Math.min(grid.cols - 1, Math.max(0, x));
  const yy = Math.min(grid.rows - 1, Math.max(0, y));
  return heights[yy * grid.cols + xx]!;
}

function hillshadeValue(input: HillshadeInput, x: number, y: number): number {
  const dzdx = (sampleHeight(input, x + 1, y) - sampleHeight(input, x - 1, y)) / (2 * input.cellX);
  const dzdy = (sampleHeight(input, x, y - 1) - sampleHeight(input, x, y + 1)) / (2 * input.cellY);
  const nx = -dzdx * HILLSHADE_EXAGGERATION;
  const ny = -dzdy * HILLSHADE_EXAGGERATION;
  const length = Math.hypot(nx, ny, 1);
  return (
    (nx * HILLSHADE_LIGHT.x + ny * HILLSHADE_LIGHT.y + HILLSHADE_LIGHT.z) /
    (length * HILLSHADE_LIGHT_LENGTH)
  );
}

function mixChannel(from: number, to: number, t: number): number {
  return Math.round(from + (to - from) * t);
}

function hillshadeRgba(
  input: HillshadeInput,
  x: number,
  y: number,
): [number, number, number, number] {
  if (sampleHeight(input, x, y) <= 2) {
    return [0, 0, 0, 0];
  }
  const flat = HILLSHADE_LIGHT.z / HILLSHADE_LIGHT_LENGTH;
  const shade = hillshadeValue(input, x, y);
  const shadowed = shade < flat;
  const range = shadowed ? HILLSHADE_SHADOW_RANGE : HILLSHADE_HIGHLIGHT_RANGE;
  const t = Math.min(1, Math.abs(shade - flat) / range);
  const target = shadowed ? HILLSHADE_SHADOW : HILLSHADE_HIGHLIGHT;
  return [
    mixChannel(HILLSHADE_PAPER[0], target[0], t),
    mixChannel(HILLSHADE_PAPER[1], target[1], t),
    mixChannel(HILLSHADE_PAPER[2], target[2], t),
    HILLSHADE_ALPHA,
  ];
}

function fillHillshade(data: Uint8ClampedArray, grid: TerrainGrid): void {
  const heights = smoothedHeights(grid);
  const midLat = (((grid.bbox[1] + grid.bbox[3]) / 2) * Math.PI) / 180;
  const cellX = ((grid.bbox[2] - grid.bbox[0]) * 111.32 * Math.cos(midLat)) / grid.cols;
  const cellY = ((grid.bbox[3] - grid.bbox[1]) * 110.574) / grid.rows;
  const input: HillshadeInput = { heights, grid, cellX, cellY };
  for (let y = 0; y < grid.rows; y++) {
    for (let x = 0; x < grid.cols; x++) {
      const [r, g, b, a] = hillshadeRgba(input, x, y);
      const index = (y * grid.cols + x) * 4;
      data[index] = r;
      data[index + 1] = g;
      data[index + 2] = b;
      data[index + 3] = a;
    }
  }
}

function buildHillshade(grid: TerrainGrid): HillshadeRaster | undefined {
  const surface = createOffscreenSurface(grid.cols, grid.rows);
  if (!surface || typeof surface.ctx.putImageData !== 'function') {
    return undefined;
  }
  const image = surface.ctx.createImageData(grid.cols, grid.rows);
  if (!image?.data) {
    return undefined;
  }
  fillHillshade(image.data, grid);
  surface.ctx.putImageData(image, 0, 0);
  const [left, top] = lonLatToWorld([grid.bbox[0], grid.bbox[3]]);
  const [right, bottom] = lonLatToWorld([grid.bbox[2], grid.bbox[1]]);
  return {
    image: surface.canvas,
    at: [left, top],
    size: { width: right - left, height: bottom - top },
  };
}

function createTerrainBackdrop(
  terrain: WithAttribution<TerrainGrid> | undefined,
  cityAt: CityPicker,
): (f: Frame) => void {
  let hillshade: HillshadeRaster | null | undefined;
  const terrainRaster = (): HillshadeRaster | undefined => {
    if (hillshade === undefined) {
      hillshade = terrain ? (buildHillshade(terrain) ?? null) : null;
    }
    return hillshade ?? undefined;
  };
  return (f) => {
    const city = cityAt(f);
    const span = visibleLonSpan(f.camera, f.size);
    const alpha = (1 - regionAlpha(f, span, city.regionBbox)) * TERRAIN_OPACITY;
    if (alpha <= 0) {
      return;
    }
    const raster = terrainRaster();
    if (!raster) {
      return;
    }
    if (terrain) {
      f.credit(terrain);
    }
    f.withAlpha(alpha, () => f.worldImage(raster.image, raster.at, raster.size));
  };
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
  return video({
    name: 'south-korea-ktx',
    duration: cues.end(0.8),
    markers: cues,
    theme,
    camera,
    render: [
      (f) => f.clear(f.theme.water),
      createBackdrop(ktx.world),
      createTerrainBackdrop(ktx.terrain, cityAt),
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
