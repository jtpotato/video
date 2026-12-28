/** @layout Shared light print theme, palette, and pin styling for the buramsan scenes */

import type { PinOptions, StationOptions, ThemeOverrides } from '@video/renderer';

import { avatar } from './avatar.ts';

export const line4Blue = '#00A4E3';
export const walkAmber = '#d98a2b';
export const ink = '#1c2430';
export const paper = '#f4f2ec';

export const codeStyle = {
  fill: '#ffffff',
  stroke: '#c9c4b8',
  lineWidth: 1.5,
  color: ink,
  fontWeight: 600,
};

export const theme: ThemeOverrides = {
  background: paper,
  water: '#d8e4ec',
  land: paper,
  border: '#c9c4b8',
  foreground: ink,
  muted: '#6f7680',
  accent: line4Blue,
  grid: '#e2ded4',
  plate: '#ffffff',
  plateBorder: 'rgba(28, 36, 48, 0.14)',
};

export const stationStyle: Omit<
  StationOptions,
  'location' | 'camera' | 'label' | 'code' | 'pulse'
> = {
  radius: 14,
  color: line4Blue,
  fill: '#ffffff',
  dotColor: ink,
  ringWidth: 4,
  codeStyle,
};

export const pinStyle: Omit<PinOptions, 'location' | 'label' | 'camera' | 'pulse'> = {
  metres: 160,
  color: walkAmber,
  ring: '#ffffff',
  ringWidth: 5,
  glow: false,
  shadow: { color: 'rgba(28, 36, 48, 0.22)', blur: 16, offsetY: 5 },
  image: avatar,
};
