/** @layout Declarative geology story: highlighted units, auto framing, bokeh, labels, legend */

import { FADE_EASE, fadeWindow } from '../core/animation.ts';
import type { Size, Vec2 } from '../core/camera.ts';
import {
  type Camera3D,
  type Camera3DFitOptions,
  type Camera3DKey,
  fitCamera3DBounds,
} from '../core/camera3d.ts';
import type { AuditContext, Diagnostic } from '../core/diagnostics.ts';
import { registerVideoAudit } from '../core/diagnostics.ts';
import type { Frame } from '../core/frame.ts';
import type { Draw, SceneLayer } from '../core/scene.ts';
import {
  type DurationRef,
  type MarkerName,
  type MarkerSource,
  resolveDuration,
  resolveMarkerTime,
  type TimeRef,
} from '../core/timeline.ts';
import { video, type VideoOptions, type VideoSpec } from '../core/video.ts';
import type { AttributionItem } from '../draw/attribution.ts';
import type { BokehOptions } from '../draw/bokeh.ts';
import type { GroundLabel, GroundLabelsOptions } from '../draw/ground-labels.ts';
import type { ThemeOverrides } from '../draw/theme.ts';
import type { GeoJSON, GeoJSONFeature } from './geojson.ts';
import {
  clipGeology,
  type GeologyCategory,
  type GeologyHighlight,
  type GeologyLegendOptions,
  type GeologyOptions,
  geologyRegion,
  type GeologySelector,
  geologyWhere,
} from './geology.ts';
import { type GeoBounds, type LonLat, type LonLatBounds, validateGeoBounds } from './projection.ts';

interface GeologyHighlightStyle {
  dim: number;
  stroke: string;
  lineWidth: number;
  glow: string;
  color?: string;
  lift?: number;
}

export interface GeologyHighlightFade {
  in?: number;
  out?: number;
}

export interface GeologyLegendFade<R extends string = string> {
  at?: TimeRef<R>;
  duration?: number;
}

export interface GeologyTarget<
  C extends string = string,
  K extends string = string,
  R extends string = string,
> {
  key: K;
  at?: TimeRef<R>;
  select: GeologySelector<C>;
  around?: LonLat | string | GroundLabel;
  radiusKm?: number;
  legend?: C;
  pitch?: number;
  heading?: number;
  orbit?: number;
  endPitch?: number;
  padding?: number;
  style?: Partial<GeologyHighlightStyle>;
}

export interface GeologyOverview {
  bounds?: GeoBounds;
  pitch?: number;
  heading?: number;
  padding?: number;
}

export type GeologyCameraDefaults = Partial<
  Pick<GeologyTarget, 'pitch' | 'heading' | 'orbit' | 'endPitch' | 'padding'>
>;

export interface GroundPlaceSpec {
  at: LonLat;
  name: string;
  detail?: string;
  major?: boolean;
  offset?: Vec2;
}

export interface PeakLabelSpec<K extends string = string> {
  at: LonLat;
  name: string;
  latin?: string;
  metres?: number;
  detail?: string;
  group?: NoInfer<K>;
  primary?: boolean;
  major?: boolean;
  offset?: Vec2;
}

export type GroundPlaceRow = readonly [
  lon: number,
  lat: number,
  name: string,
  detail?: string,
  options?: { major?: boolean; offset?: Vec2 },
];

export type PeakLabelRow<K extends string = string> = readonly [
  lon: number,
  lat: number,
  name: string,
  latinName: string,
  metres: number,
  options?: { group?: NoInfer<K>; primary?: boolean; major?: boolean; offset?: Vec2 },
];

export type GroundPlaceInput = GroundPlaceSpec | GroundPlaceRow;
export type PeakLabelInput<K extends string = string> = PeakLabelSpec<K> | PeakLabelRow<K>;

export type PlaceLabelSpec = GroundPlaceSpec;
export type PlaceLabelRow = GroundPlaceRow;
export type PlaceLabelInput = GroundPlaceInput;

