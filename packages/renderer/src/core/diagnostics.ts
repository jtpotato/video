/** @layout Authoring diagnostics, video audits, and build-time diagnostic collection */

import type { MarkerSource, TimeRef } from './timeline.ts';
import { markerEntries } from './timeline.ts';
import type { VideoSpec } from './video.ts';

/** Severity of an authoring diagnostic (`error` fails verify; `warning` is advisory). */
export type DiagnosticSeverity = 'error' | 'warning';

/** Stable authoring diagnostic categories (shared by `validateVideo()` and `VerifyIssue.kind`). */
export type DiagnosticKind =
  | 'render-error'
  | 'non-finite'
  | 'nondeterministic'
  | 'blank'
  | 'no-motion-start'
  | 'marker-out-of-range'
  | 'marker-not-finite'
  | 'marker-at-end'
  | 'unknown-marker'
  | 'camera-key-out-of-range'
  | 'camera-key-order'
  | 'camera-non-finite'
  | 'camera-invalid'
  | 'invalid-duration'
  | 'scene-window-out-of-range'
  | 'scene-window-order'
  | 'tween-out-of-range'
  | 'layer-out-of-range'
  | 'journey-out-of-range'
  | 'journey-empty-path'
  | 'journey-stop-label-out-of-range'
  | 'journey-via-out-of-range'
  | 'walk-path-disconnected'
  | 'geology-target-out-of-range'
  | 'geology-target-legend-missing'
  | 'label-offscreen'
  | 'label-clipped'
  | 'label-overlap'
  | 'label-safe-area'
  | 'attribution-missing'
  | 'audit-error';

/** One authoring or verification finding. */
export interface Diagnostic {
  /** `'error'` fails verification; `'warning'` is advisory. */
  severity: DiagnosticSeverity;
  /** Diagnostic category. */
  kind: DiagnosticKind;
  /** Human-readable, actionable message naming the object and time. */
  message: string;
  /** Video name when known. */
  video?: string;
  /** Frame/marker time in seconds when time-localized. */
  time?: number;
  /** Related marker, target key, stop label, or leg name. */
  subject?: string;
  /** Concrete fix suggestion (what to change). */
  hint?: string;
}

/** Context passed to auditable layers during `validateVideo()`. */
export interface AuditContext {
  /** Video name. */
  name: string;
  /** Video duration in seconds. */
  duration: number;
  /** Timeline markers (a `timeline()` result or plain map); read via `markerEntries`/`resolveMarkerTime`. */
  markers: MarkerSource;
  /** Canvas width in pixels. */
  width: number;
  /** Canvas height in pixels. */
  height: number;
}

/** Optional protocol for layers/cameras that can report authoring problems without rendering. */
export interface Auditable {
  /** Return diagnostics for this layer given the video's timing. */
  audit?(context: AuditContext): Diagnostic[];
}

/** Options for `validateVideo()`. */
export interface ValidateVideoOptions {
  /** Include build-time diagnostics captured by `resolveScene()`/`collectDiagnostics()` (default true). */
  includeBuildDiagnostics?: boolean;
}

/** One recorded use of a time ref inside a draw callback. */
export interface TimeRefUse {
  /** Helper that used the ref. */
  kind: 'at' | 'tween' | 'stagger' | 'fade' | 'enter';
  /** Original ref (seconds, marker name, or `[name, offset]`). */
  ref: TimeRef;
  /** Resolved start time in seconds. */
  start: number;
  /** Resolved end time in seconds when the helper has a duration. */
  end?: number;
}

/** One map label drawn during a recorded frame (recorded only when actually drawn). */
export interface LabelRecord {
  /** Label text (primary, or `primary / secondary` for plates). */
  text: string;
  /** Label family: frosted plate, station text, marker/pin text, callout/chip, or 3D ground label. */
  kind: 'plate' | 'station' | 'marker' | 'callout' | 'ground';
  /** Screen-pixel bounding box. */
  rect: { x: number; y: number; width: number; height: number };
  /** Frame time in seconds. */
  time: number;
}

const collectors: Diagnostic[][] = [];
const warned = new Set<string>();
const audits = new WeakMap<object, Array<(context: AuditContext) => Diagnostic[]>>();
const buildDiagnosticsMap = new WeakMap<object, Diagnostic[]>();

