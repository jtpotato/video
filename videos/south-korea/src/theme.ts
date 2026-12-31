/** @layout Shared light print theme, palette, and station styling for the south-korea scenes */

import { lightPrintPalette, printMapKit } from '@video/renderer';

export const line4Blue = lightPrintPalette.accent;
export const walkAmber = lightPrintPalette.amber;

export const { stationStyle, basemapOptions } = printMapKit();

export const theme = { ...printMapKit().theme, muted: '#59606b' };

export const creditOptions = { fontSize: 26 } as const;

export const stopLabelOptions = { secondaryStyle: { fontSize: 40 } } as const;
