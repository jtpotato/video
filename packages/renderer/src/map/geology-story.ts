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

/** Highlight styling applied while a geology target is active. */
interface GeologyHighlightStyle {
  /** Opacity of non-highlighted features at full weight (default 0.35). */
  dim: number;
  /** Outline color for highlighted features (default `'#ffffff'`). */
  stroke: string;
  /** Outline width in screen pixels at full weight (default 3). */
  lineWidth: number;
  /** Soft glow color for highlighted top faces (default `'rgba(255, 255, 255, 0.9)'`). */
  glow: string;
  /** Fill color override for highlighted features. */
  color?: string;
  /** Extra extrusion in metres for highlighted features. */
  lift?: number;
}

/** Highlight fade timing for target windows, in seconds. */
export interface GeologyHighlightFade {
  /** Fade-in duration when a target starts (default 0.55). */
  in?: number;
  /** Fade-out duration before the next target starts (default 0.5). */
  out?: number;
}

/** Legend fade-in timing, in seconds or marker refs. */
export interface GeologyLegendFade<R extends string = string> {
  /** Start time in seconds, a marker name, or a `[name, offset]` ref (default 0). */
  at?: TimeRef<R>;
  /** Fade-in duration in seconds (default 0.5). */
  duration?: number;
}

/** One highlighted rock region in a `geologyStory()`. */
export interface GeologyTarget<
  C extends string = string,
  K extends string = string,
  R extends string = string,
> {
  /** Stable key: default `at` marker name, label `group` emphasis, and diagnostics. */
  key: K;
  /** Start time in seconds, a marker name, or a `[name, offset]` ref (default: `key`). */
  at?: TimeRef<R>;
  /** Selector for the highlighted features (category key, predicate, or selector object). */
  select: GeologySelector<C>;
  /** Frame the selection around a `[lon, lat]`, a label name from `labels`, or a label object. */
  around?: LonLat | string | GroundLabel;
  /** Radius in kilometres around `around` (default 10). */
  radiusKm?: number;
  /**
   * Legend entry emphasized while active. Must be a key in `categories`. Defaults to the
   * category key for string or `{ category }` selectors; set explicitly for predicates.
   */
  legend?: C;
  /** Camera tilt while framed in degrees (default 55). */
  pitch?: number;
  /** Camera heading on arrival in degrees clockwise from north (default 0). */
  heading?: number;
  /** Heading change during the hold in degrees (default 18). */
  orbit?: number;
  /** Pitch at the end of the hold (default `pitch + 1`, or `pitch - 6` for the last). */
  endPitch?: number;
  /** Viewport padding when framing the target's bounds (default 0.1). */
  padding?: number;
  /** Per-target highlight style overrides. */
  style?: Partial<GeologyHighlightStyle>;
}

/** Intro camera framing shown before the first target. */
export interface GeologyOverview {
  /** Bounds to frame (defaults to `extent`, then the first target's bounds). */
  bounds?: GeoBounds;
  /** Camera tilt in degrees (default 32). */
  pitch?: number;
  /** Camera heading in degrees (default -45). */
  heading?: number;
  /** Viewport padding (default 0.1). */
  padding?: number;
}

/** Story-level camera defaults merged under each target's own framing fields. */
export type GeologyCameraDefaults = Partial<
  Pick<GeologyTarget, 'pitch' | 'heading' | 'orbit' | 'endPitch' | 'padding'>
>;

/** Object row for `placeLabels()` / `labels.places`; tuple rows remain shorthand. */
export interface GroundPlaceSpec {
  /** Location `[lon, lat]` in degrees. */
  at: LonLat;
  /** Primary name shown on the map. */
  name: string;
  /** Secondary line, e.g. romanization. */
  detail?: string;
  /** Show only in the overview and while its group is active (default true). */
  major?: boolean;
  /** Label offset in target-plane pixels, scaled with camera distance. */
  offset?: Vec2;
}

