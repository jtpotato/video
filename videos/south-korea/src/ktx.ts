/** @layout KTX scene: Seoul → Busan on the real Gyeongbu high-speed railway alignment */

import { loadOsmBasemap, loadWorldMap, type OsmLayer } from '@video/data';
import {
  type BakedOsmBasemap,
  bakeOsmBasemap,
  easeInOutQuad,
  type Frame,
  journeyCamera,
  journeyLayer,
  type JourneyLeg,
  lonLatToWorld,
  type ShapeStyle,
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

const DURATION = 11.55;
const CLOSE_SPAN = 0.32;
const WIDE_SPAN = 2.6;
const DETAIL_SPAN_MAX = 0.95;
const DETAIL_SPAN_MIN = 0.34;

export const world = await loadWorldMap({ resolution: '50m' });
const SEOUL_BBOX: [number, number, number, number] = [126.93, 37.52, 127.02, 37.58];
const BUSAN_BBOX: [number, number, number, number] = [129.0, 35.08, 129.1, 35.15];
// Covers the whole viewport (plus margin) while the detail basemap fades in at each end.
const SEOUL_REGION_BBOX: [number, number, number, number] = [126.25, 36.96, 127.55, 37.69];
const BUSAN_REGION_BBOX: [number, number, number, number] = [128.48, 34.99, 129.78, 35.75];

export const seoulBasemap = await loadOsmBasemap(SEOUL_BBOX, {
  cache: new URL('./data/ktx-seoul-basemap.json', import.meta.url),
  layers: DETAIL_LAYERS,
  simplify: true,
});
export const busanBasemap = await loadOsmBasemap(BUSAN_BBOX, {
  cache: new URL('./data/ktx-busan-basemap.json', import.meta.url),
  layers: DETAIL_LAYERS,
  simplify: true,
});
export const seoulRegion = await loadOsmBasemap(SEOUL_REGION_BBOX, {
  cache: new URL('./data/ktx-seoul-region.json', import.meta.url),
  layers: REGION_LAYERS,
  simplify: true,
});
export const busanRegion = await loadOsmBasemap(BUSAN_REGION_BBOX, {
  cache: new URL('./data/ktx-busan-region.json', import.meta.url),
  layers: REGION_LAYERS,
  simplify: true,
});

const DETAIL_STYLES = Object.fromEntries(
  DETAIL_LAYERS.map((layer) => [layer, { alpha: 1 }]),
) as Partial<Record<OsmLayer, ShapeStyle>>;

type LonLatBBox = [west: number, south: number, east: number, north: number];

// Baked rasters: the detailed map is sized for the closest arrival zoom with 2x
// oversampling; the regional backdrop matches the widest fade viewport.
function zoomForSpan(span: number): number {
  return 1920 / ((span / 360) * 4096);
}

interface SpanBake {
  bbox: LonLatBBox;
  layers: readonly OsmLayer[];
  span: number;
  oversample?: number;
}

function bakeAtDataSpan(data: unknown, options: SpanBake): BakedOsmBasemap | undefined {
  const { bbox, layers, span, oversample = 1 } = options;
  const width = Math.ceil((1920 * (bbox[2] - bbox[0]) * oversample) / span);
  return bakeOsmBasemap(bbox, data, {
    variant: 'light',
    layers,
    width,
    targetZoom: zoomForSpan(CLOSE_SPAN),
  });
}

interface BakedCity {
  region: BakedOsmBasemap | undefined;
  regionBbox: LonLatBBox;
  basemap: BakedOsmBasemap | undefined;
}

function bakeCity(
  region: unknown,
  regionBbox: LonLatBBox,
  basemap: unknown,
  basemapBbox: LonLatBBox,
): BakedCity {
  return {
    region: bakeAtDataSpan(region, {
      bbox: regionBbox,
      layers: REGION_LAYERS,
      span: DETAIL_SPAN_MAX,
    }),
    regionBbox,
    basemap: bakeAtDataSpan(basemap, {
      bbox: basemapBbox,
      layers: DETAIL_LAYERS,
      span: CLOSE_SPAN,
    }),
  };
}

export const seoulCity = bakeCity(seoulRegion, SEOUL_REGION_BBOX, seoulBasemap, SEOUL_BBOX);
export const busanCity = bakeCity(busanRegion, BUSAN_REGION_BBOX, busanBasemap, BUSAN_BBOX);

const routeStyle = {
  color: walkAmber,
  width: 8,
  casing: { color: '#ffffff', width: 14 },
  glow: false,
};

const travel = cues.arriveBusan - cues.departSeoul;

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

function detailAlpha(f: Frame): number {
  const span = visibleLonSpan(f.camera, f.size);
  return Math.max(0, Math.min(1, (DETAIL_SPAN_MAX - span) / (DETAIL_SPAN_MAX - DETAIL_SPAN_MIN)));
}

function drawRegionLand(f: Frame, bbox: LonLatBBox): void {
  const [west, south, east, north] = bbox;
  const [left, top] = f.toScreen(lonLatToWorld([west, north]));
  const [right, bottom] = f.toScreen(lonLatToWorld([east, south]));
  f.rect([left, top, right - left, bottom - top], f.theme.land);
}

const SEOUL_CITY = { region: seoulRegion, basemap: seoulBasemap, baked: seoulCity };
const BUSAN_CITY = {
  region: busanRegion,
  basemap: busanBasemap,
  baked: busanCity,
};

function drawBakedCity(f: Frame, city: BakedCity): boolean {
  if (!city.region || !city.basemap) {
    return false;
  }
  const { region, basemap } = city;
  f.withCamera(f.camera, () => {
    f.image(region.image, region.at, region.size);
    f.image(basemap.image, basemap.at, basemap.size);
  });
  return true;
}

function drawCityBasemaps(f: Frame): void {
  const alpha = detailAlpha(f);
  if (alpha <= 0) {
    return;
  }
  const pastDaejeon = f.tween('departSeoul', travel, easeInOutQuad) > ktxStops.daejeon.fraction;
  const city = pastDaejeon ? BUSAN_CITY : SEOUL_CITY;
  f.withAlpha(alpha, () => {
    drawRegionLand(f, city.baked.regionBbox);
    if (drawBakedCity(f, city.baked)) {
      return;
    }
    f.osm(city.region, { variant: 'light', styles: DETAIL_STYLES });
    f.osm(city.basemap, { variant: 'light', styles: DETAIL_STYLES });
  });
}

const backdrop = worldLayer(world, {
  grid: { step: 1, alpha: 0.45, labels: true },
  countries: (f) => ({ fill: f.theme.land }),
  borders: (f) => ({ stroke: f.theme.border, width: 1.3, alpha: 0.85 }),
});

export default video({
  name: 'south-korea-ktx',
  duration: DURATION,
  markers: cues,
  theme,
  attribution: [world, ktxRoute, seoulRegion, busanRegion, seoulBasemap, busanBasemap],
  camera: journeyCamera([leg], {
    span: (progress) => CLOSE_SPAN + (WIDE_SPAN - CLOSE_SPAN) * Math.sin(Math.PI * progress) ** 2,
  }),
  render: [
    backdrop,
    drawCityBasemaps,
    journeyLayer(leg, {
      origin: {
        symbol: 'station',
        pulse: false,
        station: stationStyle,
        label: stationLabel(ktxStops.seoul),
      },
    }),
  ],
});
