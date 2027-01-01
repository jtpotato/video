/** @layout Materials design system: dark studio ground, paper ceramic, amber metal, cool rim */

import { type DesignSystem, printDesign } from '@video/renderer';

const CANVAS = '#07080b';
const INK = '#f5f0e6';
const MUTED = '#8e9199';
const ACCENT = '#ffb703';
const EMPHASIS = '#ff5a36';
const CONTEXT = '#5b8cff';
const LAND = '#f5f0e6';
const WATER = '#12151b';
const BORDER = '#b9bfca';
const GRID = '#1e222a';
const PLATE = '#ffffff';
const PLATE_TINT = '#101116';
const SANS = '"Noto Sans", "Noto Sans KR", sans-serif';
const MONO = '"Noto Sans Mono", monospace';
const DISPLAY = '"Instrument Serif", "Noto Sans", serif';

const role = {
  ...printDesign.colour.role,
  canvas: CANVAS,
  ink: INK,
  muted: MUTED,
  accent: ACCENT,
  emphasis: EMPHASIS,
  context: CONTEXT,
  alert: EMPHASIS,
  route: CONTEXT,
  highlight: ACCENT,
  line: { accent: ACCENT, route: CONTEXT },
  land: LAND,
  water: WATER,
  border: BORDER,
  grid: GRID,
  plate: PLATE,
  plateBorder: 'rgba(245, 240, 230, 0.16)',
  plateTint: PLATE_TINT,
  plateEdge: 'rgba(245, 240, 230, 0.18)',
  plateShadow: 'rgba(0, 0, 0, 0.45)',
  onLine: CANVAS,
  credit: MUTED,
};

const roleType = printDesign.type.role;

export const design: DesignSystem = {
  ...printDesign,
  name: 'materials',
  colour: {
    primitive: {
      ...printDesign.colour.primitive,
      canvas: CANVAS,
      ink: INK,
      muted: MUTED,
      accent: ACCENT,
      emphasis: EMPHASIS,
      context: CONTEXT,
      land: LAND,
      water: WATER,
      border: BORDER,
      grid: GRID,
      plate: PLATE,
      plateTint: PLATE_TINT,
    },
    role,
  },
  type: {
    family: { text: SANS, mono: MONO, display: DISPLAY },
    role: {
      ...roleType,
      display: { ...roleType.display, fontSize: 84, fontFamily: DISPLAY, color: INK },
      h1: { ...roleType.h1, color: INK },
      h2: { ...roleType.h2, color: INK },
      body: { ...roleType.body, color: INK },
      caption: { ...roleType.caption, color: MUTED },
      label: { ...roleType.label, color: MUTED, fontFamily: MONO, letterSpacing: 2 },
      credit: { ...roleType.credit, color: MUTED },
    },
  },
  grade: {
    ...printDesign.grade,
    look: { ...printDesign.grade.look },
  },
};
