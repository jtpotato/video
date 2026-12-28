/** @layout Shared light print theme, palette, and pin styling for the singapore scenes */

import { lightPrintPalette, printMapKit } from '@video/renderer';

import { avatar } from './avatar.ts';

export const nslRed = '#dc241f';
export const ewlGreen = '#009530';
export const telBrown = '#734538';
export const busAmber = lightPrintPalette.amber;
export const paper = lightPrintPalette.paper;

export const { theme, stationStyle, pinStyle } = printMapKit({ avatar });
