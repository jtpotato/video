/** @layout KTX scene: Seoul → Busan on the real Gyeongbu high-speed railway alignment */

import { loadOsmBasemap, loadWorldMap, type OsmLayer } from '@video/data';
import {
  type CameraKey,
  easeInOutQuad,
  type Frame,
  pointAlongRoute,
  type ShapeStyle,
  type Vec2,
  video,
  WORLD_SIZE,
} from '@video/renderer';

import timeline from '../ktx-timeline.json';
import { dataCache } from './data/cache.ts';
import { ktxPath, ktxRoute, type KtxStop, ktxStops } from './data/ktx.ts';
import { stationStyle, theme, walkAmber } from './theme.ts';

const DETAIL_LAYERS: readonly OsmLayer[] = [
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
];

const DURATION = 15.2;

export const world = await loadWorldMap({ resolution: '50m' });
export const seoulBasemap = await loadOsmBasemap([126.93, 37.52, 127.02, 37.58], {
  ...dataCache('ktx-seoul-basemap.json'),
  layers: DETAIL_LAYERS,
});
export const busanBasemap = await loadOsmBasemap([129.0, 35.08, 129.1, 35.15], {
  ...dataCache('ktx-busan-basemap.json'),
  layers: DETAIL_LAYERS,
});

const travel = timeline.arriveBusan - timeline.departSeoul;

const routeStyle = {
  color: walkAmber,
  width: 8,
  casing: { color: '#ffffff', width: 14 },
  glow: false,
};

type View = [number, number, number, number, number];

const SEOUL_VIEW: View = [126.88, 37.5, 127.06, 37.61, 0.12];
const BUSAN_VIEW: View = [128.98, 35.06, 129.11, 35.17, 0.12];
const PENINSULA_VIEW: View = [125.6, 34.2, 130.0, 39.2, 0.08];
const TRACK_TIMES = [3.8, 4.9, 6.0, 7.1, 8.2, 9.3, 10.4, 11.4];

function progressAt(time: number): number {
  const raw = Math.max(0, Math.min(1, (time - timeline.departSeoul) / travel));
  return easeInOutQuad(raw);
}

function passTime(fraction: number): number {
  const raw = fraction < 0.5 ? Math.sqrt(fraction / 2) : 1 - Math.sqrt((1 - fraction) / 2);
  return timeline.departSeoul + raw * travel;
}

function followView(time: number): View {
  const [lon, lat] = pointAlongRoute(ktxPath, progressAt(time));
  return [lon - 1.5, lat - 0.8, lon + 1.5, lat + 0.8, 0.1];
}

const camera: CameraKey[] = [
  [0, SEOUL_VIEW],
  [1.5, SEOUL_VIEW],
  [2.9, PENINSULA_VIEW],
  ...TRACK_TIMES.map((time): CameraKey => [time, followView(time)]),
  [timeline.arriveBusan - 0.1, BUSAN_VIEW],
  [DURATION, BUSAN_VIEW],
];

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
  f.withAlpha(alpha, () => {
    f.grid({ step: 1, alpha: 0.45, labels: true });
    f.geo(world.countries, { fill: f.theme.land });
    f.geo(world.borders, { stroke: f.theme.border, width: 1.3, alpha: 0.85 });
  });
}

function basemapStyles(alpha: number): Partial<Record<OsmLayer, ShapeStyle>> {
  const style = { alpha };
  return Object.fromEntries(DETAIL_LAYERS.map((layer) => [layer, style])) as Partial<
    Record<OsmLayer, ShapeStyle>
  >;
}

function drawCityBasemaps(f: Frame): void {
  const alpha = detailAlpha(f);
  if (alpha <= 0) {
    return;
  }
  f.withAlpha(alpha, () => {
    f.rect([0, 0, f.size.width, f.size.height], f.theme.background);
  });
  const basemap = f.time < timeline.arriveBusan / 2 ? seoulBasemap : busanBasemap;
  f.osm(basemap, { variant: 'light', styles: basemapStyles(alpha) });
}

function drawMidStation(f: Frame, stop: KtxStop, offset: Vec2): void {
  const pass = passTime(stop.fraction);
  const alpha = f.fade(pass - 0.8, undefined, 0.6);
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
    alpha: f.fade(timeline.departSeoul + 3.6, timeline.arriveBusan - 2.6, 0.5),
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
  markers: timeline,
  theme,
  camera,
  render: [drawWorld, drawCityBasemaps, drawJourney, drawAttributions],
});
