/** @layout Shared light print theme, palette, and pin styling for the south-korea scenes */

import type { PinOptions, StationOptions, ThemeOverrides } from '@video/renderer';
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

export const stationStyle: Omit<
  StationOptions,
  'location' | 'camera' | 'label' | 'code' | 'pulse'
> = printStationStyle;

export const pinStyle: Omit<PinOptions, 'location' | 'label' | 'camera' | 'pulse'> = {
  ...printPinStyle,
  metres: 160,
  image: avatar,
};

export const flightPinStyle: Omit<PinOptions, 'location' | 'label' | 'camera' | 'pulse'> = {
  ...pinStyle,
  metres: undefined,
  size: 76,
};