/**
 * Run `fn` while collecting diagnostics emitted by helpers (e.g. `walkPath`); returns value + diagnostics.
 *
 * @param fn Synchronous build step that may call `reportDiagnostic()`.
 */
export function collectDiagnostics<T>(fn: () => T): { value: T; diagnostics: Diagnostic[] } {
  const sink: Diagnostic[] = [];
  collectors.push(sink);
  try {
    const value = fn();
    return { value, diagnostics: sink };
  } finally {
    collectors.pop();
  }
}

/**
 * Emit a diagnostic from a build-time helper. When a `collectDiagnostics()` scope is active,
 * it is captured into the scene's build diagnostics; otherwise it warns once via console.warn.
 *
 * @param diagnostic Diagnostic to report.
 */
export function reportDiagnostic(diagnostic: Diagnostic): void {
  if (collectors.length > 0) {
    for (const sink of collectors) {
      sink.push(diagnostic);
    }
    return;
  }
  const key = `${diagnostic.kind}\u0000${diagnostic.message}`;
  if (warned.has(key)) {
    return;
  }
  warned.add(key);
  console.warn(formatDiagnostic(diagnostic));
}

/**
 * Attach build-time diagnostics collected by `resolveScene()` to a video spec (advanced/internal).
 *
 * @param video Video spec receiving the diagnostics.
 * @param diagnostics Diagnostics to attach.
 */
export function attachBuildDiagnostics(video: VideoSpec, diagnostics: Diagnostic[]): void {
  buildDiagnosticsMap.set(video, [...diagnostics]);
}

/**
 * Read build-time diagnostics attached to a video spec (advanced/internal).
 *
 * @param video Video spec to inspect.
 */
export function buildDiagnostics(video: VideoSpec): Diagnostic[] {
  return buildDiagnosticsMap.get(video) ?? [];
}

/**
 * Attach an audit callback to a composite video (used by `geologyVideo()` and custom wrappers).
 *
 * @param video Video spec to audit.
 * @param audit Callback returning diagnostics for the video's timing.
 */
export function registerVideoAudit(
  video: VideoSpec,
  audit: (context: AuditContext) => Diagnostic[],
): void {
  const list = audits.get(video) ?? [];
  list.push(audit);
  audits.set(video, list);
}

function formatSeconds(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }
  return value.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Format one diagnostic for CLI/dev logs, e.g.
 * `[warning] marker-out-of-range (video, t=11.9s): … — hint`.
 *
 * @param diagnostic Diagnostic to format.
 * @param options Optional prefix prepended to the formatted line (e.g. `[scene] `).
 */
export function formatDiagnostic(diagnostic: Diagnostic, options?: { prefix?: string }): string {
  const meta: string[] = [];
  if (diagnostic.video !== undefined) {
    meta.push(diagnostic.video);
  }
  if (diagnostic.time !== undefined) {
    meta.push(`t=${formatSeconds(diagnostic.time)}s`);
  }
  const where = meta.length > 0 ? ` (${meta.join(', ')})` : '';
  const hint = diagnostic.hint ? ` — ${diagnostic.hint}` : '';
  const prefix = options?.prefix ?? '';
  return `${prefix}[${diagnostic.severity}] ${diagnostic.kind}${where}: ${diagnostic.message}${hint}`;
}

function collectAudit(diagnostics: Diagnostic[], run: () => Diagnostic[]): void {
  try {
    diagnostics.push(...run());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    diagnostics.push({
      severity: 'error',
      kind: 'audit-error',
      message: `Audit failed for a layer: ${message}`,
      hint: 'This is likely a library bug; report the layer and message.',
    });
  }
}

function markerFiniteDiagnostic(video: VideoSpec, name: string, at: number): Diagnostic {
  return {
    severity: 'error',
    kind: 'marker-not-finite',
    video: video.name,
    subject: name,
    message: `Marker "${name}" must be a finite number of seconds; got ${String(at)}.`,
    hint: 'Use seconds or [name, offset] in timeline().',
  };
}

function markerNegativeDiagnostic(video: VideoSpec, name: string, at: number): Diagnostic {
  return {
    severity: 'error',
    kind: 'marker-out-of-range',
    video: video.name,
    subject: name,
    time: 0,
    message: `Marker "${name}" is at ${formatSeconds(at)}s; markers must be ≥ 0s.`,
    hint: 'Use 0 or a positive time.',
  };
}

