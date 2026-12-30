/** @layout Shared light print theme, palette, and station styling for the south-korea scenes */

import { lightPrintPalette, printMapKit } from '@video/renderer';

export const line4Blue = lightPrintPalette.accent;
export const walkAmber = lightPrintPalette.amber;

export const { theme, stationStyle, basemapOptions } = printMapKit();
