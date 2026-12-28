/** @layout Shared palette and pixel-distance helper for the genshin-visions port */

import type { Vec2 } from '@video/renderer';

export const THEME = { background: '#000000', foreground: '#ffffff' } as const;

export const genshinColors = {
  pyro: '#ff0000',
  hydro: '#0000ff',
  anemo: '#00ddaa',
  electro: '#aa00ff',
  dendro: '#00aa00',
  cryo: '#00aaff',
  geo: '#ffaa00',
} as const;

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}