/** Object row for `peakLabels()` / `labels.peaks`; tuple rows remain shorthand. */
export interface PeakLabelSpec<K extends string = string> {
  /** Location `[lon, lat]` in degrees. */
  at: LonLat;
  /** Primary name shown on the map. */
  name: string;
  /** Romanized name; combined with `metres` into `"<latin> · <metres> m"`. */
  latin?: string;
  /** Elevation in metres. */
  metres?: number;
  /** Explicit detail line; overrides `latin`/`metres` formatting. */
  detail?: string;
  /** Highlight group key; must match a target `key`. */
  group?: NoInfer<K>;
  /** Draw the large plate card while the group is active. */
  primary?: boolean;
  /** Show a minor label outside the overview and outside its highlight group (default true). */
  major?: boolean;
  /** Label offset in target-plane pixels, scaled with camera distance. */
  offset?: Vec2;
}

/** Tuple row for `placeLabels()`: `[lon, lat, name, detail?, options?]`. */
export type GroundPlaceRow = readonly [
  lon: number,
  lat: number,
  name: string,
  detail?: string,
  options?: { major?: boolean; offset?: Vec2 },
];

/** Tuple row for `peakLabels()`: `[lon, lat, name, latinName, metres, options?]`. */
export type PeakLabelRow<K extends string = string> = readonly [
  lon: number,
  lat: number,
  name: string,
  latinName: string,
  metres: number,
  options?: { group?: NoInfer<K>; primary?: boolean; major?: boolean; offset?: Vec2 },
];

/** A place label row: object spec or tuple shorthand. */
export type GroundPlaceInput = GroundPlaceSpec | GroundPlaceRow;
/** A peak label row: object spec or tuple shorthand. */
export type PeakLabelInput<K extends string = string> = PeakLabelSpec<K> | PeakLabelRow<K>;

/**
 * Alias of `GroundPlaceSpec`.
 *
 * @deprecated Use `GroundPlaceSpec`.
 */
export type PlaceLabelSpec = GroundPlaceSpec;
/**
 * Alias of `GroundPlaceRow`.
 *
 * @deprecated Use `GroundPlaceRow`.
 */
export type PlaceLabelRow = GroundPlaceRow;
/**
 * Alias of `GroundPlaceInput`.
 *
 * @deprecated Use `GroundPlaceInput`.
 */
export type PlaceLabelInput = GroundPlaceInput;

/** Labels accepted by `geologyStory()`: `GroundLabel` objects or compact place/peak rows. */
export type GeologyLabelsInput<K extends string = string> =
  | readonly GroundLabel[]
  | {
      /** Town labels, as rows for `placeLabels()`. */
      places?: readonly GroundPlaceInput[];
      /** Peak labels, as rows for `peakLabels()`. */
      peaks?: readonly PeakLabelInput<K>[];
    };

/** Options for `geologyStory()`. */
export interface GeologyStoryOptions<
  C extends string = string,
  K extends string = string,
  M extends MarkerSource = MarkerSource,
> extends Pick<
  GeologyOptions,
  'walls' | 'extrusionScale' | 'alpha' | 'height' | 'stroke' | 'lineWidth' | 'fallbackColor'
