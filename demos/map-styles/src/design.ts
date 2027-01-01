/** @layout Map styles design system: dark HUD plates, mono labels, serif display, amber accent */

import { defineDesignSystem, printDesign } from '@video/renderer';

const INK = '#0b0b0e';
const PAPER = '#f5f0e6';
const MUTED = '#b9b3a6';
const ACCENT = '#ffb703';
const DISPLAY = '"Instrument Serif", "Noto Sans", serif';
const MONO = '"Noto Sans Mono", monospace';
const SANS = '"Noto Sans", "Noto Sans KR", sans-serif';

const hudPlate = {
  ...printDesign.components.plate,
  radius: 22,
  blur: 16,
  tint: INK,
  tintAlpha: 0.92,
  border: 'rgba(245, 240, 230, 0.22)',
  borderWidth: 1.5,
  shadowColor: 'rgba(0, 0, 0, 0.35)',
  shadowBlur: 18,
  shadowOffsetY: 6,
};

export const design = defineDesignSystem({
  ...printDesign,
  name: 'map-styles',
  colour: {
    primitive: {
      ...printDesign.colour.primitive,
      ink: INK,
      paper: PAPER,
      muted: MUTED,
      accent: ACCENT,
    },
    role: {
      ...printDesign.colour.role,
      canvas: INK,
      ink: PAPER,
      muted: MUTED,
      accent: ACCENT,
      emphasis: ACCENT,
      route: ACCENT,
      highlight: ACCENT,
      line: { accent: ACCENT, route: ACCENT },
      land: PAPER,
      water: '#d8e4ec',
      border: '#c9c4b8',
      grid: '#e2ded4',
      plate: INK,
      plateBorder: 'rgba(245, 240, 230, 0.22)',
      plateTint: INK,
      plateEdge: 'rgba(245, 240, 230, 0.22)',
      plateShadow: 'rgba(0, 0, 0, 0.35)',
      onLine: PAPER,
      credit: PAPER,
    },
  },
  type: {
    family: { display: DISPLAY, text: SANS, korean: '"Noto Sans KR", sans-serif', mono: MONO },
    role: {
      ...printDesign.type.role,
      display: { fontSize: 56, weight: 400, fontFamily: DISPLAY, color: PAPER },
      h1: { fontSize: 84, weight: 400, fontFamily: DISPLAY, color: PAPER },
      h2: { fontSize: 40, weight: 500, fontFamily: SANS, color: PAPER },
      h3: { fontSize: 26, weight: 500, fontFamily: MONO, color: PAPER, letterSpacing: 4 },
      body: { fontSize: 26, weight: 500, fontFamily: MONO, color: PAPER },
      caption: { fontSize: 22, weight: 500, fontFamily: SANS, color: MUTED, letterSpacing: 2.6 },
      eyebrow: { fontSize: 26, weight: 500, fontFamily: MONO, color: PAPER, letterSpacing: 4 },
      code: { fontSize: 24, weight: 500, fontFamily: MONO, color: PAPER },
      credit: { fontSize: 24, weight: 500, fontFamily: MONO, color: PAPER, letterSpacing: 1.5 },
      label: { fontSize: 34, weight: 600, fontFamily: SANS, color: PAPER },
    },
  },
  space: { ...printDesign.space, margin: 48, gutter: 16, platePadding: [22, 14] },
  components: {
    ...printDesign.components,
    plate: hudPlate,
    label: { ...printDesign.components.label, plate: { ...hudPlate, radius: 22 } },
    legendCard: {
      minWidth: 300,
      rowHeight: 46,
      padding: 24,
      swatchRadius: 11,
      swatchGap: 34,
      titleFactor: 1.6,
      valueGap: 18,
      dimAlpha: 0.5,
    },
    pillStrip: {
      plate: { blur: 16, tintAlpha: 0.92, borderWidth: 1.5, shadowBlur: 18, shadowOffsetY: 6 },
      sheetScale: 1,
      fontSize: 24,
      fontWeight: 500,
      fontFamily: MONO,
      paddingX: 22,
      gap: 10,
      cardPadding: 2,
      pillHeight: 46,
      pillRadius: 14,
    },
    credit: { margin: 48 },
  },
  signature: [
    { name: 'frosted HUD plates', description: 'dark translucent cards pinned in screen space' },
    {
      name: 'serif display chapter',
      description: 'Instrument Serif look names over mono captions',
    },
  ],
});
