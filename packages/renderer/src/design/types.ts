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
  'display' | 'h1' | 'h2' | 'h3' | 'body' | 'caption' | 'eyebrow' | 'code' | 'credit';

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

export interface DesignType {
  family: DesignTypeFamily;
  role: Record<DesignTypeRole, TextStyle>;
}

export interface DesignSpace {
  base: number;
  margin: number;
  gutter: number;
  platePadding: readonly [number, number];
  ruleHeight: number;
}

export interface DesignComponents {
  label: PlaceLabelOptions;
  stopLabel?: PlaceLabelOptions;
  plate: PlateOptions;
  station: StationStyle;
  code: StationCodeStyle;
  pin: PinStyle;
  track: { width: number; casing?: TrackCasing };
  contextTrack?: { width?: number; casing?: TrackCasing; alpha?: number };
  route?: { width: number; casing?: TrackCasing; underlay?: number };
  path: { width: number; casing?: TrackCasing; underlay?: number };
  marker: Readonly<Record<string, unknown>>;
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