> {
  /** Lithology polygons. */
  data: GeoJSON;
  /** Category definitions keyed by the classifier's output. */
  categories: Record<C, GeologyCategory>;
  /** Feature classifier (default category property lookup). */
  classify?: GeologyOptions['category'];
  /** Clip features to this geographic extent before drawing and measuring. */
  extent?: GeoBounds;
  /** Highlighted targets in story order; `key` values must be unique. */
  targets: readonly GeologyTarget<C, K, MarkerName<M>>[];
  /** Timeline markers (`timeline()` result or plain map) used for `at`/`duration`/fade refs. */
  markers?: M;
  /**
   * Total scene duration in seconds, marker name, `[markerName, tail]`, or `cues.end(tail)`.
   * Default: last target start + 3.2 s. Stored numerically on the story.
   */
  duration?: DurationRef<MarkerName<M>>;
  /** Viewport the camera framing is fitted to (default 1920×1080). */
  viewport?: Size;
  /** Highlight fade timing (default `{ in: 0.55, out: 0.5 }`, eased with `FADE_EASE`). */
  highlightFade?: GeologyHighlightFade;
  /** Default camera framing merged under every target (target fields win). */
  camera?: GeologyCameraDefaults;
  /** Intro camera framing shown before the first target. */
  overview?: GeologyOverview;
  /** Default highlight style for every target. */
  style?: Partial<GeologyHighlightStyle>;
  /** Bokeh options; focus is derived from the active target's bounds automatically. */
  bokeh?: Omit<BokehOptions, 'focus' | 'camera'>;
  /**
   * Ground labels: `GroundLabel` objects, or compact `{ places, peaks }` rows (object rows
   * or tuple shorthand). Every label `group` must match a target `key`.
   */
  labels?: GeologyLabelsInput<K>;
  /** Label style overrides (active group and weight come from the active target). */
  labelStyle?: GroundLabelsOptions;
  /** Legend options (with named `fade` timing), or `false` to skip the legend. */
  legend?: (GeologyLegendOptions & { fade?: GeologyLegendFade<MarkerName<M>> }) | false;
  /**
   * Data attribution rendered on the video: a loaded source or explicit entries.
   * `false` disables credits for this story/video (passed through to `video()`).
   */
  attribution?: AttributionItem | readonly AttributionItem[] | false;
  /**
   * Fill drawn behind the geology inside the bokeh pass; `false` (default) keeps the frame
   * background or layers underneath, so the story composes over a basemap or scene window.
   * Pass `theme.background` for the old self-contained clear.
   */
  background?: string | false;
  /** Pass-throughs to `scene.geology()` for walls, extrusion, opacity, height, and outlines. */
  geology?: Omit<GeologyOptions, 'categories' | 'category' | 'camera' | 'highlight'>;
}

/** A target with its bounds and highlight window derived from the data. */
export interface ResolvedGeologyTarget {
  /** Target key. */
  key: string;
  /** Highlight window start in seconds. */
  start: number;
  /** Highlight window end in seconds. */
  end: number;
  /** Geographic bounds of the selected features. */
  bounds: LonLatBounds;
  /** Bounds center `[lon, lat]`. */
  center: LonLat;
  /** Predicate matching the selected features. */
  where: (feature: GeoJSONFeature) => boolean;
  /** Legend entry emphasized while active. */
  legend?: string;
  /** Original declaration. */
  target: GeologyTarget;
}

/** Active highlight at a moment: which target is up and how strongly (0..1). */
interface GeologyHighlightState {
  /** Active target with derived bounds. */
  target: ResolvedGeologyTarget;
  /** Fade weight in 0..1. */
  weight: number;
}

