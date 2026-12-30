/** @layout KTX scene: Seoul → Busan on the real Gyeongbu high-speed railway alignment */

import {
  loadOsmBasemap,
  loadTerrain,
  loadWorldMap,
  type OsmLayer,
  type TerrainGrid,
} from '@video/data';
import {
  type BakedBasemap,
  createBakedBasemap,
  createOffscreenSurface,
  easeInOutQuad,
  type Frame,
  type GeoJSONFeatureCollection,
  journeyCamera,
  journeyLayer,
  type JourneyLeg,
  type LonLatBBox,
  lonLatToWorld,
  type Size,
  timeline,
  video,
  visibleLonSpan,
  worldLayer,
} from '@video/renderer';

import { ktxPath, ktxRoute, ktxStops } from './data/ktx.ts';
import { stationStyle, theme, walkAmber } from './theme.ts';

const cues = timeline({ departSeoul: 0.15, arriveBusan: 10.75 });

const DETAIL_LAYERS: readonly OsmLayer[] = [
  'ocean',
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
];

const REGION_LAYERS: readonly OsmLayer[] = ['ocean', 'green', 'water', 'road_major'];

const VIEWPORT: Size = { width: 1920, height: 1080 };
const DURATION = 11.55;
const CLOSE_SPAN = 0.085;
const WIDE_SPAN = 2.6;
const REGION_SPAN_MIN = 0.34;
const REGION_SPAN_MAX = 0.95;
const REGION_BAKE_SPAN = 0.2;
const DETAIL_OVERSAMPLE = 1;
const REGION_OVERSAMPLE = 0.3;

const world = await loadWorldMap({ resolution: '50m' });
const SEOUL_BBOX = [126.93, 37.52, 127.02, 37.58] as [number, number, number, number];
const BUSAN_BBOX = [129.0, 35.08, 129.1, 35.15] as [number, number, number, number];
const SEOUL_REGION_BBOX = [126.25, 36.96, 127.55, 37.69] as [number, number, number, number];
const BUSAN_REGION_BBOX = [128.48, 34.99, 129.78, 35.75] as [number, number, number, number];
const TERRAIN_BBOX = [126.2, 34.85, 129.8, 37.85] as [number, number, number, number];

const seoulBasemap = await loadOsmBasemap(SEOUL_BBOX, {
  cache: new URL('./data/ktx-seoul-basemap.json', import.meta.url),
  layers: DETAIL_LAYERS,
  simplify: true,
});
const busanBasemap = await loadOsmBasemap(BUSAN_BBOX, {
  cache: new URL('./data/ktx-busan-basemap.json', import.meta.url),
  layers: DETAIL_LAYERS,
  simplify: true,
});
const seoulRegion = await loadOsmBasemap(SEOUL_REGION_BBOX, {
  cache: new URL('./data/ktx-seoul-region.json', import.meta.url),
  layers: REGION_LAYERS,
  simplify: true,
});
const busanRegion = await loadOsmBasemap(BUSAN_REGION_BBOX, {
  cache: new URL('./data/ktx-busan-region.json', import.meta.url),
  layers: REGION_LAYERS,
  simplify: true,
});

const terrain = await loadTerrain(TERRAIN_BBOX, {
  cache: new URL('./data/ktx-terrain.json', import.meta.url),
  zoom: 9,
  size: 512,
}).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.warn(`KTX terrain backdrop unavailable, continuing without it: ${message}`);
  return undefined;
});

interface KtxCity {
  detailBbox: LonLatBBox;
  regionBbox: LonLatBBox;
  detailData: GeoJSONFeatureCollection;
  regionData: GeoJSONFeatureCollection;
  detail: BakedBasemap;
  region: BakedBasemap;
}

