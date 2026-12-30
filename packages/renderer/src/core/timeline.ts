/** @layout Code-declared timeline markers and relative-time resolution */

/** A time relative to a marker: `[markerName, offsetSeconds]`. */
export type RelativeTime<K extends string = string> = readonly [name: K, offset: number];

/** Any time reference: seconds, a marker name, or a relative `[name, offset]` reference. */
export type TimeRef<K extends string = string> = number | K | RelativeTime<K>;

/** Marker declaration value: absolute seconds or relative to a sibling marker. */
export type MarkerTime<K extends string = string> = number | RelativeTime<K>;

/** Duration reference: seconds, a marker name, or `[markerName, tailSeconds]`. */
export type DurationRef<K extends string = string> = TimeRef<K>;

/** Marker declarations accepted by `timeline()`: names mapped to seconds or relative offsets. */
export type MarkerDeclaration = Record<string, MarkerTime>;

/** Plain marker map accepted anywhere markers are read. */
export type MarkerMap = Readonly<Record<string, number>>;

/** Methods/metadata attached non-enumerably to a `timeline()` result. */
export interface TimelineHelpers {
  /** Latest declared marker time in seconds. */
  readonly last: number;
  /** End time: latest declared marker plus `tail` seconds (default 0). */
  end(tail?: number): number;
}

/** Resolved timeline markers in seconds, typed by declaration key. */
export type Timeline<K extends string = string> = {
  readonly [P in K]: number;
} & TimelineHelpers;

/** Marker input accepted by video(), Frame, journey, camera, scene, and geology APIs. */
export type MarkerSource = MarkerMap | TimelineHelpers;

/** Sibling-typed declaration: relative refs may name any sibling key except themselves. */
type SiblingMarkerDeclaration<T> = {
  [K in keyof T]: number | readonly [name: Exclude<keyof T & string, K>, offset: number];
};

interface TimelineContext {
  declarations: MarkerDeclaration;
  resolved: Map<string, number>;
  resolving: Set<string>;
}

function finiteTime(name: string, value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error(`Timeline marker "${name}" must be a finite number of seconds`);
  }
  return value;
}

function resolveRelative(
  name: string,
  ref: readonly [string, number],
  context: TimelineContext,
): number {
  const base = resolveMarker(ref[0], context);
  return finiteTime(name, base + ref[1]);
}

function resolveMarker(name: string, context: TimelineContext): number {
  const cached = context.resolved.get(name);
  if (cached !== undefined) {
    return cached;
  }
  if (context.resolving.has(name)) {
    throw new Error(`Timeline marker "${name}" has a circular reference`);
  }
  const declaration = context.declarations[name];
  if (declaration === undefined) {
    throw new Error(`Timeline marker "${name}" is not defined`);
  }
  context.resolving.add(name);
  const seconds =
    typeof declaration === 'number'
      ? finiteTime(name, declaration)
      : resolveRelative(name, declaration, context);
  context.resolving.delete(name);
  context.resolved.set(name, seconds);
  return seconds;
}

function assertNoReservedNames(declarations: object): void {
  for (const reserved of ['end', 'last'] as const) {
    if (Object.hasOwn(declarations, reserved)) {
      throw new Error(`Timeline marker name "${reserved}" is reserved by timeline()`);
    }
  }
}

/**
 * Declare named timeline markers in code.
 *
 * Values are absolute seconds or `[name, offset]` relative to a sibling marker
 * (chains work; cycles and non-finite results throw at call time; a direct self
 * reference is a compile error). The returned object's numeric properties are the
 * resolved markers; `last` and `end(tail?)` are non-enumerable helpers.
 *
 * Marker names `"end"` and `"last"` are reserved by the helpers and throw.
 *
 * @param declarations Marker names mapped to seconds or `[name, offset]` references.
 *
 * @example
 * ```ts
 * import { timeline, video } from '@video/renderer';
 *
 * const cues = timeline({
 *   trainApproach: 0.15,
 *   trainArrives: ['trainApproach', 6.4],
 *   outro: ['trainArrives', 1.5],
 * });
 *
 * export default video({
 *   duration: cues.end(1.4),
 *   markers: cues,
 *   render: [
 *     ['trainApproach', (f) => f.route(route, { progress: f.tween('trainApproach', 2.6) })],
 *   ],
 * });
 * ```
 */
export function timeline<const T extends Record<string, number | readonly [string, number]>>(
  declarations: T & SiblingMarkerDeclaration<T>,
): Timeline<Exclude<keyof T & string, 'end' | 'last'>> {
  assertNoReservedNames(declarations);
  const context: TimelineContext = {
    declarations: declarations as MarkerDeclaration,
    resolved: new Map(),
    resolving: new Set(),
  };
  const entries = Object.keys(declarations).map(
    (name) => [name, resolveMarker(name, context)] as const,
  );
  const markers: Record<string, number> = Object.fromEntries(entries);
  const last =
    entries.length === 0 ? 0 : entries.reduce((max, [, at]) => Math.max(max, at), -Infinity);
  const end = (tail = 0): number => {
    if (!Number.isFinite(tail)) {
      throw new Error(
        `timeline.end() tail must be a finite number of seconds, got ${String(tail)}`,
      );
    }
    return last + tail;
  };
  Object.defineProperties(markers, {
    last: { value: last, enumerable: false },
    end: { value: end, enumerable: false },
  });
  return markers as Timeline<Exclude<keyof T & string, 'end' | 'last'>>;
}

