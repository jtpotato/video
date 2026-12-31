/** @layout Shared light print theme, palette, film stock, lens, and station styling */

import { filmLook, lightPrintPalette, printMapKit } from '@video/renderer';

export const nslRed = '#dc241f';
export const ewlGreen = '#009530';
export const telBrown = '#734538';
export const busAmber = lightPrintPalette.amber;
export const paper = lightPrintPalette.paper;
export const softInk = '#525a66';

export const lens = { focal: 90, sensorHeight: 24, stop: 4 } as const;

export const look = filmLook({
  bloomThreshold: 1.15,
  bloomIntensity: 0.022,
  halationThreshold: 1.05,
  halationIntensity: 0.034,
  halationSpread: 0.28,
  diffusion: 0.045,
  vignette: 0.13,
  grain: 0.02,
  printWarmth: 0.11,
  logContrast: 1.07,
  shutterAngle: 180,
  lens,
});

export const attribution = {
  position: 'bottom-right',
  fontSize: 24,
  color: '#3a424e',
  alpha: 0.9,
} as const;

export const { theme, stationStyle, basemapOptions } = printMapKit();

export const codeStyle = { ...stationStyle.codeStyle, fontSize: 24 };