function makeCity(
  detailBbox: LonLatBBox,
  regionBbox: LonLatBBox,
  detailData: GeoJSONFeatureCollection,
  regionData: GeoJSONFeatureCollection,
): KtxCity {
  const common = { variant: 'light' as const, viewport: VIEWPORT };
  return {
    detailBbox,
    regionBbox,
    detailData,
    regionData,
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

const seoulCity = makeCity(SEOUL_BBOX, SEOUL_REGION_BBOX, seoulBasemap, seoulRegion);
const busanCity = makeCity(BUSAN_BBOX, BUSAN_REGION_BBOX, busanBasemap, busanRegion);

const routeStyle = {
  color: walkAmber,
  width: 8,
  casing: { color: '#ffffff', width: 14 },
  glow: false,
};

const stationLabel = (stop: { korean: string; latin: string }) => ({
  primary: stop.korean,
  secondary: stop.latin,
});

const leg: JourneyLeg = {
  mode: 'rail',
  points: ktxPath,
  start: 'departSeoul',
  end: 'arriveBusan',
  ease: easeInOutQuad,
  path: routeStyle,
  marker: { kind: 'train', train: { color: walkAmber, length: 74, width: 24, cars: 4 } },
  stop: { station: stationStyle, label: stationLabel(ktxStops.busan) },
  via: [
    {
      fraction: ktxStops.daejeon.fraction,
      station: stationStyle,
      label: stationLabel(ktxStops.daejeon),
    },
    {
      fraction: ktxStops.dongdaegu.fraction,
      station: stationStyle,
      label: stationLabel(ktxStops.dongdaegu),
    },
  ],
};

const journey = journeyLayer(leg, {
  origin: {
    symbol: 'station',
    pulse: false,
    station: stationStyle,
    label: stationLabel(ktxStops.seoul),
  },
});

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function regionAlpha(span: number): number {
  return clamp01((REGION_SPAN_MAX - span) / (REGION_SPAN_MAX - REGION_SPAN_MIN));
}

function detailAlpha(span: number, bbox: LonLatBBox): number {
  const coverage = bbox[2] - bbox[0];
  return clamp01((coverage - span) / (coverage - CLOSE_SPAN));
}

function drawRegionLand(f: Frame, bbox: LonLatBBox): void {
  const [west, south, east, north] = bbox;
  const [left, top] = f.screen([west, north]);
  const [right, bottom] = f.screen([east, south]);
  f.rect([left, top, right - left, bottom - top], f.theme.land);
}

function drawCity(f: Frame, city: KtxCity, span: number): void {
  const region = regionAlpha(span);
  const detail = detailAlpha(span, city.detailBbox);
  if (region > 0) {
    f.withAlpha(region, () => {
      drawRegionLand(f, city.regionBbox);
      if (!city.region.draw(f)) {
        f.osm(city.regionData, { variant: 'light', layers: REGION_LAYERS });
      }
    });
  }
  if (detail > 0) {
    f.withAlpha(detail, () => {
      if (!city.detail.draw(f)) {
        f.osm(city.detailData, { variant: 'light', layers: DETAIL_LAYERS });
      }
    });
  }
}

function drawCityBasemaps(f: Frame): void {
  const span = visibleLonSpan(f.camera, f.size);
  if (regionAlpha(span) <= 0) {
    return;
  }
  const fraction = journey.state(f).legs[0]?.fraction ?? 0;
  drawCity(f, fraction > ktxStops.daejeon.fraction ? busanCity : seoulCity, span);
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

let hillshade: HillshadeRaster | null | undefined;

function terrainRaster(): HillshadeRaster | undefined {
  if (hillshade === undefined) {
    hillshade = terrain ? (buildHillshade(terrain) ?? null) : null;
  }
  return hillshade ?? undefined;
}

function drawTerrainBackdrop(f: Frame): void {
  const alpha = (1 - regionAlpha(visibleLonSpan(f.camera, f.size))) * TERRAIN_OPACITY;
  if (alpha <= 0) {
    return;
  }
  const raster = terrainRaster();
  if (!raster) {
    return;
  }
  f.withAlpha(alpha, () => f.worldImage(raster.image, raster.at, raster.size));
}

const backdrop = worldLayer(world, {
  grid: { step: 1, alpha: 0.45, labels: true },
  countries: (f) => ({ fill: f.theme.land }),
  borders: (f) => ({ stroke: f.theme.border, width: 1.3, alpha: 0.85 }),
});

const attribution = [
  world,
  ktxRoute,
  seoulRegion,
  busanRegion,
  seoulBasemap,
  busanBasemap,
  ...(terrain ? [terrain] : []),
];

export default video({
  name: 'south-korea-ktx',
  duration: DURATION,
  markers: cues,
  theme,
  attribution,
  camera: journeyCamera([leg], {
    span: ({ progress }) =>
      CLOSE_SPAN + (WIDE_SPAN - CLOSE_SPAN) * Math.sin(Math.PI * progress) ** 2,
  }),
  render: [backdrop, drawTerrainBackdrop, drawCityBasemaps, journey],
});