export type GeologyLabelsInput<K extends string = string> =
  | readonly GroundLabel[]
  | {
      places?: readonly GroundPlaceInput[];
      peaks?: readonly PeakLabelInput<K>[];
    };

export interface GeologyStoryOptions<
  C extends string = string,
  K extends string = string,
  M extends MarkerSource = MarkerSource,
> extends Pick<
  GeologyOptions,
  'walls' | 'extrusionScale' | 'alpha' | 'height' | 'stroke' | 'lineWidth' | 'fallbackColor'
> {
  data: GeoJSON;
  categories: Record<C, GeologyCategory>;
  classify?: GeologyOptions['category'];
  extent?: GeoBounds;
  targets: readonly GeologyTarget<C, K, MarkerName<M>>[];
  markers?: M;
  duration?: DurationRef<MarkerName<M>>;
  viewport?: Size;
  highlightFade?: GeologyHighlightFade;
  camera?: GeologyCameraDefaults;
  overview?: GeologyOverview;
  style?: Partial<GeologyHighlightStyle>;
  bokeh?: Omit<BokehOptions, 'focus' | 'camera'>;
  labels?: GeologyLabelsInput<K>;
  labelStyle?: GroundLabelsOptions;
  legend?: (GeologyLegendOptions & { fade?: GeologyLegendFade<MarkerName<M>> }) | false;
  attribution?: AttributionItem | readonly AttributionItem[] | false;
  background?: string | false;
  geology?: Omit<GeologyOptions, 'categories' | 'category' | 'camera' | 'highlight'>;
}

export interface ResolvedGeologyTarget {
  key: string;
  start: number;
  end: number;
  bounds: LonLatBounds;
  center: LonLat;
  where: (feature: GeoJSONFeature) => boolean;
  legend?: string;
  target: GeologyTarget;
}

interface GeologyHighlightState {
  target: ResolvedGeologyTarget;
  weight: number;
}

export interface GeologyStory<M extends MarkerSource = MarkerSource> {
  targets: ResolvedGeologyTarget[];
  duration: number;
  markers?: M;
  viewport: Size;
  attribution?: AttributionItem | readonly AttributionItem[] | false;
  camera3d: Camera3DKey[];
  layers: Draw[];
  activeAt(time: number): GeologyHighlightState | undefined;
  drawMap(f: Frame): void;
  drawLabels(f: Frame): void;
  drawLegend(f: Frame): void;
}

const DEFAULT_STYLE: GeologyHighlightStyle = {
  dim: 0.35,
  stroke: '#ffffff',
  lineWidth: 3,
  glow: 'rgba(255, 255, 255, 0.9)',
};
const DEFAULT_VIEWPORT: Size = { width: 1920, height: 1080 };
const ARRIVAL_LEAD = 0.05;
const HOLD_LEAD = 0.45;
const DEFAULT_HOLD = 3.2;
const DEFAULT_FADE_IN = 0.55;
const DEFAULT_FADE_OUT = 0.5;

interface ResolvedHighlightFade {
  in: number;
  out: number;
}

function resolveHighlightFade(fade: GeologyHighlightFade | undefined): ResolvedHighlightFade {
  return { in: fade?.in ?? DEFAULT_FADE_IN, out: fade?.out ?? DEFAULT_FADE_OUT };
}

function windowWeight(
  time: number,
  window: { start: number; end: number },
  duration: number,
  fade: ResolvedHighlightFade,
): number {
  if (time < window.start || time > window.end) {
    return 0;
  }
  return fadeWindow(time, {
    inAt: window.start,
    inDuration: fade.in,
    outAt: window.end >= duration ? Infinity : window.end - fade.out,
    outDuration: fade.out,
    ease: FADE_EASE,
  });
}

function isGroundLabelArray(input: GeologyLabelsInput<string>): input is readonly GroundLabel[] {
  return Array.isArray(input);
}

