/** @layout One-scene train arrival at ByeollaeByeolgaram station on a local OSM map */

import { type GeoJSON, type GeoJSONFeature, type ShapeStyle, video } from '@video/renderer';

import timeline from '../timeline.json';
import basemap from './data/basemap.json';
import { buramsanStation, line4, mtBuramsan } from './data/line4.ts';

function basemapStyle(feature: GeoJSONFeature): ShapeStyle | undefined {
  switch (feature.properties?.layer) {
    case 'green':
      return { fill: '#13352d' };
    case 'water':
      return { stroke: '#2276a6', lineWidth: 2.5, alpha: 0.9 };
    case 'building':
      return { fill: '#1a3048', alpha: 0.8 };
    case 'road_major':
      return { stroke: '#5c7ea3', lineWidth: 4.5, alpha: 0.9 };
    case 'road_minor':
      return { stroke: '#355170', lineWidth: 2.2, alpha: 0.8 };
    case 'road_path':
      return { stroke: '#2a425c', lineWidth: 1.2, alpha: 0.6 };
    default:
      return undefined;
  }
}

export default video({
  name: 'buramsan',
  duration: 9.5,
  markers: timeline,
  theme: {
    background: '#071324',
    water: '#071324',
    land: '#102238',
    border: '#2b5278',
    foreground: '#eaf4ff',
    muted: '#8aa8c6',
    accent: '#00b4e6',
    grid: '#1b3a58',
  },
  camera: [
    [0, [127.072, 37.662, 127.125, 37.683, 0.05]],
    [timeline.trainArrives, [127.098, 37.663, 127.124, 37.675, 0.1]],
  ],
  render: [
    (f) => {
      f.clear(f.theme.water);
      f.geo(basemap as unknown as GeoJSON, { featureStyle: basemapStyle });
    },
    (f) => {
      f.marker(mtBuramsan, 'Mt. Buramsan · 508 m', {
        radius: 5,
        color: '#6ee7a8',
        alpha: 1 - f.tween(1.8, 1.2),
        glow: false,
        labelOffset: [0, -32],
        labelStyle: { fontSize: 22, color: '#a7dec4' },
      });
      f.station(buramsanStation, 'Buramsan', {
        code: '409',
        radius: 10,
        alpha: 0.8,
        labelOffset: [0, 42],
        labelStyle: { fontSize: 22, color: f.theme.muted },
      });
      f.arrival(line4, {
        start: 'trainApproach',
        duration: timeline.trainArrives - timeline.trainApproach,
        from: 0.58,
        stopBefore: 105,
        label: 'ByeollaeByeolgaram',
        code: '408',
        track: { width: 14, color: '#00A4E3' },
        train: { length: 180, width: 52, cars: 3 },
        station: {
          radius: 16,
          labelOffset: [0, -78],
          labelStyle: { fontSize: 34, weight: 700 },
        },
      });
    },
  ],
});