function markerAfterDurationDiagnostic(video: VideoSpec, name: string, at: number): Diagnostic {
  const duration = video.duration;
  return {
    severity: 'error',
    kind: 'marker-out-of-range',
    video: video.name,
    subject: name,
    time: duration,
    message: `Marker "${name}" is at ${formatSeconds(at)}s, after the video duration (${formatSeconds(duration)}s).`,
    hint: `Raise duration above ${formatSeconds(at)}s (e.g. ${formatSeconds(Math.ceil((at + 0.5) * 10) / 10)}s) or move the marker earlier.`,
  };
}

function markerAtEndDiagnostic(video: VideoSpec, name: string, at: number): Diagnostic {
  return {
    severity: 'warning',
    kind: 'marker-at-end',
    video: video.name,
    subject: name,
    time: at,
    message: `Marker "${name}" is at the final frame (duration ${formatSeconds(video.duration)}s); add a hold so the end state is visible.`,
    hint: `Raise duration to at least ${formatSeconds(at + 0.8)}s.`,
  };
}

function markerDiagnostic(video: VideoSpec, name: string, at: number): Diagnostic | undefined {
  if (!Number.isFinite(at)) {
    return markerFiniteDiagnostic(video, name, at);
  }
  const duration = video.duration;
  if (at < 0) {
    return markerNegativeDiagnostic(video, name, at);
  }
  if (Number.isFinite(duration) && at > duration + 1e-9) {
    return markerAfterDurationDiagnostic(video, name, at);
  }
  if (Number.isFinite(duration) && Math.abs(at - duration) <= 1 / Math.max(1, video.fps)) {
    return markerAtEndDiagnostic(video, name, at);
  }
  return undefined;
}

function collectMarkers(video: VideoSpec, diagnostics: Diagnostic[]): void {
  for (const [name, at] of markerEntries(video.markers)) {
    const diagnostic = markerDiagnostic(video, name, at);
    if (diagnostic !== undefined) {
      diagnostics.push(diagnostic);
    }
  }
}

function collectAudits(video: VideoSpec, context: AuditContext, diagnostics: Diagnostic[]): void {
  const camera = video.camera as Auditable | undefined;
  if (typeof video.camera === 'function' && typeof camera?.audit === 'function') {
    collectAudit(diagnostics, () => camera.audit!(context));
  }
  for (const audit of audits.get(video) ?? []) {
    collectAudit(diagnostics, () => audit(context));
  }
}

function dedupe(diagnostics: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const result: Diagnostic[] = [];
  for (const diagnostic of diagnostics) {
    const key = [
      diagnostic.severity,
      diagnostic.kind,
      diagnostic.subject ?? '',
      diagnostic.message,
      diagnostic.time ?? '',
    ].join('\u0000');
    if (!seen.has(key)) {
      seen.add(key);
      result.push(diagnostic);
    }
  }
  return result;
}

function sortDiagnostics(diagnostics: Diagnostic[]): Diagnostic[] {
  return [...diagnostics].sort((a, b) => {
    if (a.severity !== b.severity) {
      return a.severity === 'error' ? -1 : 1;
    }
    return (a.time ?? Infinity) - (b.time ?? Infinity);
  });
}

/**
 * Static authoring checks for a video spec; never renders and never throws for authoring mistakes.
 *
 * WP0 provides the initial core checks (duration, markers, build diagnostics, audits);
 * camera, scene-window, timed-layer, and label checks are added by the D5 WP2 implementation.
 *
 * @param video Video spec to validate.
 * @param options Validation options (include build-time diagnostics).
 */
export function validateVideo(video: VideoSpec, options: ValidateVideoOptions = {}): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  if (options.includeBuildDiagnostics !== false) {
    diagnostics.push(...buildDiagnostics(video));
  }
  if (!Number.isFinite(video.duration) || video.duration <= 0) {
    diagnostics.push({
      severity: 'error',
      kind: 'invalid-duration',
      video: video.name,
      message: `Duration must be a positive number of seconds; got ${String(video.duration)}.`,
      hint: 'Pass a positive duration or derive it with cues.end(tail).',
    });
  }
  collectMarkers(video, diagnostics);
  const context: AuditContext = {
    name: video.name,
    duration: video.duration,
    markers: video.markers ?? {},
    width: video.width,
    height: video.height,
  };
  collectAudits(video, context, diagnostics);
  return sortDiagnostics(dedupe(diagnostics));
}
