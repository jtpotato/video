/** @layout Code-declared timeline markers and relative-time resolution */

/** A marker time in seconds, or `[name, offset]` relative to another declared marker. */
export type MarkerTime = number | readonly [name: string, offset: number];

/** Marker declarations accepted by `timeline()`: names mapped to seconds or relative offsets. */
export type MarkerDeclaration = Record<string, MarkerTime>;

/** Resolved timeline markers in seconds, typed by declaration key. */
export type Timeline<K extends string = string> = Record<K, number> & Record<string, number>;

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

/**
 * Declare named timeline markers in code.
 *
 * Returns a plain `Record<string, number>` of markers in seconds, ready for
 * `video({ markers })`. Declare each marker as absolute seconds, or as `[name, offset]`
 * to place it relative to another declared marker (chains and negative offsets work;
 * cycles throw); for expressions spanning several markers, compute a `const` first and
 * pass it in. Reference markers by name from `f.at`, `f.tween`, `f.stagger`,
 * `f.fade`, scene windows, 2D `camera` keys and 3D `camera3d` keys (resolved against
 * `video.markers`; unknown names throw with the available markers listed), journey
 * `start` / `end` times, and `journeyCamera` options — or read the typed values
 * directly off the returned object.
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
 *   duration: cues.outro + 1,
 *   markers: cues,
 *   render: [
 *     ['trainApproach', (f) => f.route(route, { progress: f.tween('trainApproach', 2.6) })],
 *   ],
 * });
 * ```
 */
export function timeline<const T extends MarkerDeclaration>(
  declarations: T,
): Timeline<keyof T & string> {
  const context: TimelineContext = { declarations, resolved: new Map(), resolving: new Set() };
  const entries = Object.keys(declarations).map(
    (name) => [name, resolveMarker(name, context)] as const,
  );
  return Object.fromEntries(entries) as Timeline<keyof T & string>;
}

/**
 * Resolve a time reference (seconds or a timeline marker name) against markers.
 *
 * Throws a descriptive error listing the available markers when a name is missing.
 *
 * @param ref Time in seconds or a marker name.
 * @param markers Named timeline markers in seconds.
 * @param context Optional owner name shown in the error (e.g. the video name).
 */
export function resolveMarkerTime(
  ref: number | string,
  markers: Record<string, number>,
  context?: string,
): number {
  if (typeof ref === 'number') {
    return ref;
  }
  const value = markers[ref];
  if (value !== undefined) {
    return value;
  }
  const available = Object.keys(markers);
  const hint = available.length > 0 ? ` (available: ${available.join(', ')})` : '';
  const where = context ? ` in ${context}` : '';
  throw new Error(`Timeline marker "${ref}" is not defined${where}${hint}`);
}
