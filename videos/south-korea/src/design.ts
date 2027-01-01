/** @layout South-korea design system: Hangul-first rail field-guide print with Line 4 blue and amber routes */

import {
  concentricRadius,
  cubicBezier,
  defineDesignSystem,
  easeInCubic,
  easeOutCubic,
} from '@video/renderer';

const PAPER = '#e6e1d4';
const INK = '#0a0d12';
const MUTED = '#4a5563';
const LINE4 = '#00A5DE';
const AMBER = '#d98a2b';
const WATER = '#cfdde8';
const BORDER = '#bcb6a8';
const GRID = '#d7d2c5';
const CARD = '#f2eee3';
const CARD_BORDER = 'rgba(10, 13, 18, 0.14)';
const KOREAN = '"Noto Sans KR", sans-serif';
const SANS = '"Noto Sans", "Noto Sans KR", sans-serif';
const MONO = '"Noto Sans Mono", monospace';
const LABEL_INNER_RADIUS = 4;
const LABEL_PAD_Y = 12;
const PLATE_INNER_RADIUS = 0;
const PLATE_PAD = 4;

export const design = defineDesignSystem({
  name: 'south-korea-rail-field-guide',
  colour: {
    primitive: {
      paper: PAPER,
      ink: INK,
      muted: MUTED,
      line4: LINE4,
      amber: AMBER,
      water: WATER,
      border: BORDER,
      grid: GRID,
      card: CARD,
      building: '#dcd6c8',
      roadPath: '#c4beb0',
      roadMajor: '#f3efe4',
      roadMinor: '#e4dfd2',
      rail: '#8c8a82',
      credit: '#1c2430',
    },
    role: {
      canvas: PAPER,
      ink: INK,
      muted: MUTED,
      accent: LINE4,
      emphasis: AMBER,
      context: '#6f7680',
      alert: AMBER,
      route: AMBER,
      highlight: LINE4,
      line: { line4: LINE4, amber: AMBER, bus: AMBER },
      land: PAPER,
      water: WATER,
      border: BORDER,
      grid: GRID,
      plate: CARD,
      plateBorder: CARD_BORDER,
      plateTint: '#ffffff',
      plateEdge: 'rgba(16, 21, 28, 0.16)',
      plateShadow: 'rgba(16, 21, 28, 0.16)',
      onLine: '#ffffff',
      credit: '#1c2430',
    },
  },
  map: {
    variant: 'light',
    flavour: 'print',
    styles: {
      building: { fill: '#dcd6c8' },
      road_path: { stroke: '#c4beb0' },
      road_major: { stroke: '#f3efe4', lineWidth: 5, alpha: 1 },
      road_minor: { stroke: '#e4dfd2', lineWidth: 2.2, alpha: 0.9 },
      rail: { stroke: '#8c8a82' },
    },
  },
  type: {
    family: { display: KOREAN, text: SANS, korean: KOREAN, mono: MONO },
    role: {
      display: { fontSize: 72, weight: 800, fontFamily: KOREAN, color: INK, letterSpacing: -1 },
      h1: { fontSize: 84, weight: 800, fontFamily: KOREAN, color: INK, letterSpacing: -1 },
      h2: { fontSize: 44, weight: 800, fontFamily: KOREAN, color: INK },
      h3: { fontSize: 30, weight: 700, fontFamily: SANS, color: INK },
      body: { fontSize: 26, weight: 500, fontFamily: SANS, color: MUTED },
      caption: {
        fontSize: 24,
        weight: 500,
        fontFamily: MONO,
        color: MUTED,
        letterSpacing: 1.5,
      },
      eyebrow: { fontSize: 24, weight: 500, fontFamily: MONO, color: MUTED, letterSpacing: 4 },
      code: { fontSize: 24, weight: 700, fontFamily: MONO, color: INK },
      credit: { fontSize: 24, weight: 500, fontFamily: SANS, color: '#1c2430', alpha: 0.55 },
      label: { fontSize: 34, weight: 600, fontFamily: SANS, color: INK },
    },
  },
  scale: {
    space: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32, 12: 48 },
    radius: { sm: 4, md: 12, lg: 22, full: 9999 },
  },
  space: { base: 8, margin: 56, gutter: 16, platePadding: [20, 12], ruleHeight: 1.5 },
  components: {
    label: {
      primaryStyle: { fontSize: 44, weight: 800, fontFamily: KOREAN, color: INK },
      secondaryStyle: {
        fontSize: 24,
        weight: 500,
        fontFamily: MONO,
        color: MUTED,
        letterSpacing: 1.5,
      },
      paddingX: 20,
      paddingY: LABEL_PAD_Y,
      gap: 4,
      plate: {
        radius: concentricRadius(LABEL_INNER_RADIUS, LABEL_PAD_Y),
        blur: 0,
        tint: CARD,
        tintAlpha: 1,
        border: CARD_BORDER,
        borderWidth: 1,
        shadowBlur: 0,
        shadowOffsetY: 0,
      },
    },
    plate: {
      radius: concentricRadius(PLATE_INNER_RADIUS, PLATE_PAD),
      blur: 0,
      tint: CARD,
      tintAlpha: 1,
      border: CARD_BORDER,
      borderWidth: 1,
      shadowBlur: 0,
      shadowOffsetY: 0,
    },
    station: { radius: 14, color: LINE4, fill: '#ffffff', dotColor: INK, ringWidth: 4 },
    code: {
      fill: '#ffffff',
      stroke: BORDER,
      lineWidth: 1.5,
      color: INK,
      fontSize: 24,
      fontWeight: 700,
      fontFamily: MONO,
      paddingX: 13,
      minWidth: 56,
      heightRatio: 1.7,
      radius: 9,
    },
    pin: {
      color: AMBER,
      ring: '#ffffff',
      ringWidth: 5,
      glow: false,
      shadow: { color: 'rgba(10, 13, 18, 0.22)', blur: 16, offsetY: 5 },
    },
    stopLabel: {
      primaryStyle: { fontSize: 30, weight: 700, fontFamily: KOREAN, color: INK },
      secondaryStyle: {
        fontSize: 20,
        weight: 500,
        fontFamily: MONO,
        color: MUTED,
        letterSpacing: 1.5,
      },
      paddingX: 14,
      paddingY: 8,
      gap: 2,
      plate: {
        radius: concentricRadius(LABEL_INNER_RADIUS, 8),
        blur: 0,
        tint: CARD,
        tintAlpha: 1,
        border: CARD_BORDER,
        borderWidth: 1,
        shadowBlur: 0,
        shadowOffsetY: 0,
      },
    },
    track: { width: 12, casing: { color: '#ffffff', width: 18 } },
    contextTrack: { width: 8, casing: { color: '#ffffff', width: 12 }, alpha: 0.5 },
    route: { width: 11, casing: { color: '#ffffff', width: 17 }, underlay: 0.3 },
    path: { width: 7, casing: { color: '#ffffff', width: 13 }, underlay: 0.2 },
    marker: { radius: 24, tickColor: LINE4 },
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
      dimAlpha: 0.65,
    },
    tick: { width: 64, height: 6, ruleWidth: 260, ruleGap: 18, labelGap: 30, ruleAlpha: 0.22 },
    titleBlock: { eyebrowGap: 32, eyebrowLeading: 1.9 },
    surveyGrid: { step: 120, alpha: 0.35, lineWidth: 1 },
    ktx: {
      path: { width: 11, casing: { color: '#ffffff', width: 17 }, underlay: 0.3 },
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
      camera: cubicBezier(0.62, 0.02, 0.24, 1),
      enter: easeOutCubic,
      exit: easeInCubic,
      reveal: easeOutCubic,
    },
    duration: { fade: 0.55, reveal: 0.6, arrival: 6.4, camera: 6.4 },
    camera: {
      lens: { focal: 90, sensorHeight: 24, stop: 4 },
      tilt: 0.4,
      move: 'lens',
      ease: cubicBezier(0.62, 0.02, 0.24, 1),
    },
  },
  grade: {
    look: {
      bloomThreshold: 1.15,
      bloomIntensity: 0.012,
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
    categorical: [LINE4, AMBER, '#8c8a82', INK],
    sequential: [GRID, '#8ccbe0', LINE4],
    diverging: [LINE4, AMBER],
    context: BORDER,
    emphasis: LINE4,
  },
  signature: [
    {
      name: 'hangul-first stacked label',
      description: 'Hangul 44/800 over mono transliteration 24/500 on a flat off-white card',
    },
    {
      name: 'blue tick rule',
      description: 'Line 4 blue tick marking the label edge and section rules',
    },
    { name: 'survey grid', description: 'faint measured grid over the print paper' },
    {
      name: 'amber route with white casing',
      description: 'walk, rail and flight routes in amber over white',
    },
    { name: 'timetable readout', description: 'mono depart/arrive readout for rail scenes' },
  ],
});
