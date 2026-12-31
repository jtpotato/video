/** @layout Shared light print theme, palette, film stock, lens, and station styling */

import { filmLook, lightPrintPalette, printMapKit } from '@video/renderer';

export const nslRed = '#dc241f';
export const ewlGreen = '#009530';
export const telBrown = '#734538';
export const busAmber = lightPrintPalette.amber;
export const paper = '#e6e1d4';

export const lens = { focal: 90, sensorHeight: 24, stop: 4 } as const;

export const look = filmLook({
  bloomThreshold: 1.15,
  bloomIntensity: 0.016,
  halationThreshold: 1.05,
  halationIntensity: 0.024,
  halationSpread: 0.28,
  diffusion: 0.02,
  vignette: 0.13,
  grain: 0.02,
  toeLift: 0.012,
  printWarmth: 0.09,
  toeWarmth: 0.14,
  logContrast: 1.04,
  shutterAngle: 180,
  lens,
});

export const attribution = {
  position: 'bottom-right',
  fontSize: 24,
  color: '#3a424e',
  alpha: 0.9,
} as const;

export const { theme, stationStyle, basemapOptions } = printMapKit({
  theme: {
    background: paper,
    land: paper,
    grid: '#d7d2c5',
    border: '#bcb6a8',
    water: '#cfdde8',
    plate: '#eeeae1',
    muted: '#5a626d',
  },
  basemap: {
    building: { fill: '#dcd6c8' },
    road_path: { stroke: '#c4beb0' },
    road_major: { stroke: '#eeeade', lineWidth: 5, alpha: 1 },
    road_minor: { stroke: '#e4dfd2', lineWidth: 2.2, alpha: 0.9 },
  },
});

export const codeStyle = { ...stationStyle.codeStyle, fontSize: 24 };
