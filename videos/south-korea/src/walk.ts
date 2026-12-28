/** @layout Aegibong walk scene: solved footpath from ByeollaeByeolgaram station to the peak */

import { type Frame, type LonLat, video, walkPath } from '@video/renderer';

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

function drawWalkScene(f: Frame): void {
  f.journey(
    [
      {
        mode: 'walk',
        points: walk.points,
        start: 'walkStart',
        duration: timeline.walkArrives - timeline.walkStart,
        path: { color: walkAmber, width: 7, casing: { color: '#ffffff', width: 13 } },
        marker: { pin: pinStyle },
        stop: {
          symbol: 'peak',
          label: { primary: '애기봉', secondary: 'Aegibong · 204 m' },
          labelOffset: [0, -178],
        },
      },
    ],
    {
      origin: {
        symbol: 'station',
        pulse: false,
        station: { ...stationStyle, code: '408' },
        label: { primary: '별내별가람', secondary: 'ByeollaeByeolgaram' },
        labelOffset: [0, -178],
      },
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
