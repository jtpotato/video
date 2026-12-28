/** @layout Shared light print theme, palette, and pin styling for the south-korea scenes */

import type { PinStyle, StationStyle, ThemeOverrides } from '@video/renderer';
import {
  lightPrintPalette,
  lightPrintTheme,
  printPinStyle,
  printStationStyle,
} from '@video/renderer';

import { avatar } from './avatar.ts';

export const line4Blue = lightPrintPalette.accent;
export const walkAmber = lightPrintPalette.amber;
export const paper = lightPrintPalette.paper;

export const theme: ThemeOverrides = lightPrintTheme;

export const stationStyle: StationStyle = printStationStyle;

export const pinStyle: PinStyle = {
  ...printPinStyle,
  metres: 160,
  image: avatar,
};

export const flightPinStyle: PinStyle = {
  ...pinStyle,
  metres: undefined,
  size: 76,
};
