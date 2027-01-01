/** @layout Design-system tokens: colour roles, map flavour, type roles, space, components, motion, grade, chart, signature */

import type { Easing } from '../core/animation.ts';
import type { PhotoLens } from '../core/photo.ts';
import type { FilmLook } from '../draw/film.ts';
import type { PlaceLabelOptions } from '../draw/place-label.ts';
import type { PlateOptions } from '../draw/plate.ts';
import type { ShapeStyle } from '../draw/shapes.ts';
import type { TextStyle } from '../draw/text.ts';
import type { ThemeOverrides } from '../draw/theme.ts';
import type { OsmLayer, OsmVariant } from '../map/osm.ts';
import type { PinStyle } from '../map/overlay.ts';
import type { StationCodeStyle, StationStyle, TrackCasing } from '../map/transit.ts';

export type DesignTypeRole =
  'display' | 'h1' | 'h2' | 'h3' | 'body' | 'caption' | 'eyebrow' | 'code' | 'credit' | 'label';

export type SpaceStep = 1 | 2 | 3 | 4 | 6 | 8 | 12;
export type RadiusStep = 'sm' | 'md' | 'lg' | 'full';

export interface DesignScale {
  space: Readonly<Record<SpaceStep, number>>;
  radius: Readonly<Record<RadiusStep, number>>;
}

export interface DesignColourRoles {
  canvas: string;
  ink: string;
  muted: string;
  accent: string;
  emphasis: string;
  context: string;
  alert: string;
  route: string;
  highlight: string;
  line: Readonly<Record<string, string>>;
  land: string;
  water: string;
  border: string;
  grid: string;
  plate: string;
  plateBorder: string;
  plateTint: string;
  plateEdge: string;
  plateShadow: string;
  onLine: string;
  credit: string;
}

export interface DesignColour {
  primitive: Readonly<Record<string, string>>;
  role: DesignColourRoles;
}

export type MapFlavour = 'print' | 'wayfinding' | 'digital' | 'night';

export interface DesignMap {
  variant: OsmVariant;
  flavour: MapFlavour;
  styles: Partial<Record<OsmLayer, ShapeStyle>>;
}

export interface DesignTypeFamily {
  display?: string;
  text: string;
  korean?: string;
  mono: string;
}

export interface DesignTextStyle extends TextStyle {
  fontSize: number;
}

export interface DesignType {
  family: DesignTypeFamily;
  role: Record<DesignTypeRole, DesignTextStyle>;
}

export interface DesignSpace {
  base: number;
  margin: number;
  gutter: number;
  platePadding: readonly [number, number];
  ruleHeight: number;
}

export interface DesignPlate extends PlateOptions {
  radius: number;
}

export interface DesignStation extends StationStyle {
  radius: number;
}

export interface DesignCode extends StationCodeStyle {
  color: string;
  fontSize: number;
  fontWeight: number | string;
  fontFamily: string;
  paddingX: number;
  minWidth: number;
  heightRatio: number;
  radius: number;
  lineWidth: number;
}

export interface DesignTrack {
  width: number;
  casing?: { color: string; width: number };
  underlay?: number;
  dash?: readonly number[];
}

export interface DesignMarker {
  radius: number;
  readonly [key: string]: unknown;
}

export interface DesignPillStrip {
  plate: {
    blur: number;
    tintAlpha: number;
    borderWidth: number;
    shadowBlur: number;
    shadowOffsetY: number;
  };
  sheetScale: number;
  fontSize: number;
  fontWeight: number;
  fontFamily: string;
  paddingX: number;
  gap: number;
  cardPadding: number;
  pillHeight: number;
  pillRadius: number;
}

export interface DesignCallout {
  paddingX: number;
  paddingY: number;
  pinClearance: number;
  chipGap: number;
  chip: {
    fontSize: number;
    fontWeight: number;
    paddingX: number;
    heightRatio: number;
    radius: number;
  };
  plate: { shadowBlur: number; shadowOffsetY: number };
}

export interface DesignLegendCard {
  minWidth: number;
  rowHeight: number;
  padding: number;
  swatchRadius: number;
  swatchGap: number;
  titleFactor: number;
  valueGap: number;
  dimAlpha: number;
}

export interface DesignTick {
  width: number;
  height: number;
  ruleWidth: number;
  ruleGap: number;
  labelGap: number;
  ruleAlpha: number;
}

export interface DesignTitleBlock {
  eyebrowGap: number;
  eyebrowLeading: number;
}

export interface DesignSurveyGrid {
  step: number;
  alpha: number;
  lineWidth: number;
}

export interface DesignPulseRing {
  radius: number;
  period: number;
  life: number;
  rings: number;
  maxScale: number;
  lineWidth: number;
  startAlpha: number;
}

export interface DesignStamp {
  fontSize: number;
  fontWeight: number;
  fontFamily: string;
  letterSpacing: number;
  paddingX: number;
  paddingY: number;
  borderWidth: number;
  innerGap: number;
  radius: number;
  burstCount: number;
  burstLength: number;
  burstWidth: number;
  slam: number;
  exit: number;
  overshoot: number;
  tilt: number;
  sublabelFontSize: number;
  sublabelFontWeight: number;
  sublabelPaddingX: number;
  sublabelHeightRatio: number;
  sublabelRadius: number;
  sublabelGap: number;
  shakePixels: number;
  shakeDecay: number;
  outlineWidth?: number;
  outlineStrokeWidth?: number;
  outlineLineHeight?: number;
  outlineFontSize?: number;
}

