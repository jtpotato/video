/** @layout Aegibong walk scene: solved footpath from ByeollaeByeolgaram station to the peak */

import {
  journeyLayer,
  type LonLat,
  lonLatBounds,
  timeline,
  video,
  walkPath,
} from '@video/renderer';

import { basemap } from './data/basemap.ts';
import { byeollaeByeolgaram } from './data/line4.ts';
import { attributions, drawBasemap, drawLine4 } from './map.ts';
import { pinStyle, stationStyle, theme, walkAmber } from './theme.ts';

const cues = timeline({ walkStart: 0.15, walkArrives: 6.15 });

const aegibongPeak: LonLat = [127.100058, 37.661156];
const walk = walkPath(basemap, byeollaeByeolgaram, aegibongPeak, {
  layers: ['road_path', 'road_minor'],
  require: true,
});
const arrivalView: [number, number, number, number, number] = [
  127.098, 37.663, 127.124, 37.675, 0.1,
];

export default video({
  name: 'south-korea-walk',
  duration: 6.95,
  markers: cues,
  theme,
  attribution: attributions,
  camera: [
    [0, arrivalView],
    [cues.walkStart, arrivalView],
    [cues.walkArrives, lonLatBounds(walk.points, 0.27)],
  ],
  render: [
    drawBasemap,
    drawLine4,
    journeyLayer(
      {
        mode: 'walk',
        points: walk.points,
        start: 'walkStart',
        end: 'walkArrives',
        path: {
          color: walkAmber,
          width: 7,
          casing: { color: '#ffffff', width: 13 },
          underlay: 0.2,
        },
        marker: { pin: pinStyle },
        stop: { symbol: 'peak', label: { primary: '애기봉', secondary: 'Aegibong · 204 m' } },
      },
      {
        origin: {
          symbol: 'station',
          pulse: false,
          station: { ...stationStyle, code: '408' },
          label: { primary: '별내별가람', secondary: 'Byeollae Byeolgaram' },
        },
      },
    ),
  ],
});
