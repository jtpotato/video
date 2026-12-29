/** @layout Declarative geology story: highlighted units, auto framing, bokeh, labels, legend */

import type { Size } from '../core/camera.ts';
import {
  type Camera3D,
  type Camera3DFitOptions,
  type Camera3DTimedKey,
  fitCamera3DBounds,
} from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import { resolveMarkerTime } from '../core/timeline.ts';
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
import type { LonLat, LonLatBounds } from './projection.ts';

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

/** One highlighted rock region in a `geologyStory()`. */
export interface GeologyTarget {
  /** Key used for label groups and lookups. */
  key: string;
  /** Start time in seconds or a timeline marker name. */
  at: number | string;
  /** Selector for the highlighted features (category key, predicate, or selector object). */
  select: GeologySelector;
  /**
   * Frame the selection around this place: a label name from `labels` or a `[lon, lat]`
   * location. Use it to pick one pluton of a unit that crops out in several places.
   */
  around?: LonLat | string;
  /** Radius in kilometres around `around` (default 10). */
  radiusKm?: number;
  /**
   * Legend entry emphasized while active. Must be a key in `categories`. Defaults to the
   * category key for string or `{ category }` selectors; set it explicitly for predicate
   * selectors.
   */
  legend?: string;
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
interface GeologyOverview {
  /** Bounds to frame (defaults to the story `extent`, then the first target's bounds). */
  bounds?: LonLatBounds;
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

/** Labels accepted by `geologyStory()`: `GroundLabel` objects or compact place/peak rows. */
export type GeologyLabelsInput =
  | readonly GroundLabel[]
  | {
      /** Town labels, as rows for `placeLabels()`. */
      places?: readonly PlaceLabelRow[];
      /** Peak labels, as rows for `peakLabels()`. */
      peaks?: readonly PeakLabelRow[];
    };

/** Options for `geologyStory()`. */
export interface GeologyStoryOptions {
  /** Lithology polygons. */
  data: GeoJSON;
  /** Category definitions keyed by the classifier's output. */
  categories: Record<string, GeologyCategory>;
  /** Feature classifier (default category property lookup). */
  classify?: GeologyOptions['category'];
  /** Clip features to this geographic extent before drawing and measuring. */
  extent?: LonLatBounds;
  /** Highlighted targets in story order. */
  targets: GeologyTarget[];
  /**
   * Timeline markers used to resolve marker names in each target's `at`; stored on the
   * story and inherited by `geologyVideo()` when omitted there.
   */
  markers?: Record<string, number>;
  /**
   * Total scene duration in seconds; the last target holds until then. Stored on the
   * story and inherited by `geologyVideo()` when omitted there.
   */
  duration?: number;
  /** Viewport the camera framing is fitted to (default 1920×1080). */
  viewport?: Size;
  /** Fade-in and fade-out lengths for each highlight in seconds (default `[0.55, 0.5]`). */
  fade?: [number, number];
  /** Default camera framing merged under every target (target fields win). */
  camera?: GeologyCameraDefaults;
  /** Intro camera framing shown before the first target. */
  overview?: GeologyOverview;
  /** Default highlight style for every target. */
  style?: Partial<GeologyHighlightStyle>;
  /** Bokeh options; focus is derived from the active target's bounds automatically. */
  bokeh?: Omit<BokehOptions, 'focus' | 'camera'>;
  /**
   * Ground labels (towns and peaks): `GroundLabel` objects or compact
   * `{ places, peaks }` rows. Every label `group` must match a target `key`.
   */
  labels?: GeologyLabelsInput;
  /** Label style overrides (active group and weight come from the active target). */
  labelStyle?: GroundLabelsOptions;
  /** Legend options (with optional `fade`), or `false` to skip the legend. */
  legend?: (GeologyLegendOptions & { fade?: [start: number, duration?: number] }) | false;
  /**
   * Data attribution rendered on the video: a loaded source carrying `attribution`
   * (e.g. `geology` from `loadGeology()`) or explicit entries. Stored on the story and
   * inherited by `geologyVideo()` when omitted there.
   */
  attribution?: AttributionItem | readonly AttributionItem[];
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
export interface GeologyStory {
  /** Resolved targets with derived bounds and centers. */
  targets: ResolvedGeologyTarget[];
  /** Resolved story duration in seconds; inherited by `geologyVideo()` when omitted. */
  duration?: number;
  /** Timeline markers used to resolve target times; inherited by `geologyVideo()`. */
  markers?: Record<string, number>;
  /** Viewport the camera framing was fitted to; inherited as video width/height. */
  viewport?: Size;
  /** Data attribution carried to `geologyVideo()` when omitted there. */
  attribution?: AttributionItem | readonly AttributionItem[];
  /** 3D camera keys framing the overview and each target. */
  camera3d: Camera3DTimedKey[];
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

function smoothstep(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

function windowWeight(
  time: number,
  window: { start: number; end: number },
  duration: number,
  fade: [number, number],
): number {
  if (time < window.start || time > window.end) {
    return 0;
  }
  const [fadeIn, fadeOut] = fade;
  const enter = smoothstep((time - window.start) / Math.max(1e-6, fadeIn));
  const leave =
    window.end >= duration
      ? 1
      : 1 - smoothstep((time - (window.end - fadeOut)) / Math.max(1e-6, fadeOut));
  return Math.min(enter, leave);
}

function normalizeLabels(
  input: GeologyLabelsInput | undefined,
): readonly GroundLabel[] | undefined {
  if (input === undefined) {
    return undefined;
  }
  if (Array.isArray(input)) {
    return input as readonly GroundLabel[];
  }
  const rows = input as Exclude<GeologyLabelsInput, readonly GroundLabel[]>;
  return [
    ...(rows.places === undefined ? [] : placeLabels(rows.places)),
    ...(rows.peaks === undefined ? [] : peakLabels(rows.peaks)),
  ];
}

function resolveAround(
  target: GeologyTarget,
  labels: readonly GroundLabel[] | undefined,
): LonLat | undefined {
  if (target.around === undefined || typeof target.around !== 'string') {
    return target.around;
  }
  const label = labels?.find((candidate) => candidate.name === target.around);
  if (!label) {
    throw new Error(`Geology target "${target.key}" references unknown label "${target.around}"`);
  }
  return label.at;
}

function selectorLegend(select: GeologySelector): string | undefined {
  if (typeof select === 'string') {
    return select;
  }
  if (typeof select === 'function') {
    return undefined;
  }
  return select.category;
}

function hasCategory(categories: Record<string, GeologyCategory>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(categories, key);
}

function resolveLegend(
  target: GeologyTarget,
  categories: Record<string, GeologyCategory>,
): string | undefined {
  if (target.legend !== undefined) {
    if (!hasCategory(categories, target.legend)) {
      const available = Object.keys(categories).join(', ') || 'none';
      throw new Error(
        `Geology target "${target.key}" legend "${target.legend}" is not a category (available: ${available})`,
      );
    }
    return target.legend;
  }
  const candidate = selectorLegend(target.select);
  return candidate !== undefined && hasCategory(categories, candidate) ? candidate : undefined;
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
  targets: readonly GeologyTarget[],
  markers: Record<string, number>,
): number[] {
  const starts = targets.map((target) => resolveMarkerTime(target.at, markers));
  for (let i = 1; i < starts.length; i++) {
    if (starts[i]! <= starts[i - 1]!) {
      throw new Error('geologyStory() targets must be declared in increasing time order');
    }
  }
  return starts;
}

function resolveTargets(
  options: GeologyStoryOptions,
  data: GeoJSON,
  markers: Record<string, number>,
  labels: readonly GroundLabel[] | undefined,
): ResolvedGeologyTarget[] {
  if (options.targets.length === 0) {
    throw new Error('geologyStory() needs at least one target');
  }
  const starts = resolveStarts(options.targets, markers);
  const lastEnd = options.duration ?? starts[starts.length - 1]! + DEFAULT_HOLD;
  return options.targets.map((rawTarget, index) => {
    const target: GeologyTarget = { ...options.camera, ...rawTarget };
    const around = resolveAround(target, labels);
    const region = geologyRegion(data, {
      select: target.select,
      classify: options.classify,
      around,
      radiusKm: target.radiusKm,
    });
    if (!region) {
      throw new Error(`Geology target "${target.key}" matched no features`);
    }
    return {
      key: target.key,
      start: starts[index]!,
      end: index + 1 < starts.length ? starts[index + 1]! : lastEnd,
      bounds: region.bounds,
      center: region.center,
      where: geologyWhere(target.select, options.classify),
      legend: resolveLegend(target, options.categories),
      target,
    };
  });
}

function fitView(bounds: LonLatBounds, viewport: Size, fit: Camera3DFitOptions): Camera3D {
  return fitCamera3DBounds(bounds, viewport, fit);
}

function arrivalKey(
  target: ResolvedGeologyTarget,
  viewport: Size,
  first: boolean,
): Camera3DTimedKey {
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
): Camera3DTimedKey {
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

function overviewKey(
  first: ResolvedGeologyTarget,
  overview: GeologyOverview,
  viewport: Size,
  extent: LonLatBounds | undefined,
): Camera3DTimedKey {
  return [
    0,
    fitView(overview.bounds ?? extent ?? first.bounds, viewport, {
      pitch: overview.pitch ?? 32,
      heading: overview.heading ?? -45,
      padding: overview.padding ?? 0.1,
    }),
  ];
}

function buildCameraKeys(
  targets: ResolvedGeologyTarget[],
  options: GeologyStoryOptions,
  duration: number,
): Camera3DTimedKey[] {
  const viewport = options.viewport ?? DEFAULT_VIEWPORT;
  const overview = options.overview ?? {};
  const first = targets[0]!;
  const keys: Camera3DTimedKey[] = targets.flatMap((target, index) => [
    arrivalKey(target, viewport, index === 0),
    holdKey(target, viewport, index === targets.length - 1, duration),
  ]);
  if (overview.bounds || first.start - ARRIVAL_LEAD > 0) {
    keys.push(overviewKey(first, overview, viewport, options.extent));
  }
  return keys.sort((a, b) => timeOfKey(a) - timeOfKey(b));
}

function timeOfKey(key: Camera3DTimedKey): number {
  return Array.isArray(key) ? (key[0] as number) : (key.at as number);
}

function highlightFor(
  state: GeologyHighlightState,
  options: GeologyStoryOptions,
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
  fade: [number, number],
): GeologyHighlightState | undefined {
  for (const target of targets) {
    const weight = windowWeight(time, target, duration, fade);
    if (weight > 0) {
      return { target, weight };
    }
  }
  return undefined;
}

interface StoryContext {
  options: GeologyStoryOptions;
  data: GeoJSON;
  labels: readonly GroundLabel[] | undefined;
  activeAt: (time: number) => GeologyHighlightState | undefined;
}

function mapLayer({ options, data, activeAt }: StoryContext): (f: Frame) => void {
  return (f) => {
    const state = activeAt(f.time);
    const focus = state ? { bounds: state.target.bounds } : undefined;
    f.bokeh({ ...options.bokeh, focus }, (scene) => {
      scene.clear(scene.theme.background);
      scene.geology(data, {
        categories: options.categories,
        category: options.classify,
        highlight: state ? highlightFor(state, options) : undefined,
      });
    });
  };
}

function labelsLayer({ options, labels, activeAt }: StoryContext): (f: Frame) => void {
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

function legendLayer({ options, activeAt }: StoryContext): (f: Frame) => void {
  return (f) => {
    if (options.legend === false) {
      return;
    }
    const { fade: legendFade, ...legend } = options.legend ?? {};
    const state = activeAt(f.time);
    const emphasized = state && state.weight > 0.5 ? state.target.legend : undefined;
    const base = legend.alpha ?? 1;
    const alpha = legendFade ? base * f.fade(legendFade[0], undefined, legendFade[1]) : base;
    f.geologyLegend(options.categories, { ...legend, highlight: emphasized, alpha });
  };
}

/**
 * Build a declarative geology story: declare categories, highlighted targets (by
 * category or predicate), and optional labels; the library derives each target's
 * bounds and center from the data, fits the 3D camera to them, schedules the
 * highlight fades, focuses bokeh on the active target's geometry automatically, and
 * emphasizes the active legend entry.
 *
 * Target `legend` keys must exist in `categories`; predicate selectors need an
 * explicit `legend` to emphasize a legend entry. Label `group` keys must match target
 * `key`s. The resolved `duration`, `markers`, `viewport`, and `attribution` are stored
 * on the returned story so `geologyVideo()` can inherit them.
 *
 * @param options Data, categories, targets, labels, legend, and styling.
 *
 * @example
 * const cues = timeline({ granite: 1.8, gneiss: 6.4 });
 * const story = geologyStory({
 *   data: geology.lithology,
 *   categories: kigamCategories,
 *   classify: kigamCategory,
 *   markers: cues,
 *   duration: 12,
 *   targets: [
 *     { key: 'granite', at: 'granite', select: 'Jbgr', pitch: 55, heading: -44 },
 *     { key: 'gneiss', at: 'gneiss', select: 'gneiss', pitch: 50, heading: 4 },
 *   ],
 *   labels: { places: [[126.978, 37.566, '서울', 'Seoul']] },
 *   attribution: geology,
 * });
 */
export function geologyStory(options: GeologyStoryOptions): GeologyStory {
  const markers = options.markers ?? {};
  const data = options.extent ? clipGeology(options.data, options.extent) : options.data;
  const labels = normalizeLabels(options.labels);
  const targets = resolveTargets(options, data, markers, labels);
  validateLabelGroups(labels, targets);
  const duration = options.duration ?? targets[targets.length - 1]!.end;
  const fade = options.fade ?? [0.55, 0.5];
  const activeAt = (time: number) => activeTargetAt(targets, time, duration, fade);
  const viewport = options.viewport ?? DEFAULT_VIEWPORT;
  const context: StoryContext = { options, data, labels, activeAt };
  return {
    targets,
    duration,
    markers: options.markers,
    viewport,
    attribution: options.attribution,
    camera3d: buildCameraKeys(targets, options, duration),
    activeAt,
    drawMap: mapLayer(context),
    drawLabels: labelsLayer(context),
    drawLegend: legendLayer(context),
  };
}

/** Tuple row for `placeLabels()`: `[lon, lat, name, detail?, options?]`. */
export type PlaceLabelRow = readonly [
  lon: number,
  lat: number,
  name: string,
  detail?: string,
  options?: { major?: boolean; offset?: [number, number] },
];

/** Tuple row for `peakLabels()`: `[lon, lat, name, latinName, metres, options?]`. */
export type PeakLabelRow = readonly [
  lon: number,
  lat: number,
  name: string,
  latinName: string,
  metres: number,
  options?: { group?: string; primary?: boolean; major?: boolean; offset?: [number, number] },
];

/**
 * Build place ground labels from compact tuple rows.
 *
 * @param rows `[lon, lat, name, detail?, options?]` rows.
 */
export function placeLabels(rows: readonly PlaceLabelRow[]): GroundLabel[] {
  return rows.map(([lon, lat, name, detail, options]) => ({
    at: [lon, lat] as LonLat,
    name,
    kind: 'place' as const,
    ...(detail === undefined ? {} : { detail }),
    ...options,
  }));
}

/**
 * Build peak ground labels from compact tuple rows; the detail line is formatted as
 * `"<latinName> · <metres> m"`.
 *
 * @param rows `[lon, lat, name, latinName, metres, options?]` rows.
 */
export function peakLabels(rows: readonly PeakLabelRow[]): GroundLabel[] {
  return rows.map(([lon, lat, name, latinName, metres, options]) => ({
    at: [lon, lat] as LonLat,
    name,
    detail: `${latinName} · ${metres} m`,
    kind: 'peak' as const,
    ...options,
  }));
}

/** Video options for `geologyVideo()`: the story supplies the camera and layers. */
export type GeologyVideoOptions = Pick<
  VideoOptions,
  'name' | 'theme' | 'attribution' | 'width' | 'height' | 'fps'
> & {
  /** Total scene duration in seconds; defaults to the story duration. */
  duration?: number;
  /** Timeline markers; default to the story markers. */
  markers?: Record<string, number>;
  /** Extra theme overrides (merged by `video()`). */
  theme?: ThemeOverrides;
};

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

function resolveSize(story: GeologyStory, options: GeologyVideoOptions): Partial<Size> {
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

function resolveVideoFrame(
  story: GeologyStory,
  options: GeologyVideoOptions,
): Pick<VideoOptions, 'width' | 'height' | 'fps'> {
  const { width, height } = resolveSize(story, options);
  return {
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
    ...(options.fps === undefined ? {} : { fps: options.fps }),
  };
}

/**
 * Wrap a geology story in a `VideoSpec`: sets the story's 3D camera and draws the map,
 * labels, and legend in order. Duration, markers, viewport size, and attribution are
 * inherited from the story unless overridden here. `width`/`height` must match the
 * viewport the story was framed for (set `viewport` on `geologyStory()` to render at a
 * different size).
 *
 * @param story Story returned by `geologyStory()`.
 * @param options Video name, theme, attribution, and optional overrides for duration,
 *   markers, width, height, and fps.
 *
 * @example
 * ```ts
 * export default geologyVideo(story, {
 *   name: 'geology',
 *   theme,
 *   attribution: geology,
 * });
 * ```
 */
export function geologyVideo(story: GeologyStory, options: GeologyVideoOptions = {}): VideoSpec {
  const duration = options.duration ?? story.duration;
  if (duration === undefined) {
    throw new Error(
      'geologyVideo() needs a duration: set it on geologyStory() or pass it to geologyVideo()',
    );
  }
  return video({
    name: options.name,
    duration,
    markers: options.markers ?? story.markers,
    theme: options.theme,
    attribution: options.attribution ?? story.attribution,
    camera3d: story.camera3d,
    render: [story.drawMap, story.drawLabels, story.drawLegend],
    ...resolveVideoFrame(story, options),
  });
}
