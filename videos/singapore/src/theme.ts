/** @layout Shared light print theme, palette, and pin styling for the singapore scenes */

import type { PinOptions, StationOptions, ThemeOverrides } from '@video/renderer';
import {
  lightPrintPalette,
  lightPrintTheme,
  printPinStyle,
  printStationStyle,
} from '@video/renderer';

import { avatar } from './avatar.ts';

export const nslRed = '#dc241f';
export const ewlGreen = '#009530';
export const telBrown = '#734538';
export const busAmber = lightPrintPalette.amber;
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
