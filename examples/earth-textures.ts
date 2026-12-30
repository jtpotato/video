/** @layout Example: textured Earth shading from day and night equirectangular rasters */

import {
  earth,
  type Frame,
  projectEarth,
  type RasterPixels,
  resolveEarthView,
  timeline,
  video,
} from '@video/renderer';

export const title = 'Textured Earth from rasters';
export const summary =
  'Perspective globe shaded from synthetic day and night equirectangular rasters on the real solar terminator, with an atmosphere limb and a projected label.';

const TEX_W = 512;
const TEX_H = 256;

function shadeDay(lon: number, lat: number): [number, number, number] {
  const wave = Math.sin(lon * 0.045) * Math.cos(lat * 0.06) + Math.cos(lon * 0.021 + lat * 0.05);
  if (wave > 0.35) {
    const dry = Math.max(0, Math.cos(lat * 0.05));
    return [120 + dry * 70, 104 + dry * 48, 66 + dry * 30];
  }
  return [10, 38, 86 + (wave + 1) * 12];
}

function shadeNight(lon: number, lat: number): [number, number, number] {
  let glow = 0;
  const random = Math.sin(lon * 12.9898 + lat * 78.233) * 43758.5453;
  const spark = random - Math.floor(random);
  if (spark > 0.985 && Math.abs(lat) < 62) {
    glow = 0.6 + (spark - 0.985) * 26;
  }
  return [Math.min(255, 8 + glow * 255), Math.min(255, 10 + glow * 190), 34];
}

function makeRaster(shade: (lon: number, lat: number) => [number, number, number]): RasterPixels {
  const data = new Uint8ClampedArray(TEX_W * TEX_H * 4);
  for (let y = 0; y < TEX_H; y++) {
    for (let x = 0; x < TEX_W; x++) {
      const lon = (x / TEX_W) * 360 - 180;
      const lat = 90 - (y / TEX_H) * 180;
      const [r, g, b] = shade(lon, lat);
      const offset = (y * TEX_W + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = 255;
    }
  }
  return { width: TEX_W, height: TEX_H, data };
}

const DAY = makeRaster(shadeDay);
const NIGHT = makeRaster(shadeNight);

const VIEW = { center: [20, 16] as [number, number], radius: 214, distance: 4.2, x: 480, y: 270 };

const cues = timeline({ intro: 0, spin: 0.2, label: 0.8, outro: 4.2 });

const spin = (f: Frame): number => f.tween('spin', 3.2) * 24;

export default video({
  name: 'earth-textures',
  width: 960,
  height: 540,
  markers: cues,
  duration: cues.end(0.6),
  render: [
    (f) => f.clear('#020308'),
    earth({
      day: DAY,
      night: NIGHT,
      ...VIEW,
      tilt: 14,
      rotation: spin,
      sun: { at: '2026-06-21T05:40:00Z', speed: -600 },
      nightGain: 1.1,
      bloom: 0.35,
    }),
    (f) => {
      const alpha = f.tween('label', 0.6);
      if (alpha <= 0) {
        return;
      }
      const view = resolveEarthView(f, { ...VIEW, tilt: 14, rotation: spin(f) });
      const point = projectEarth([18.5, 22], view);
      if (!point.visible) {
        return;
      }
      f.circle([point.x, point.y], 5, { fill: '#ffb703', alpha });
      f.text('Synthetic city', point.x + 16, point.y, {
        size: 28,
        color: '#f5f0e6',
        align: 'left',
        baseline: 'middle',
        alpha,
      });
    },
  ],
});
