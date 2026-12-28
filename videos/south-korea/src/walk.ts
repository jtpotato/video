/** @layout Aegibong walk scene: solved footpath from ByeollaeByeolgaram station to the peak */

import { type Frame, type LonLat, pointAlongRoute, video, walkPath } from '@video/renderer';

import timeline from '../walk-timeline.json';
import { basemap } from './data/basemap.ts';
import { byeollaeByeolgaram } from './data/line4.ts';
import { drawAttributions, drawBasemap, drawLine4 } from './map.ts';
import { pinStyle, stationStyle, theme, walkAmber } from './theme.ts';

const aegibongPeak: LonLat = [127.100058, 37.661156];
const walk = walkPath(basemap, byeollaeByeolgaram, aegibongPeak, {
  layers: ['road_path', 'road_minor'],
});

if (!walk.connected) {
  throw new Error(
    `No walking route from ByeollaeByeolgaram to Aegibong (${walk.reason ?? 'unknown'})`,
  );
}

function walkProgress(f: Frame): number {
  return f.tween('walkStart', timeline.walkArrives - timeline.walkStart);
}

function drawWalkPath(f: Frame): void {
  const progress = walkProgress(f);
  if (progress > 0) {
    f.track(walk.points, {
      color: walkAmber,
      width: 7,
      casing: { color: '#ffffff', width: 13 },
      progress,
    });
  }
}

function drawWalkScene(f: Frame): void {
  drawWalkPath(f);
  const progress = walkProgress(f);
  f.pin(pointAlongRoute(walk.points, progress), undefined, pinStyle);
  const stationAt = f.station(byeollaeByeolgaram, undefined, { ...stationStyle, code: '408' });
  const peakAt = f.screen(aegibongPeak);
  f.peakMarker(peakAt);
  f.placeLabel(
    stationAt,
    { primary: '별내별가람', secondary: 'ByeollaeByeolgaram' },
    { offset: [0, -178] },
  );
  f.placeLabel(
    peakAt,
    { primary: '애기봉', secondary: 'Aegibong · 204 m' },
    {
      offset: [0, -178],
      alpha: f.fade(timeline.walkArrives - 0.35, undefined, 0.6),
    },
  );
}

export default video({
  name: 'south-korea-walk',
  duration: 9,
  markers: timeline,
  theme,
  camera: [
    [0, [127.098, 37.663, 127.124, 37.675, 0.1]],
    [timeline.walkStart - 0.4, [127.098, 37.663, 127.124, 37.675, 0.1]],
    [timeline.walkStart + 1.4, [127.095, 37.655, 127.122, 37.674, 0.1]],
  ],
  render: [drawBasemap, drawLine4, drawWalkScene, drawAttributions],
});
