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
  timeline,
  type Vec2,
  video,
  WORLD_SIZE,
  worldToLonLat,
} from '@video/renderer';

import { dataCache } from './data/cache.ts';
import { ktxPath, ktxRoute, type KtxStop, ktxStops } from './data/ktx.ts';
import { simplifyBasemap } from './data/simplify.ts';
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

const DURATION = 11.55;

export const world = await loadWorldMap({ resolution: '50m' });
export const seoulBasemap = simplifyBasemap(
  await loadOsmBasemap([126.93, 37.52, 127.02, 37.58], {
    ...dataCache('ktx-seoul-basemap.json'),
    layers: DETAIL_LAYERS,
  }),
);
export const busanBasemap = simplifyBasemap(
  await loadOsmBasemap([129.0, 35.08, 129.1, 35.15], {
    ...dataCache('ktx-busan-basemap.json'),
    layers: DETAIL_LAYERS,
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

const DETAIL_SPAN_MAX = 1.2;
const DETAIL_SPAN_MIN = 0.42;

function detailAlpha(f: Frame): number {
  const span = f.size.width / ((WORLD_SIZE / 360) * f.camera.zoom);
  return Math.max(0, Math.min(1, (DETAIL_SPAN_MAX - span) / (DETAIL_SPAN_MAX - DETAIL_SPAN_MIN)));
}

function drawWorld(f: Frame): void {
  f.clear(f.theme.water);
  const alpha = 1 - detailAlpha(f);
  if (alpha <= 0) {
    return;
  }
  f.grid({ step: 1, alpha: 0.45 * alpha, labels: alpha > 0.5 });
  f.withAlpha(alpha, () => {
    f.geo(world.countries, { fill: f.theme.land });
    f.geo(world.borders, { stroke: f.theme.border, width: 1.3, alpha: 0.85 });
  });
}

function basemapStyles(): Partial<Record<OsmLayer, ShapeStyle>> {
  const style = { alpha: 1 };
  return Object.fromEntries(DETAIL_LAYERS.map((layer) => [layer, style])) as Partial<
    Record<OsmLayer, ShapeStyle>
  >;
}

const DETAIL_STYLES = basemapStyles();

function drawCityBasemaps(f: Frame): void {
  const alpha = detailAlpha(f);
  if (alpha <= 0) {
    return;
  }
  const basemap = f.time < cues.arriveBusan / 2 ? seoulBasemap : busanBasemap;
  f.withAlpha(alpha, () => {
    f.rect([0, 0, f.size.width, f.size.height], f.theme.background);
    f.osm(basemap, { variant: 'light', styles: DETAIL_STYLES });
  });
}

function drawMidStation(f: Frame, stop: KtxStop, offset: Vec2): void {
  const pass = passTime(stop.fraction);
  const alpha = f.fade(pass - 0.8, undefined, 0.6);
  if (alpha <= 0) {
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

function drawRouteCallout(f: Frame): void {
  const at = f.screen(pointAlongRoute(ktxPath, 0.52));
  f.callout(at, 'KTX 경부선 · 서울 → 부산', {
    offset: [190, -110],
    color: walkAmber,
    size: 22,
    alpha: f.fade(cues.departSeoul + 3.6, cues.arriveBusan - 2.6, 0.5),
  });
}

function drawJourney(f: Frame): void {
  f.journey(
    [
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
          labelOffset: [0, -150],
        },
      },
    ],
    {
      origin: {
        symbol: 'station',
        pulse: false,
        station: stationStyle,
        label: { primary: ktxStops.seoul.korean, secondary: ktxStops.seoul.latin },
        labelOffset: [0, -150],
      },
    },
  );
  drawMidStation(f, ktxStops.daejeon, [182, 24]);
  drawMidStation(f, ktxStops.dongdaegu, [0, -124]);
  drawRouteCallout(f);
}

function drawAttributions(f: Frame): void {
  f.attribution(
    ...world.attribution,
    ...ktxRoute.attribution,
    ...seoulBasemap.attribution,
    ...busanBasemap.attribution,
  );
}

export default video({
  name: 'south-korea-ktx',
  duration: DURATION,
  markers: cues,
  theme,
  camera,
  render: [drawWorld, drawCityBasemaps, drawJourney, drawAttributions],
});
