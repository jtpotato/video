/** @layout Code-declared timeline markers and relative-time resolution */

export type RelativeTime<K extends string = string> = readonly [name: K, offset: number];

export type TimeRef<K extends string = string> = number | K | RelativeTime<K>;

export type MarkerTime<K extends string = string> = number | RelativeTime<K>;

export type DurationRef<K extends string = string> = TimeRef<K>;

export type MarkerDeclaration = Record<string, MarkerTime>;

export type MarkerMap = Readonly<Record<string, number>>;

export interface TimelineHelpers {
  readonly last: number;
  end(tail?: number): number;
}

export type Timeline<K extends string = string> = {
  readonly [P in K]: number;
} & TimelineHelpers;

export type MarkerSource = MarkerMap | TimelineHelpers;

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

export function mergeMarkers(...sources: readonly (MarkerSource | undefined)[]): MarkerMap {
  const merged: Record<string, number> = {};
  for (const source of sources) {
    for (const [name, at] of markerEntries(source)) {
      merged[name] = at;
    }
  }
  return merged;
}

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

export type MarkerName<M extends MarkerSource | undefined> =
  M extends Timeline<infer K>
    ? K
    : M extends Readonly<Record<string, number>>
      ? keyof M & string
      : string;

export interface LayerTiming {
  readonly name: string;
  end(markers: MarkerSource): number;
}

export const LAYER_TIMING: unique symbol = Symbol('video.layerTiming');

export interface TimedLayer {
  readonly [LAYER_TIMING]?: LayerTiming;
}