export interface DesignScoreboard {
  minWidth: number;
  rowHeight: number;
  padding: number;
  swatchRadius: number;
  swatchGap: number;
  valueGap: number;
  barHeight: number;
  barGap: number;
  titleFactor: number;
  slide: number;
  roll: number;
  slideOffset: number;
  darkAlpha: number;
  trackAlpha: number;
}

export interface DesignCardReveal {
  width: number;
  height: number;
  padding: number;
  innerRadius: number;
  borderWidth: number;
  artworkHeight: number;
  titleFactor: number;
  bodyLineHeight: number;
  bodyGap: number;
  scrimAlpha: number;
  enter: number;
  exit: number;
  rotate: number;
  envelopeDrop: number;
  paperFrame?: string;
  paperAccent?: string;
  paperFill?: string;
  paperPadding?: number;
  paperRadius?: number;
  stripeWidth?: number;
  stripeAngle?: number;
}

export interface DesignScribble {
  lineWidth: number;
  amplitude: number;
  segments: number;
  overshoot: number;
}

export interface DesignAvatarPin {
  radius: number;
  ringWidth: number;
  ribbonFontSize: number;
  ribbonWeight: number;
  ribbonPaddingX: number;
  ribbonHeight: number;
  ribbonGap: number;
  ribbonRadius: number;
  initialsFontSize: number;
  initialsWeight: number;
  fontFamily: string;
}

export interface DesignHexBadge {
  radius: number;
  borderWidth: number;
  innerRatio: number;
  labelFontSize: number;
  labelWeight: number;
  labelPaddingX: number;
  labelHeight: number;
  labelGap: number;
  labelRadius: number;
  fontFamily: string;
}

export interface DesignIconRow {
  size: number;
  gap: number;
  radius: number;
  borderWidth: number;
  glyphRatio: number;
}

export interface DesignRadiusRing {
  radius: number;
  ringWidth: number;
  ringAlpha: number;
  sectorAlpha: number;
  iconScale: number;
}

export interface DesignShopRow {
  icon: string;
  label: string;
  cost: string;
}

export interface DesignShopStrip {
  margin: number;
  padding: number;
  radius: number;
  titleFontSize: number;
  titleWeight: number;
  titlePaddingX: number;
  titleHeight: number;
  titleRadius: number;
  headerFontSize: number;
  headerWeight: number;
  headerHeight: number;
  headerRadius: number;
  rowHeight: number;
  rowGap: number;
  columnGap: number;
  costFontSize: number;
  costWeight: number;
  costPaddingX: number;
  costHeight: number;
  costRadius: number;
  bodyFontSize: number;
  bodyWeight: number;
  iconSize: number;
  iconRadius: number;
  darkAlpha: number;
  fontFamily: string;
}

export interface DesignKtx {
  path: DesignTrack;
}

export interface DesignFlight {
  path: DesignTrack;
}

export interface DesignGeology {
  highlight: { dim: number; stroke: string; lineWidth: number };
  fallbackColor: string;
}

export interface DesignComponents {
  label: PlaceLabelOptions;
  stopLabel?: PlaceLabelOptions;
  plate: DesignPlate;
  station: DesignStation;
  code: DesignCode;
  pin: PinStyle;
  track: DesignTrack;
  contextTrack?: { width?: number; casing?: DesignTrack['casing']; alpha?: number };
  route?: { width: number; casing?: DesignTrack['casing']; underlay?: number };
  path: DesignTrack;
  marker: DesignMarker;
  pillStrip: DesignPillStrip;
  callout: DesignCallout;
  legendCard: DesignLegendCard;
  tick: DesignTick;
  titleBlock: DesignTitleBlock;
  surveyGrid: DesignSurveyGrid;
  pulseRing: DesignPulseRing;
  stamp: DesignStamp;
  scoreboard: DesignScoreboard;
  cardReveal: DesignCardReveal;
  scribble: DesignScribble;
  avatarPin?: DesignAvatarPin;
  hexBadge?: DesignHexBadge;
  iconRow?: DesignIconRow;
  radiusRing?: DesignRadiusRing;
  shopStrip?: DesignShopStrip;
  regionFill?: { fillAlpha: number; borderWidth: number };
  geo?: { borderWidth: number; strokeWidth: number };
  ktx: DesignKtx;
  flight: DesignFlight;
  geology: DesignGeology;
  credit: { margin: number };
}

export interface DesignMotion {
  ease: { camera: Easing; enter: Easing; exit: Easing; reveal: Easing };
  duration: { fade: number; reveal: number; arrival: number; camera: number };
  camera: { lens: PhotoLens; tilt: number; move: 'lens' | 'flat'; ease: Easing };
}

export interface DesignGrade {
  look: Partial<FilmLook>;
  lens?: PhotoLens;
}

export interface DesignChart {
  categorical: readonly string[];
  sequential: readonly string[];
  diverging: readonly [string, string];
  context: string;
  emphasis: string;
}

export interface SignatureDevice {
  name: string;
  description: string;
}

export interface DesignSystem {
  name: string;
  colour: DesignColour;
  map: DesignMap;
  type: DesignType;
  scale: DesignScale;
  space: DesignSpace;
  components: DesignComponents;
  motion: DesignMotion;
  grade: DesignGrade;
  chart: DesignChart;
  signature: readonly SignatureDevice[];
}

export interface DesignKit {
  theme: ThemeOverrides;
  basemapOptions: { variant: OsmVariant; styles: Partial<Record<OsmLayer, ShapeStyle>> };
  stationStyle: StationStyle;
  codeStyle: StationCodeStyle;
  pinStyle: PinStyle;
  flightPinStyle: PinStyle;
  label: PlaceLabelOptions;
  look: FilmLook;
}
