/** @layout Shared light print theme, palette, and station styling for the singapore scenes */

import { lightPrintPalette, printMapKit } from '@video/renderer';

export const nslRed = '#dc241f';
export const ewlGreen = '#009530';
export const telBrown = '#734538';
export const busAmber = lightPrintPalette.amber;
export const paper = lightPrintPalette.paper;

export const { theme, stationStyle, basemapOptions } = printMapKit();
