/** @layout Built-in neutral print design system matching the legacy printMapKit values */

import { concentricRadius } from '../components/radius.ts';
import { easeInCubic, easeInOutCubic, easeOutCubic } from '../core/animation.ts';
import {
  printBasemapStyles,
  printCodeStyle,
  printPinStyle,
  printStationStyle,
} from '../draw/theme.ts';
import { defineDesignSystem } from './define.ts';
import type { DesignSystem } from './types.ts';

const PAPER = '#f4f2ec';
const INK = '#1c2430';
const MUTED = '#6f7680';
const SANS = '"Noto Sans", "Noto Sans KR", sans-serif';
const MONO = '"Noto Sans Mono", monospace';
const KOREAN = '"Noto Sans KR", sans-serif';
const LABEL_INNER_RADIUS = 8;
const LABEL_PAD_Y = 16;
const PLATE_INNER_RADIUS = 8;
const PLATE_PAD = 8;

export const printDesign: DesignSystem = defineDesignSystem({
  name: 'print',
  colour: {
    primitive: {
      paper: PAPER,
      ink: INK,
      muted: MUTED,
      accent: '#00A4E3',
      amber: '#d98a2b',
      water: '#d8e4ec',
      border: '#c9c4b8',
      grid: '#e2ded4',
      plate: '#ffffff',
    },
    role: {
      canvas: PAPER,
      ink: INK,
      muted: MUTED,
      accent: '#00A4E3',
      emphasis: '#d98a2b',
      context: MUTED,
      alert: '#d98a2b',
      route: '#d98a2b',
      highlight: '#00A4E3',
      line: { accent: '#00A4E3', route: '#d98a2b' },
      land: PAPER,
      water: '#d8e4ec',
      border: '#c9c4b8',
      grid: '#e2ded4',
      plate: '#ffffff',
      plateBorder: 'rgba(28, 36, 48, 0.14)',
      plateTint: '#ffffff',
      plateEdge: 'rgba(16, 21, 28, 0.16)',
      plateShadow: 'rgba(16, 21, 28, 0.16)',
      onLine: '#ffffff',
      credit: INK,
    },
  },
  map: { variant: 'light', flavour: 'print', styles: printBasemapStyles },
  type: {
    family: { display: SANS, text: SANS, korean: KOREAN, mono: MONO },
    role: {
      display: { fontSize: 56, weight: 800, fontFamily: SANS, color: INK },
      h1: { fontSize: 84, weight: 800, fontFamily: SANS, color: INK },
      h2: { fontSize: 40, weight: 800, fontFamily: KOREAN, color: INK },
      h3: { fontSize: 30, weight: 700, fontFamily: SANS, color: INK },
      body: { fontSize: 36, weight: 500, fontFamily: SANS, color: MUTED },
      caption: {
        fontSize: 22,
        weight: 500,
        fontFamily: SANS,
        color: MUTED,
        letterSpacing: 2.6,
      },
      eyebrow: { fontSize: 26, weight: 500, fontFamily: SANS, color: MUTED },
      code: { fontSize: 20, weight: 600, fontFamily: MONO, color: INK },
      credit: { fontSize: 24, weight: 500, fontFamily: SANS, color: INK },
      label: { fontSize: 34, weight: 600, fontFamily: SANS, color: INK },
    },
  },
  scale: {
    space: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32, 12: 48 },
    radius: { sm: 8, md: 14, lg: 22, full: 9999 },
  },
  space: { base: 8, margin: 56, gutter: 16, platePadding: [26, 16], ruleHeight: 1 },
  components: {
    label: {
      primaryStyle: { fontSize: 40, weight: 800, fontFamily: KOREAN, color: INK },
      secondaryStyle: {
        fontSize: 22,
        weight: 500,
        fontFamily: SANS,
        color: MUTED,
        letterSpacing: 2.6,
      },
      paddingX: 26,
      paddingY: LABEL_PAD_Y,
      gap: 6,
      plate: {
        radius: concentricRadius(LABEL_INNER_RADIUS, LABEL_PAD_Y),
        shadowColor: 'rgba(28, 36, 48, 0.18)',
        shadowBlur: 16,
        shadowOffsetY: 5,
      },
    },
    plate: {
      radius: concentricRadius(PLATE_INNER_RADIUS, PLATE_PAD),
      blur: 16,
      tint: '#ffffff',
      tintAlpha: 0.55,
      border: 'rgba(28, 36, 48, 0.14)',
      borderWidth: 1,
      shadowColor: 'rgba(0, 0, 0, 0.35)',
      shadowBlur: 18,
      shadowOffsetY: 6,
    },
    station: printStationStyle,
    code: printCodeStyle,
    pin: printPinStyle,
    track: { width: 12, casing: { color: '#ffffff', width: 18 } },
    path: { width: 6, casing: { color: '#ffffff', width: 12 }, underlay: 0.2 },
    marker: { radius: 24, pinMetres: 160, flightPinSize: 88 },
    pillStrip: {
      plate: { blur: 0, tintAlpha: 1, borderWidth: 1, shadowBlur: 18, shadowOffsetY: 6 },
      sheetScale: 1.3,
      fontSize: 20,
      fontWeight: 700,
      fontFamily: MONO,
      paddingX: 18,
      gap: 10,
      cardPadding: 12,
      pillHeight: 44,
      pillRadius: 22,
    },
    callout: {
      paddingX: 14,
      paddingY: 10,
      pinClearance: 40,
      chipGap: 10,
      chip: { fontSize: 18, fontWeight: 700, paddingX: 9, heightRatio: 1.6, radius: 14 },
      plate: { shadowBlur: 14, shadowOffsetY: 4 },
    },
    legendCard: {
      minWidth: 360,
      rowHeight: 46,
      padding: 24,
      swatchRadius: 9,
      swatchGap: 30,
      titleFactor: 1.6,
      valueGap: 2,
      dimAlpha: 0.5,
    },
    tick: { width: 64, height: 6, ruleWidth: 260, ruleGap: 18, labelGap: 30, ruleAlpha: 0.22 },
    titleBlock: { eyebrowGap: 32, eyebrowLeading: 1.9 },
    surveyGrid: { step: 120, alpha: 0.35, lineWidth: 1 },
    ktx: {
      path: { width: 8, casing: { color: '#ffffff', width: 14 } },
    },
    flight: { path: { width: 6, casing: { color: '#ffffff', width: 12 } } },
    geology: {
      highlight: { dim: 0.5, stroke: '#ffffff', lineWidth: 4 },
      fallbackColor: '#c2b8a4',
    },
    credit: { margin: 22 },
  },
  motion: {
    ease: {
      camera: easeInOutCubic,
      enter: easeOutCubic,
      exit: easeInCubic,
      reveal: easeOutCubic,
    },
    duration: { fade: 0.5, reveal: 0.6, arrival: 6.4, camera: 6.4 },
    camera: {
      lens: { focal: 90, sensorHeight: 24, stop: 4 },
      tilt: 0.4,
      move: 'lens',
      ease: easeInOutCubic,
    },
  },
  grade: {
    look: {
      bloomThreshold: 1.15,
      bloomIntensity: 0.016,
      halationThreshold: 1.05,
      halationIntensity: 0.024,
      halationSpread: 0.28,
      diffusion: 0.02,
      vignette: 0.13,
      grain: 0.02,
      toeLift: 0.012,
      printWarmth: 0.09,
      toeWarmth: 0.14,
      logContrast: 1.04,
      shutterAngle: 180,
    },
    lens: { focal: 90, sensorHeight: 24, stop: 4 },
  },
  chart: {
    categorical: ['#00A4E3', '#d98a2b', '#1c2430', '#6f7680'],
    sequential: ['#e2ded4', '#a9cfe0', '#00A4E3'],
    diverging: ['#00A4E3', '#d98a2b'],
    context: '#c9c4b8',
    emphasis: '#00A4E3',
  },
  signature: [
    {
      name: 'frosted label plate',
      description: 'blurred translucent card behind stacked place labels',
    },
    { name: 'accent pin', description: 'amber teardrop pin with white ring on the print map' },
  ],
});
