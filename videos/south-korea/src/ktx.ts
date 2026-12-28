/** @layout KTX scene: Seoul → Busan on the real Gyeongbu high-speed railway alignment */

import { loadOsmBasemap, loadWorldMap, type OsmLayer } from '@video/data';
import {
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

const routeStyle = {
  color: walkAmber,
  width: 8,
  casing: { color: '#ffffff', width: 14 },
  glow: false,
};

const travel = cues.arriveBusan - cues.departSeoul;
const CLOSE_SPAN = 0.32;
const WIDE_SPAN = 2.6;
const DETAIL_SPAN_MAX = 0.55;
const DETAIL_SPAN_MIN = 0.42;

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

type RegionBBox = [west: number, south: number, east: number, north: number];

function drawRegionLand(f: Frame, bbox: RegionBBox): void {
  const [west, south, east, north] = bbox;
  const [left, top] = f.toScreen(lonLatToWorld([west, north]));
  const [right, bottom] = f.toScreen(lonLatToWorld([east, south]));
  f.rect([left, top, right - left, bottom - top], f.theme.land);
}

function drawCityBasemaps(f: Frame): void {
  const alpha = detailAlpha(f);
  if (alpha <= 0) {
    return;
  }
  const pastDaejeon = f.tween('departSeoul', travel, easeInOutQuad) > ktxStops.daejeon.fraction;
  const region = pastDaejeon ? busanRegion : seoulRegion;
  const regionBbox = pastDaejeon ? BUSAN_REGION_BBOX : SEOUL_REGION_BBOX;
  const basemap = pastDaejeon ? busanBasemap : seoulBasemap;
  f.withAlpha(alpha, () => {
    drawRegionLand(f, regionBbox);
    f.osm(region, { variant: 'light', styles: DETAIL_STYLES });
    f.osm(basemap, { variant: 'light', styles: DETAIL_STYLES });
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