function normalizeLabels<K extends string>(
  input: GeologyLabelsInput<K> | undefined,
): readonly GroundLabel[] | undefined {
  if (input === undefined) {
    return undefined;
  }
  if (isGroundLabelArray(input)) {
    return input;
  }
  const rows = input as {
    places?: readonly GroundPlaceInput[];
    peaks?: readonly PeakLabelInput<K>[];
  };
  return [
    ...(rows.places === undefined ? [] : placeLabels(rows.places)),
    ...(rows.peaks === undefined ? [] : peakLabels(rows.peaks)),
  ];
}

function isFiniteLonLat(value: unknown): value is LonLat {
  return (
    Array.isArray(value) &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

function availableLabelNames(labels: readonly GroundLabel[] | undefined): string {
  const names = [...new Set((labels ?? []).map((label) => label.name))];
  return names.join(', ') || 'none';
}

function resolveAround(
  target: GeologyTarget,
  labels: readonly GroundLabel[] | undefined,
): LonLat | undefined {
  const around = target.around;
  if (around === undefined) {
    return undefined;
  }
  if (typeof around === 'string') {
    const label = labels?.find((candidate) => candidate.name === around);
    if (!label) {
      throw new Error(
        `Geology target "${target.key}" references unknown label "${around}" (available labels: ${availableLabelNames(labels)})`,
      );
    }
    return label.at;
  }
  if (isFiniteLonLat(around)) {
    return [around[0], around[1]];
  }
  if (Array.isArray(around)) {
    throw new Error(
      `Geology target "${target.key}" around location must be a finite [lon, lat] pair, got [${String(around[0])}, ${String(around[1])}]`,
    );
  }
  const at = around.at;
  if (!isFiniteLonLat(at)) {
    throw new Error(
      `Geology target "${target.key}" around label "${around.name}" must have a finite [lon, lat] location`,
    );
  }
  return [at[0], at[1]];
}

function selectorLegend<C extends string>(select: GeologySelector<C>): C | undefined {
  if (typeof select === 'string') {
    return select;
  }
  if (typeof select === 'function') {
    return undefined;
  }
  return select.category;
}

function resolveLegend<C extends string>(
  target: Pick<GeologyTarget<C>, 'key' | 'legend' | 'select'>,
  categories: Record<C, GeologyCategory>,
): string | undefined {
  const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(categories, key);
  if (target.legend !== undefined) {
    if (!has(target.legend)) {
      const available = Object.keys(categories).join(', ') || 'none';
      throw new Error(
        `Geology target "${target.key}" legend "${target.legend}" is not a category (available: ${available})`,
      );
    }
    return target.legend;
  }
  const candidate = selectorLegend(target.select);
  return candidate !== undefined && has(candidate) ? candidate : undefined;
}

function validateLabelGroups(
  labels: readonly GroundLabel[] | undefined,
  targets: readonly ResolvedGeologyTarget[],
): void {
  if (!labels || labels.length === 0) {
    return;
  }
  const keys = new Set(targets.map((target) => target.key));
  for (const label of labels) {
    if (label.group !== undefined && !keys.has(label.group)) {
      const available = [...keys].join(', ') || 'none';
      throw new Error(
        `Geology label "${label.name}" references unknown group "${label.group}" (targets: ${available})`,
      );
    }
  }
}

function resolveStarts(
  targets: readonly Pick<GeologyTarget, 'key' | 'at'>[],
  markers: MarkerSource,
): number[] {
  const starts = targets.map((target) => {
    const ref = target.at === undefined ? target.key : target.at;
    return resolveMarkerTime(ref, markers, `geologyStory() target "${target.key}"`);
  });
  if (starts[0]! < 0) {
    throw new Error(
      `Geology target "${targets[0]!.key}" start time must be >= 0, got ${starts[0]}s`,
    );
  }
  for (let index = 1; index < starts.length; index++) {
    if (starts[index]! <= starts[index - 1]!) {
      throw new Error(
        `Geology target "${targets[index]!.key}" starts at ${starts[index]}s, which is not after target "${targets[index - 1]!.key}" (${starts[index - 1]}s)`,
      );
    }
  }
  return starts;
}

function resolveStoryDuration(
  duration: DurationRef,
  markers: MarkerSource,
  lastKey: string,
  lastStart: number,
): number {
  const value = resolveDuration(duration, markers, 'geologyStory()');
  if (value <= lastStart) {
    throw new Error(
      `Geology duration ${value}s must be after the last target "${lastKey}" (starts at ${lastStart}s)`,
    );
  }
  return value;
}

function validateTargetRadius(target: GeologyTarget): void {
  if (target.radiusKm === undefined) {
    return;
  }
  if (!Number.isFinite(target.radiusKm) || target.radiusKm <= 0) {
    throw new Error(
      `Geology target "${target.key}" radiusKm must be a positive finite number, got ${String(target.radiusKm)}`,
    );
  }
}

function targetRegion<C extends string>(
  target: GeologyTarget<C>,
  classify: GeologyOptions['category'],
  data: GeoJSON,
  labels: readonly GroundLabel[] | undefined,
) {
  const around = resolveAround(target, labels);
  const region = geologyRegion(data, {
    select: target.select,
    classify,
    around,
    radiusKm: target.radiusKm,
  });
  if (!region) {
    throw new Error(`Geology target "${target.key}" matched no features`);
  }
  return region;
}

function resolveTarget<C extends string, K extends string, M extends MarkerSource>({
  rawTarget,
  index,
  options,
  data,
  labels,
  starts,
  duration,
}: {
  rawTarget: GeologyTarget<C, K, MarkerName<M>>;
  index: number;
  options: GeologyStoryOptions<C, K, M>;
  data: GeoJSON;
  labels: readonly GroundLabel[] | undefined;
  starts: readonly number[];
  duration: number;
}): ResolvedGeologyTarget {
  const target = { ...options.camera, ...rawTarget } as GeologyTarget;
  validateTargetRadius(target);
  const region = targetRegion(target, options.classify, data, labels);
  return {
    key: target.key,
    start: starts[index]!,
    end: index + 1 < starts.length ? starts[index + 1]! : duration,
    bounds: region.bounds,
    center: region.center,
    where: geologyWhere(target.select, options.classify),
    legend: resolveLegend(
      target as Pick<GeologyTarget<C>, 'key' | 'legend' | 'select'>,
      options.categories,
    ),
    target,
  };
}

function resolveStoryTargets<C extends string, K extends string, M extends MarkerSource>(
  options: GeologyStoryOptions<C, K, M>,
  data: GeoJSON,
  markers: MarkerSource,
  labels: readonly GroundLabel[] | undefined,
): { targets: ResolvedGeologyTarget[]; duration: number } {
  if (options.targets.length === 0) {
    throw new Error('geologyStory() needs at least one target');
  }
  const seen = new Set<string>();
  for (const target of options.targets) {
    if (seen.has(target.key)) {
      throw new Error(`Geology target key "${target.key}" is duplicated`);
    }
    seen.add(target.key);
  }
  const starts = resolveStarts(options.targets, markers);
  const last = options.targets[options.targets.length - 1]!;
  const lastStart = starts[starts.length - 1]!;
  const duration =
    options.duration === undefined
      ? lastStart + DEFAULT_HOLD
      : resolveStoryDuration(options.duration, markers, last.key, lastStart);
  const targets = options.targets.map((rawTarget, index) =>
    resolveTarget({ rawTarget, index, options, data, labels, starts, duration }),
  );
  return { targets, duration };
}

function fitView(bounds: LonLatBounds, viewport: Size, fit: Camera3DFitOptions): Camera3D {
  return fitCamera3DBounds(bounds, viewport, fit);
}

function arrivalKey(target: ResolvedGeologyTarget, viewport: Size, first: boolean): Camera3DKey {
  const { pitch, heading, padding } = target.target;
  const at = first ? Math.max(0, target.start - ARRIVAL_LEAD) : target.start + ARRIVAL_LEAD;
  return [
    at,
    fitView(target.bounds, viewport, {
      pitch: pitch ?? 55,
      heading: heading ?? 0,
      padding: padding ?? 0.1,
    }),
  ];
}

function holdKey(
  target: ResolvedGeologyTarget,
  viewport: Size,
  last: boolean,
  duration: number,
): Camera3DKey {
  const pitch = target.target.pitch ?? 55;
  const endPitch = target.target.endPitch ?? (last ? pitch - 6 : pitch + 1);
  const heading = (target.target.heading ?? 0) + (target.target.orbit ?? 18);
  const at = last ? duration : target.end - HOLD_LEAD;
  return [
    at,
    fitView(target.bounds, viewport, {
      pitch: endPitch,
      heading,
      padding: target.target.padding ?? 0.1,
    }),
  ];
}

function overviewKey(overview: GeologyOverview, viewport: Size, bounds: LonLatBounds): Camera3DKey {
  return [
    0,
    fitView(bounds, viewport, {
      pitch: overview.pitch ?? 32,
      heading: overview.heading ?? -45,
      padding: overview.padding ?? 0.1,
    }),
  ];
}

function buildCameraKeys<C extends string, K extends string, M extends MarkerSource>(
  targets: ResolvedGeologyTarget[],
  options: GeologyStoryOptions<C, K, M>,
  duration: number,
  bounds: { extent?: LonLatBounds; overview?: LonLatBounds },
): Camera3DKey[] {
  const viewport = options.viewport ?? DEFAULT_VIEWPORT;
  const overview = options.overview ?? {};
  const first = targets[0]!;
  const keys: Camera3DKey[] = targets.flatMap((target, index) => [
    arrivalKey(target, viewport, index === 0),
    holdKey(target, viewport, index === targets.length - 1, duration),
  ]);
  if (
    bounds.overview !== undefined ||
    options.extent !== undefined ||
    first.start - ARRIVAL_LEAD > 0
  ) {
    keys.push(overviewKey(overview, viewport, bounds.overview ?? bounds.extent ?? first.bounds));
  }
  return keys.sort((a, b) => timeOfKey(a) - timeOfKey(b));
}

function timeOfKey(key: Camera3DKey): number {
  return Array.isArray(key) ? key[0] : key.at;
}

function highlightFor<C extends string, K extends string, M extends MarkerSource>(
  state: GeologyHighlightState,
  options: GeologyStoryOptions<C, K, M>,
): GeologyHighlight {
  const style = { ...DEFAULT_STYLE, ...options.style, ...state.target.target.style };
  return {
    where: state.target.where,
    dim: 1 - (1 - style.dim) * state.weight,
    stroke: style.stroke,
    lineWidth: style.lineWidth * state.weight,
    glow: style.glow,
    color: style.color,
    lift: style.lift,
  };
}

function activeTargetAt(
  targets: ResolvedGeologyTarget[],
  time: number,
  duration: number,
  fade: ResolvedHighlightFade,
): GeologyHighlightState | undefined {
  for (const target of targets) {
    const weight = windowWeight(time, target, duration, fade);
    if (weight > 0) {
      return { target, weight };
    }
  }
  return undefined;
}

type GeologyPassthrough = Omit<GeologyOptions, 'categories' | 'category' | 'camera' | 'highlight'>;

function geologyPassthrough<C extends string, K extends string, M extends MarkerSource>(
  options: GeologyStoryOptions<C, K, M>,
): GeologyPassthrough {
  const picked: GeologyPassthrough = {};
  if (options.walls !== undefined) {
    picked.walls = options.walls;
  }
  if (options.extrusionScale !== undefined) {
    picked.extrusionScale = options.extrusionScale;
  }
  if (options.alpha !== undefined) {
    picked.alpha = options.alpha;
  }
  if (options.height !== undefined) {
    picked.height = options.height;
  }
  if (options.stroke !== undefined) {
    picked.stroke = options.stroke;
  }
  if (options.lineWidth !== undefined) {
    picked.lineWidth = options.lineWidth;
  }
  if (options.fallbackColor !== undefined) {
    picked.fallbackColor = options.fallbackColor;
  }
  return { ...picked, ...options.geology };
}

interface StoryContext<C extends string, K extends string, M extends MarkerSource> {
  options: GeologyStoryOptions<C, K, M>;
  data: GeoJSON;
  labels: readonly GroundLabel[] | undefined;
  activeAt: (time: number) => GeologyHighlightState | undefined;
}

function mapLayer<C extends string, K extends string, M extends MarkerSource>({
  options,
  data,
  activeAt,
}: StoryContext<C, K, M>): (f: Frame) => void {
  const passthrough = geologyPassthrough(options);
  const background = options.background;
  return (f) => {
    const state = activeAt(f.time);
    const focus = state ? { bounds: state.target.bounds } : undefined;
    f.bokeh({ ...options.bokeh, focus }, (scene) => {
      if (typeof background === 'string') {
        scene.clear(background);
      }
      scene.geology(data, {
        ...passthrough,
        categories: options.categories as Record<string, GeologyCategory>,
        category: options.classify,
        highlight: state ? highlightFor(state, options) : undefined,
      });
    });
  };
}

function labelsLayer<C extends string, K extends string, M extends MarkerSource>({
  options,
  labels,
  activeAt,
}: StoryContext<C, K, M>): (f: Frame) => void {
  return (f) => {
    if (!labels || labels.length === 0) {
      return;
    }
    const state = activeAt(f.time);
    f.groundLabels(labels, {
      ...options.labelStyle,
      active: state?.target.key,
      weight: state?.weight ?? 1,
    });
  };
}

function legendAlpha<R extends string>(
  f: Frame,
  fade: GeologyLegendFade<R> | undefined,
  base: number,
): number {
  if (!fade) {
    return base;
  }
  return base * f.fade(fade.at ?? 0, undefined, fade.duration ?? 0.5);
}

function emphasizedLegend(state: GeologyHighlightState | undefined): string | undefined {
  return state && state.weight > 0.5 ? state.target.legend : undefined;
}

function legendLayer<C extends string, K extends string, M extends MarkerSource>({
  options,
  activeAt,
}: StoryContext<C, K, M>): (f: Frame) => void {
  return (f) => {
    if (options.legend === false) {
      return;
    }
    const { fade: legendFade, ...legend } = options.legend ?? {};
    const state = activeAt(f.time);
    f.geologyLegend(options.categories as Record<string, GeologyCategory>, {
      ...legend,
      highlight: emphasizedLegend(state),
      alpha: legendAlpha(f, legendFade, legend.alpha ?? 1),
    });
  };
}

export function geologyStory<
  C extends string = string,
  const K extends string = string,
  M extends MarkerSource = MarkerSource,
>(options: GeologyStoryOptions<C, K, M>): GeologyStory<M> {
  const markers = options.markers ?? {};
  const labels = normalizeLabels(options.labels);
  const extent =
    options.extent === undefined
      ? undefined
      : validateGeoBounds(options.extent, 'geologyStory() extent');
  const overviewBounds =
    options.overview?.bounds === undefined
      ? undefined
      : validateGeoBounds(options.overview.bounds, 'geologyStory() overview.bounds');
  const data = extent ? clipGeology(options.data, extent) : options.data;
  const { targets, duration } = resolveStoryTargets(options, data, markers, labels);
  validateLabelGroups(labels, targets);
  const fade = resolveHighlightFade(options.highlightFade);
  const activeAt = (time: number) => activeTargetAt(targets, time, duration, fade);
  const viewport = options.viewport ?? DEFAULT_VIEWPORT;
  const context: StoryContext<C, K, M> = { options, data, labels, activeAt };
  const drawMap = mapLayer(context);
  const drawLabels = labelsLayer(context);
  const drawLegend = legendLayer(context);
  return {
    targets,
    duration,
    markers: options.markers,
    viewport,
    attribution: options.attribution,
    camera3d: buildCameraKeys(targets, options, duration, { extent, overview: overviewBounds }),
    layers: [drawMap, drawLabels, drawLegend],
    activeAt,
    drawMap,
    drawLabels,
    drawLegend,
  };
}

function isPlaceRow(row: GroundPlaceInput): row is GroundPlaceRow {
  return Array.isArray(row);
}

function isPeakRow<K extends string>(row: PeakLabelInput<K>): row is PeakLabelRow<K> {
  return Array.isArray(row);
}

function placeRowLabel(row: GroundPlaceRow): GroundLabel {
  const [lon, lat, name, detail, options] = row;
  return {
    at: [lon, lat],
    name,
    kind: 'place',
    ...(detail === undefined ? {} : { detail }),
    ...options,
  };
}

function placeSpecLabel(spec: GroundPlaceSpec): GroundLabel {
  return {
    at: spec.at,
    name: spec.name,
    kind: 'place',
    ...(spec.detail === undefined ? {} : { detail: spec.detail }),
    ...(spec.major === undefined ? {} : { major: spec.major }),
    ...(spec.offset === undefined ? {} : { offset: spec.offset }),
  };
}

export function placeLabels(rows: readonly GroundPlaceInput[]): GroundLabel[] {
  return rows.map((row) => (isPlaceRow(row) ? placeRowLabel(row) : placeSpecLabel(row)));
}

function peakDetail(spec: PeakLabelSpec): string | undefined {
  if (spec.detail !== undefined) {
    return spec.detail;
  }
  const parts: string[] = [];
  if (spec.latin) {
    parts.push(spec.latin);
  }
  if (spec.metres !== undefined) {
    parts.push(`${spec.metres} m`);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

function peakRowLabel<K extends string>(row: PeakLabelRow<K>): GroundLabel {
  const [lon, lat, name, latinName, metres, options] = row;
  return {
    at: [lon, lat],
    name,
    detail: `${latinName} · ${metres} m`,
    kind: 'peak',
    ...options,
  };
}

function peakSpecLabel<K extends string>(spec: PeakLabelSpec<K>): GroundLabel {
  const detail = peakDetail(spec);
  return {
    at: spec.at,
    name: spec.name,
    kind: 'peak',
    ...(detail === undefined ? {} : { detail }),
    ...(spec.group === undefined ? {} : { group: spec.group }),
    ...(spec.primary === undefined ? {} : { primary: spec.primary }),
    ...(spec.major === undefined ? {} : { major: spec.major }),
    ...(spec.offset === undefined ? {} : { offset: spec.offset }),
  };
}

export function peakLabels<K extends string = string>(
  rows: readonly PeakLabelInput<K>[],
): GroundLabel[] {
  return rows.map((row) => (isPeakRow(row) ? peakRowLabel(row) : peakSpecLabel(row)));
}

export interface GeologyVideoOptions<M extends MarkerSource = MarkerSource> {
  name?: string;
  theme?: ThemeOverrides;
  width?: number;
  height?: number;
  fps?: number;
  audio?: string;
  attribution?: AttributionItem | readonly AttributionItem[] | false;
  duration?: DurationRef<MarkerName<M>>;
  markers?: M;
  underlays?: SceneLayer;
  overlays?: SceneLayer;
  render?: SceneLayer;
}

function frameSizeError(width: number, height: number, viewport: Size): Error {
  return new Error(
    `geologyVideo() ${width}×${height} does not match the story viewport ${viewport.width}×${viewport.height}; pass the same viewport to geologyStory() or omit width/height`,
  );
}

function definedSize(width: number | undefined, height: number | undefined): Partial<Size> {
  const size: Partial<Size> = {};
  if (width !== undefined) {
    size.width = width;
  }
  if (height !== undefined) {
    size.height = height;
  }
  return size;
}

function resolveSize<M extends MarkerSource>(
  story: GeologyStory<M>,
  options: GeologyVideoOptions<M>,
): Partial<Size> {
  const viewport = story.viewport;
  if (!viewport) {
    return definedSize(options.width, options.height);
  }
  const width = options.width ?? viewport.width;
  const height = options.height ?? viewport.height;
  if (width !== viewport.width || height !== viewport.height) {
    throw frameSizeError(width, height, viewport);
  }
  return { width, height };
}

function resolveVideoFrame<M extends MarkerSource>(
  story: GeologyStory<M>,
  options: GeologyVideoOptions<M>,
): Pick<VideoOptions, 'width' | 'height' | 'fps'> {
  const { width, height } = resolveSize(story, options);
  return {
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    ...(options.fps === undefined ? {} : { fps: options.fps }),
  };
}

function renderStack<M extends MarkerSource>(
  story: GeologyStory<M>,
  options: GeologyVideoOptions<M>,
): SceneLayer {
  if (options.render !== undefined) {
    return options.render;
  }
  const storyLayers = Array.isArray(story.layers)
    ? story.layers
    : [story.drawMap, story.drawLabels, story.drawLegend];
  return [options.underlays, ...storyLayers, options.overlays].filter(
    (layer): layer is SceneLayer => layer !== undefined,
  );
}

function resolveVideoDuration<M extends MarkerSource>(
  story: GeologyStory<M>,
  options: GeologyVideoOptions<M>,
  markers: M | undefined,
): number {
  if (options.duration !== undefined) {
    return resolveDuration(options.duration, markers, 'geologyVideo()');
  }
  if (story.duration === undefined) {
    throw new Error(
      'geologyVideo() needs a duration: set it on geologyStory() or pass it to geologyVideo()',
    );
  }
  return story.duration;
}

function attributionOption<M extends MarkerSource>(
  story: GeologyStory<M>,
  options: GeologyVideoOptions<M>,
): Partial<Pick<VideoOptions<M>, 'attribution'>> {
  const value = options.attribution ?? story.attribution;
  if (value === undefined) {
    return {};
  }
  return { attribution: value as unknown as VideoOptions<M>['attribution'] };
}

function optionalVideoFields<M extends MarkerSource>(
  options: GeologyVideoOptions<M>,
): Pick<VideoOptions<M>, 'name' | 'theme' | 'audio'> {
  const fields: Pick<VideoOptions<M>, 'name' | 'theme' | 'audio'> = {};
  if (options.name !== undefined) {
    fields.name = options.name;
  }
  if (options.theme !== undefined) {
    fields.theme = options.theme;
  }
  if (options.audio !== undefined) {
    fields.audio = options.audio;
  }
  return fields;
}

function geologyAuditDiagnostics(story: GeologyStory, context: AuditContext): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const target of story.targets) {
    if (target.start > context.duration + 1e-6) {
      diagnostics.push({
        severity: 'warning',
        kind: 'geology-target-out-of-range',
        subject: target.key,
        video: context.name,
        time: target.start,
        message: `Geology target "${target.key}" starts at ${target.start.toFixed(2)}s, after the video duration (${context.duration}s); it never appears.`,
        hint: 'Move the target marker earlier or raise duration.',
      });
    } else if (target.end > context.duration + 1e-6) {
      diagnostics.push({
        severity: 'warning',
        kind: 'geology-target-out-of-range',
        subject: target.key,
        video: context.name,
        time: target.end,
        message: `Geology target "${target.key}" holds until ${target.end.toFixed(2)}s, after the video duration (${context.duration}s).`,
        hint: `Raise duration to at least ${(target.end + 0.2).toFixed(2)}s or move the marker earlier.`,
      });
    }
  }
  return diagnostics;
}

export function geologyVideo<M extends MarkerSource = MarkerSource>(
  story: GeologyStory<M>,
  options: GeologyVideoOptions<M> = {},
): VideoSpec<M> {
  const markers = options.markers ?? story.markers;
  const spec: VideoOptions<M> = {
    duration: resolveVideoDuration(story, options, markers),
    markers,
    camera3d: story.camera3d,
    render: renderStack(story, options),
    ...resolveVideoFrame(story, options),
    ...attributionOption(story, options),
    ...optionalVideoFields(options),
  };
  const result = video(spec as unknown as VideoOptions) as unknown as VideoSpec<M>;
  registerVideoAudit(result, (context) => geologyAuditDiagnostics(story, context));
  return result;
}
