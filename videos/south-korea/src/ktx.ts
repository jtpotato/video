/** @layout KTX scene: Seoul → Busan on the real Gyeongbu high-speed railway alignment */

import { loadOsmBasemap, loadWorldMap, type OsmLayer } from '@video/data';
import {
  type CameraKey,
  easeInOutQuad,
  type Easing,
  type Frame,
  lonLatToWorld,
  pointAlongRoute,
  type ShapeStyle,
  simplifyBasemap,
  timeline,
  type Vec2,
  video,
  WORLD_SIZE,
  worldToLonLat,
} from '@video/renderer';

import { ktxPath, ktxRoute, type KtxStop, ktxStops } from './data/ktx.ts';
import { stationStyle, theme, walkAmber } from './theme.ts';

const cues = timeline({
  departSeoul: 0.15,
  arriveBusan: 10.75,
});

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

export const seoulBasemap = simplifyBasemap(
  await loadOsmBasemap(SEOUL_BBOX, {
    cache: new URL('./data/ktx-seoul-basemap.json', import.meta.url),
    layers: DETAIL_LAYERS,
  }),
);
export const busanBasemap = simplifyBasemap(
  await loadOsmBasemap(BUSAN_BBOX, {
    cache: new URL('./data/ktx-busan-basemap.json', import.meta.url),
    layers: DETAIL_LAYERS,
  }),
);
export const seoulRegion = simplifyBasemap(
  await loadOsmBasemap(SEOUL_REGION_BBOX, {
    cache: new URL('./data/ktx-seoul-region.json', import.meta.url),
    layers: REGION_LAYERS,
  }),
);
export const busanRegion = simplifyBasemap(
  await loadOsmBasemap(BUSAN_REGION_BBOX, {
    cache: new URL('./data/ktx-busan-region.json', import.meta.url),
    layers: REGION_LAYERS,
  }),
);

const travel = cues.arriveBusan - cues.departSeoul;

const routeStyle = {
  color: walkAmber,
  width: 8,
  casing: { color: '#ffffff', width: 14 },
  glow: false,
};

type View = [number, number, number, number, number];

const LINEAR: Easing = (t) => t;
const CAMERA_STEP = 0.1;
const CLOSE_SPAN = 0.32;
const WIDE_SPAN = 2.6;

function progressAt(time: number): number {
  const raw = Math.max(0, Math.min(1, (time - cues.departSeoul) / travel));
  return easeInOutQuad(raw);
}

function passTime(fraction: number): number {
  const raw = fraction < 0.5 ? Math.sqrt(fraction / 2) : 1 - Math.sqrt((1 - fraction) / 2);
  return cues.departSeoul + raw * travel;
}

function spanAt(time: number): number {
  const raw = Math.max(0, Math.min(1, (time - cues.departSeoul) / travel));
  return CLOSE_SPAN + (WIDE_SPAN - CLOSE_SPAN) * Math.sin(Math.PI * raw) ** 2;
}

function viewAt(time: number): View {
  const [lon, lat] = pointAlongRoute(ktxPath, progressAt(time));
  const [wx, wy] = lonLatToWorld([lon, lat]);
  const halfWidth = ((spanAt(time) / 360) * WORLD_SIZE) / 2;
  const halfHeight = halfWidth * (9 / 16);
  const [west] = worldToLonLat([wx - halfWidth, wy]);
  const [east] = worldToLonLat([wx + halfWidth, wy]);
  const [, north] = worldToLonLat([wx, wy - halfHeight]);
  const [, south] = worldToLonLat([wx, wy + halfHeight]);
  return [west, south, east, north, 0];
}

function glideCamera(): CameraKey[] {
  const steps = Math.ceil(DURATION / CAMERA_STEP);
  return Array.from({ length: steps + 1 }, (_, index) => {
    const time = Math.min(DURATION, index * CAMERA_STEP);
    return [time, viewAt(time), LINEAR];
  });
}

const camera = glideCamera();

const DETAIL_SPAN_MAX = 0.55;
const DETAIL_SPAN_MIN = 0.42;

function detailAlpha(f: Frame): number {
  const span = f.size.width / ((WORLD_SIZE / 360) * f.camera.zoom);
  return Math.max(0, Math.min(1, (DETAIL_SPAN_MAX - span) / (DETAIL_SPAN_MAX - DETAIL_SPAN_MIN)));
}

function drawWorld(f: Frame): void {
  f.clear(f.theme.water);
  f.grid({ step: 1, alpha: 0.45, labels: true });
  f.geo(world.countries, { fill: f.theme.land });
  f.geo(world.borders, { stroke: f.theme.border, width: 1.3, alpha: 0.85 });
}

function basemapStyles(layers: readonly OsmLayer[]): Partial<Record<OsmLayer, ShapeStyle>> {
  const style = { alpha: 1 };
  return Object.fromEntries(layers.map((layer) => [layer, style])) as Partial<
    Record<OsmLayer, ShapeStyle>
  >;
}

const DETAIL_STYLES = basemapStyles(DETAIL_LAYERS);
const REGION_STYLES = basemapStyles(REGION_LAYERS);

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
  const pastDaejeon = progressAt(f.time) > ktxStops.daejeon.fraction;
  const region = pastDaejeon ? busanRegion : seoulRegion;
  const regionBbox = pastDaejeon ? BUSAN_REGION_BBOX : SEOUL_REGION_BBOX;
  const basemap = pastDaejeon ? busanBasemap : seoulBasemap;
  f.withAlpha(alpha, () => {
    drawRegionLand(f, regionBbox);
    f.osm(region, { variant: 'light', styles: REGION_STYLES });
    f.osm(basemap, { variant: 'light', styles: DETAIL_STYLES });
  });
}

const STOP_LABEL_OFFSET: Vec2 = [0, -92];

function drawMidStation(f: Frame, stop: KtxStop, offset: Vec2): void {
  const pass = passTime(stop.fraction);
  const alpha = f.fade(pass - 0.45, pass + 0.9, 0.4);
  if (alpha <= 0.02) {
    return;
  }
  const arrived = f.time >= pass;
  const anchor = f.station(stop.location, undefined, {
    ...stationStyle,
    alpha,
    pulse: arrived ? f.pulse(1.8) : undefined,
  });
  f.placeLabel(anchor, { primary: stop.korean, secondary: stop.latin }, { offset, alpha });
}

function drawJourney(f: Frame): void {
  f.journey(
    {
      mode: 'rail',
      points: ktxPath,
      start: 'departSeoul',
      duration: travel,
      ease: easeInOutQuad,
      path: routeStyle,
      marker: { kind: 'train', train: { color: walkAmber, length: 74, width: 24, cars: 4 } },
      stop: {
        station: stationStyle,
        label: { primary: ktxStops.busan.korean, secondary: ktxStops.busan.latin },
      },
    },
    {
      origin: {
        symbol: 'station',
        pulse: false,
        station: stationStyle,
        label: { primary: ktxStops.seoul.korean, secondary: ktxStops.seoul.latin },
      },
    },
  );
  drawMidStation(f, ktxStops.daejeon, STOP_LABEL_OFFSET);
  drawMidStation(f, ktxStops.dongdaegu, STOP_LABEL_OFFSET);
}

export default video({
  name: 'south-korea-ktx',
  duration: DURATION,
  markers: cues,
  theme,
  attribution: [world, ktxRoute, seoulRegion, busanRegion, seoulBasemap, busanBasemap],
  camera,
  render: [drawWorld, drawCityBasemaps, drawJourney],
});
