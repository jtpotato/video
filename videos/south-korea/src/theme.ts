/** @layout Shared light print theme, palette, film stock, lens, and station styling */

import { lightPrintPalette, printMapKit } from '@video/renderer';

export const paper = '#e6e1d4';
export const line4Blue = lightPrintPalette.accent;
export const walkAmber = lightPrintPalette.amber;

export const { theme, stationStyle, basemapOptions } = printMapKit({
  theme: {
    background: paper,
    foreground: '#05070a',
    land: paper,
    grid: '#d7d2c5',
    border: '#bcb6a8',
    water: '#cfdde8',
    plate: '#eeeae1',
    muted: '#47505c',
  },
  basemap: {
    building: { fill: '#dcd6c8' },
    road_path: { stroke: '#c4beb0' },
    road_major: { stroke: '#eeeade', lineWidth: 5, alpha: 1 },
    road_minor: { stroke: '#e4dfd2', lineWidth: 2.2, alpha: 0.9 },
  },
});

export const creditOptions = {
  position: 'bottom-right',
  fontSize: 24,
  color: '#1c2430',
  alpha: 1,
} as const;

export const codeStyle = { ...stationStyle.codeStyle, fontSize: 24 };

export const stopLabelOptions = {
  secondaryStyle: { fontSize: 40, color: theme.foreground },
} as const;
