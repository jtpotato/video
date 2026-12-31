/** @layout Seoul–Busan demo palette, type stack, and editorial theme */

import type { ThemeOverrides } from '@video/renderer';

export const palette = {
  ink: '#0a0a0c',
  paper: '#f3eee4',
  muted: '#99978e',
  accent: '#ffb703',
  glow: '#ffd27a',
  land: '#1e232e',
  line: '#3b4759',
  grid: '#1a1c22',
} as const;

export const fonts = {
  display: '"Instrument Serif", "Noto Sans KR", serif',
  korean: '"Noto Sans KR", "Noto Sans", sans-serif',
  mono: '"Noto Sans Mono", "Noto Sans KR", monospace',
} as const;

export const theme: ThemeOverrides = {
  background: palette.ink,
  foreground: palette.paper,
  muted: palette.muted,
  accent: palette.accent,
  water: palette.ink,
  land: palette.land,
  border: palette.line,
  grid: palette.grid,
  plate: '#101114',
  plateBorder: 'rgba(243, 238, 228, 0.16)',
  fontSans: fonts.display,
  fontMono: fonts.mono,
  mapVariant: 'dark',
};