/**
 * Numeric marker entries (helpers excluded; non-number properties ignored).
 *
 * @param markers Marker source (`timeline()` result or plain map), or undefined.
 */
export function markerEntries(markers: MarkerSource | undefined): [name: string, at: number][] {
  if (markers === undefined) {
    return [];
  }
  const entries: [name: string, at: number][] = [];
  for (const [name, value] of Object.entries(markers)) {
    if (typeof value === 'number') {
      entries.push([name, value]);
    }
  }
  return entries;
}

/**
 * Copy numeric marker entries from one or more sources into a plain record (last wins).
 *
 * @param sources Marker sources to merge in order.
 */
export function mergeMarkers(...sources: readonly (MarkerSource | undefined)[]): MarkerMap {
  const merged: Record<string, number> = {};
  for (const source of sources) {
    for (const [name, at] of markerEntries(source)) {
      merged[name] = at;
    }
  }
  return merged;
}

/**
 * True when markers is a `timeline()` result (has callable `end`).
 *
 * @param markers Marker source to test.
 */
export function isTimeline(markers: MarkerSource | undefined): markers is TimelineHelpers {
  return (
    markers !== undefined &&
    typeof markers === 'object' &&
    typeof (markers as { end?: unknown }).end === 'function'
  );
}

function resolveNamedMarker(
  name: string,
  markers: MarkerSource | undefined,
  context?: string,
): number {
  const entries = markerEntries(markers);
  for (const [key, at] of entries) {
    if (key === name) {
      return at;
    }
  }
  const available = entries.map(([key]) => key);
  const hint = available.length > 0 ? ` (available: ${available.join(', ')})` : '';
  const where = context ? ` in ${context}` : '';
  throw new Error(`Timeline marker "${name}" is not defined${where}${hint}`);
}

function finiteOffset(offset: number, context?: string): number {
  if (!Number.isFinite(offset)) {
    const where = context ? ` in ${context}` : '';
    throw new Error(`Relative time offset must be a finite number of seconds${where}`);
  }
  return offset;
}

/**
 * Resolve seconds, a marker name, or `[name, offset]` against markers.
 *
 * Unknown names throw `Timeline marker "x" is not defined in <context> (available: ...)`.
 *
 * @param ref Time in seconds, a marker name, or a `[name, offset]` tuple.
 * @param markers Marker source (`timeline()` result or plain map).
 * @param context Optional owner name shown in error messages (e.g. the video name).
 */
export function resolveMarkerTime(ref: TimeRef, markers?: MarkerSource, context?: string): number {
  if (typeof ref === 'number') {
    if (!Number.isFinite(ref)) {
      const where = context ? ` in ${context}` : '';
      throw new Error(`Time reference must be a finite number of seconds${where}`);
    }
    return ref;
  }
  if (typeof ref === 'string') {
    return resolveNamedMarker(ref, markers, context);
  }
  const [name, rawOffset] = ref;
  const base = resolveNamedMarker(name, markers, context);
  const result = base + finiteOffset(rawOffset, context);
  return Number.isFinite(result) ? result : finiteOffset(result, context);
}

/**
 * Resolve a duration reference; result must be finite and > 0.
 *
 * @param ref Duration in seconds, a marker name, or `[markerName, tailSeconds]`.
 * @param markers Marker source (`timeline()` result or plain map).
 * @param context Optional owner name shown in error messages (e.g. the video name).
 */
export function resolveDuration(
  ref: DurationRef,
  markers?: MarkerSource,
  context?: string,
): number {
  const value = typeof ref === 'number' ? ref : resolveMarkerTime(ref, markers, context);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`video() duration must be a positive number of seconds, got ${String(value)}`);
  }
  return value;
}

/** Marker names available from a source; used to type camera keys and duration refs. */
export type MarkerName<M extends MarkerSource | undefined> =
  M extends Timeline<infer K>
    ? K
    : M extends Readonly<Record<string, number>>
      ? keyof M & string
      : string;

/** Timing metadata a layer/camera may expose for `video()` validation and diagnostics. */
export interface LayerTiming {
  /** Human-readable name used in errors, e.g. `'journey'`. */
  readonly name: string;
  /** End time in seconds resolved against markers. */
  end(markers: MarkerSource): number;
}

/** Symbol key under which a timed layer exposes its `LayerTiming` metadata. */
export const LAYER_TIMING: unique symbol = Symbol('video.layerTiming');

/** A draw layer or camera that may expose `LAYER_TIMING` metadata for validation. */
export interface TimedLayer {
  /** Timing metadata checked by `video()` and `validateVideo()`; omit when the layer has no fixed end. */
  readonly [LAYER_TIMING]?: LayerTiming;
}
