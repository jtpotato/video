/** @layout Shared light print theme, palette, and pin styling for the south-korea scenes */

import { lightPrintPalette, printMapKit } from '@video/renderer';

import { avatar } from './avatar.ts';

export const line4Blue = lightPrintPalette.accent;
export const walkAmber = lightPrintPalette.amber;

export const { theme, stationStyle, pinStyle, flightPinStyle } = printMapKit({ avatar });
