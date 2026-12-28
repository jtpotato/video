/** @layout One-scene train arrival at ByeollaeByeolgaram station on a local OSM map */

import { type Frame, loadImage, type Vec2, video } from '@video/renderer';

import timeline from '../timeline.json';
import basemap from './data/basemap.json';
import { line4Full } from './data/line4-full.ts';
import { buramsanStation, line4 } from './data/line4.ts';

const avatar = await loadImage(new URL('../assets/joels-notes.jpg', import.meta.url)).catch(
  (error: unknown) => {
    console.warn(
      `Avatar image not loaded, falling back to the plain pin: ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  },
);

const koreanLabel = '별내별가람';
const latinLabel = 'ByeollaeByeolgaram';

function drawArrivalLabel(f: Frame, at: Vec2, alpha: number): void {
  const korean = {
    fontSize: 46,
    weight: 800,
    fontFamily: '"Noto Sans KR", sans-serif',
    color: f.theme.foreground,
    alpha,
  };
  const latin = {
    fontSize: 24,
    weight: 500,
    fontFamily: f.theme.fontSans,
    color: f.theme.muted,
    letterSpacing: 2.6,
    alpha,
  };
  const padX = 28;
  const padY = 18;
  const gap = 8;
  const width =
    Math.max(f.measureText(koreanLabel, korean), f.measureText(latinLabel, latin)) + padX * 2;
  const height = korean.fontSize + gap + latin.fontSize + padY * 2;
  const cx = at[0];
  const cy = at[1] - 178;
  f.plate([cx - width / 2, cy - height / 2, width, height], { radius: 16, alpha }, () => {
    f.text(koreanLabel, cx, cy - (latin.fontSize + gap) / 2, korean);
    f.text(latinLabel, cx, cy + (korean.fontSize + gap) / 2, latin);
  });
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
      f.osm(basemap);
    },
    (f) => {
      f.station(buramsanStation, 'Buramsan', {
        code: '409',
        radius: 10,
        alpha: 0.8,
        labelOffset: [0, 42],
        labelStyle: { fontSize: 22, color: f.theme.muted },
      });
      f.track(line4Full, { color: '#00A4E3', width: 14 });
      const at = f.arrival(line4, {
        start: 'trainApproach',
        duration: timeline.trainArrives - timeline.trainApproach,
        from: 0.58,
        code: '408',
        track: false,
        pin: { metres: 160, color: '#ffd166', image: avatar },
        station: { radius: 16 },
      });
      drawArrivalLabel(f, at, f.fade('trainArrives', undefined, 0.6));
    },
  ],
});