/** Declarative geology story returned by `geologyStory()`. */
export interface GeologyStory<M extends MarkerSource = MarkerSource> {
  /** Resolved targets with derived bounds and centers. */
  targets: ResolvedGeologyTarget[];
  /** Resolved story duration in seconds (always numeric); inherited by `geologyVideo()`. */
  duration: number;
  /** Timeline markers used to resolve target times; inherited by `geologyVideo()`. */
  markers?: M;
  /** Viewport the camera framing was fitted to; inherited as video width/height. */
  viewport: Size;
  /** Data attribution carried to `geologyVideo()` when omitted there. */
  attribution?: AttributionItem | readonly AttributionItem[] | false;
  /** Resolved numeric 3D camera keys (timed keys are resolved by `geologyStory()`). */
  camera3d: Camera3DKey[];
  /** Default render stack `[drawMap, drawLabels, drawLegend]`. */
  layers: Draw[];
  /** Active target and fade weight at `time` (undefined before the first target). */
  activeAt(time: number): GeologyHighlightState | undefined;
  /** Layer: bokeh-focused, highlighted geology map. */
  drawMap(f: Frame): void;
  /** Layer: ground labels with active group emphasis. */
  drawLabels(f: Frame): void;
  /** Layer: legend with the active target's entry emphasized. */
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

/**
 * Build a declarative geology story: declare categories, highlighted targets (by
 * category or predicate), and optional labels; the library derives each target's
 * bounds and center from the data, fits the 3D camera to them, schedules the
 * highlight fades, focuses bokeh on the active target's geometry automatically, and
 * emphasizes the active legend entry.
 *
 * Target `at` defaults to the target `key` (a marker name). Target `legend` keys must
 * exist in `categories`; predicate selectors need an explicit `legend` to emphasize a
 * legend entry. Label `group` keys must match target `key`s. The resolved numeric
 * `duration`, `markers`, `viewport`, `camera3d`, and `attribution` are stored on the
 * returned story so `geologyVideo()` can inherit them.
 *
 * @param options Data, categories, targets, labels, legend, and styling.
 *
 * @example
 * const cues = timeline({ granite: 1.8, gneiss: 6.4 });
 * const story = geologyStory({
 *   ...kigamStoryData(geology),
 *   markers: cues,
 *   duration: cues.end(3.2),
 *   targets: [
 *     { key: 'granite', select: 'Jbgr', pitch: 55, heading: -44 },
 *     { key: 'gneiss', select: 'gneiss', pitch: 50, heading: 4 },
 *   ],
 *   labels: {
 *     places: [{ at: [126.978, 37.566], name: '서울', detail: 'Seoul' }],
 *   },
 * });
 */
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

/**
 * Build place ground labels from object rows or compact tuple rows.
 *
 * @param rows `GroundPlaceSpec` objects or `[lon, lat, name, detail?, options?]` tuples.
 */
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

/**
 * Build peak ground labels from object rows or compact tuple rows; the default detail
 * line is formatted as `"<latin> · <metres> m"` (or `detail` when given).
 *
 * @param rows `PeakLabelSpec` objects or `[lon, lat, name, latinName, metres, options?]` tuples.
 */
export function peakLabels<K extends string = string>(
  rows: readonly PeakLabelInput<K>[],
): GroundLabel[] {
  return rows.map((row) => (isPeakRow(row) ? peakRowLabel(row) : peakSpecLabel(row)));
}

/** Video options for `geologyVideo()`: the story supplies the camera and layers. */
export interface GeologyVideoOptions<M extends MarkerSource = MarkerSource> {
  /** Video name used for output filenames and error messages. */
  name?: string;
  /** Extra theme overrides (merged by `video()`). */
  theme?: ThemeOverrides;
  /** Canvas width in pixels; must match the story viewport. */
  width?: number;
  /** Canvas height in pixels; must match the story viewport. */
  height?: number;
  /** Frames per second (default 60). */
  fps?: number;
  /** Audio file path relative to the video project directory. */
  audio?: string;
  /** Credit entries or loaded data sources; `false` disables credits. */
  attribution?: AttributionItem | readonly AttributionItem[] | false;
  /** Scene duration in seconds, marker ref, or `cues.end(tail)`; defaults to story duration. */
  duration?: DurationRef<MarkerName<M>>;
  /** Timeline markers; default to the story markers. */
  markers?: M;
  /** Layers drawn before the story's map, labels, and legend (e.g. a backdrop). */
  underlays?: SceneLayer;
  /** Layers drawn after the story's map, labels, and legend (e.g. titles, callouts). */
  overlays?: SceneLayer;
  /** Full render stack replacing `[...underlays, ...story.layers, ...overlays]`. */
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

/**
 * Wrap a geology story in a `VideoSpec`: sets the story's 3D camera and draws the map,
 * labels, and legend in order (or a custom `render` stack). Duration, markers, viewport
 * size, and attribution are inherited from the story unless overridden here; passing
 * `attribution: false` disables credits. `width`/`height` must match the viewport the
 * story was framed for (set `viewport` on `geologyStory()` to render at a different size).
 *
 * @param story Story returned by `geologyStory()`.
 * @param options Video name, theme, attribution, duration/marker overrides, audio,
 *   underlays/overlays/render composition, width, height, and fps.
 *
 * @example
 * ```ts
 * export default geologyVideo(story, {
 *   name: 'geology',
 *   theme,
 *   overlays: (f) => f.text('Seoul bedrock', 90, 110, 64),
 * });
 * ```
 */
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
