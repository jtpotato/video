/** @layout Authoring diagnostics, video audits, and build-time diagnostic collection */

import { compileLayer, type Layer } from './layer.ts';
import { type Scene, type SceneLayer, sceneTimeRefs, walkSceneTree } from './scene.ts';
import {
  LAYER_TIMING,
  markerEntries,
  type MarkerSource,
  resolveMarkerTime,
  type TimedLayer,
  type TimeRef,
} from './timeline.ts';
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

interface IssueSpec {
  severity: DiagnosticSeverity;
  kind: DiagnosticKind;
  message: string;
  subject?: string;
  time?: number;
  hint: string;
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

function pushIssue(diagnostics: Diagnostic[], video: VideoSpec, spec: IssueSpec): void {
  diagnostics.push({
    severity: spec.severity,
    kind: spec.kind,
    video: video.name,
    ...(spec.subject === undefined ? {} : { subject: spec.subject }),
    ...(spec.time === undefined ? {} : { time: spec.time }),
    message: spec.message,
    hint: spec.hint,
  });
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

type CameraKind = 'camera' | 'camera3d';

interface CameraKeyParts {
  at: unknown;
  value: unknown;
}

interface CameraContext {
  video: VideoSpec;
  kind: CameraKind;
  markers: MarkerSource;
  diagnostics: Diagnostic[];
}

interface CameraOrderState {
  at: number;
  index: number;
}

const CAMERA_VALUE_FIELDS: Record<CameraKind, readonly string[]> = {
  camera: ['x', 'y', 'zoom', 'rotation', 'padding', 'west', 'south', 'east', 'north'],
  camera3d: [
    'lon',
    'lat',
    'zoom',
    'pitch',
    'heading',
    'fov',
    'padding',
    'west',
    'south',
    'east',
    'north',
  ],
};

function cameraLabel(kind: CameraKind): string {
  return kind === 'camera' ? 'Camera' : 'Camera3D';
}

function cameraKeyParts(key: unknown): CameraKeyParts | undefined {
  if (Array.isArray(key)) {
    return key.length >= 2 ? { at: key[0], value: key[1] } : undefined;
  }
  if (typeof key === 'object' && key !== null && 'at' in key && 'value' in key) {
    const record = key as { at: unknown; value: unknown };
    return { at: record.at, value: record.value };
  }
  return undefined;
}

function numberProblem(value: number): string | undefined {
  return Number.isFinite(value) ? undefined : String(value);
}

function keyRefProblem(at: unknown): string | undefined {
  if (typeof at === 'number') {
    return numberProblem(at);
  }
  if (typeof at === 'string') {
    return undefined;
  }
  if (Array.isArray(at)) {
    return typeof at[1] === 'number' ? numberProblem(at[1]) : undefined;
  }
  return String(at);
}

function resolveKeyTime(
  ctx: CameraContext,
  index: number,
  at: unknown,
): { at?: number; diagnostic?: Diagnostic } {
  const subject = `${ctx.kind} key ${index}`;
  const label = cameraLabel(ctx.kind);
  const problem = keyRefProblem(at);
  if (problem !== undefined) {
    return {
      diagnostic: {
        severity: 'error',
        kind: 'camera-key-out-of-range',
        video: ctx.video.name,
        subject,
        message: `${label} key ${index} time must be a finite number of seconds; got ${problem}.`,
        hint: 'Use a finite time in seconds, a marker name, or [marker, offset].',
      },
    };
  }
  try {
    return { at: resolveMarkerTime(at as TimeRef, ctx.markers, `${ctx.kind} key ${index}`) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      diagnostic: {
        severity: 'error',
        kind: 'unknown-marker',
        video: ctx.video.name,
        subject,
        message,
        hint: 'Use one of the available marker names or declare it in timeline().',
      },
    };
  }
}

function nonFiniteFields(kind: CameraKind, value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      typeof item === 'number' && !Number.isFinite(item) ? [`bbox[${index}]`] : [],
    );
  }
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  const record = value as Record<string, unknown>;
  return CAMERA_VALUE_FIELDS[kind].filter(
    (field) => typeof record[field] === 'number' && !Number.isFinite(record[field]),
  );
}

function collectCameraValue(
  ctx: CameraContext,
  index: number,
  value: unknown,
  time: number | undefined,
): void {
  for (const field of nonFiniteFields(ctx.kind, value)) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'error',
      kind: 'camera-non-finite',
      subject: `${ctx.kind} key ${index}`,
      ...(time === undefined ? {} : { time }),
      message: `${cameraLabel(ctx.kind)} key ${index} has a non-finite ${field} value.`,
      hint: 'Check camera keys for divisions by zero or unresolved markers.',
    });
  }
}

function cameraRangeDiagnostics(ctx: CameraContext, index: number, at: number): void {
  const label = cameraLabel(ctx.kind);
  const subject = `${ctx.kind} key ${index}`;
  if (at < 0) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'warning',
      kind: 'camera-key-out-of-range',
      subject,
      time: at,
      message: `${label} key ${index} is at ${formatSeconds(at)}s, before the timeline start (0s).`,
      hint: 'Move the key to 0s or later.',
    });
  }
  if (Number.isFinite(ctx.video.duration) && at > ctx.video.duration + 1e-9) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'warning',
      kind: 'camera-key-out-of-range',
      subject,
      time: at,
      message: `${label} key ${index} is at ${formatSeconds(at)}s, after the video duration (${formatSeconds(ctx.video.duration)}s); the camera move never finishes.`,
      hint: 'Raise duration or move the key earlier.',
    });
  }
}

function cameraOrderDiagnostic(
  ctx: CameraContext,
  index: number,
  at: number,
  previous: CameraOrderState,
): Diagnostic | undefined {
  if (at > previous.at) {
    return undefined;
  }
  const label = cameraLabel(ctx.kind);
  const duplicate = at === previous.at;
  return {
    severity: 'warning',
    kind: 'camera-key-order',
    video: ctx.video.name,
    subject: `${ctx.kind} key ${index}`,
    time: at,
    message: duplicate
      ? `${label} key ${index} duplicates key ${previous.index} at ${formatSeconds(at)}s; keys are sorted by time, so check the intended order.`
      : `${label} key ${index} at ${formatSeconds(at)}s comes before key ${previous.index} at ${formatSeconds(previous.at)}s; keys are sorted by time, so check the intended order.`,
    hint: duplicate
      ? 'Give each key a distinct time.'
      : 'Put keys in chronological order (or swap the values).',
  };
}

function checkCameraKey(
  ctx: CameraContext,
  index: number,
  key: unknown,
  previous: CameraOrderState | undefined,
): CameraOrderState | undefined {
  const parts = cameraKeyParts(key);
  if (!parts) {
    return previous;
  }
  const resolved = resolveKeyTime(ctx, index, parts.at);
  if (resolved.diagnostic) {
    ctx.diagnostics.push(resolved.diagnostic);
  }
  collectCameraValue(ctx, index, parts.value, resolved.at);
  if (resolved.at === undefined) {
    return previous;
  }
  cameraRangeDiagnostics(ctx, index, resolved.at);
  if (previous) {
    const order = cameraOrderDiagnostic(ctx, index, resolved.at, previous);
    if (order) {
      ctx.diagnostics.push(order);
    }
  }
  return { at: resolved.at, index };
}

function collectCameraKeys(ctx: CameraContext, keys: readonly unknown[]): void {
  if (keys.length === 0) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'warning',
      kind: 'camera-invalid',
      message: `${ctx.kind} is an empty key list; the camera stays at the identity camera.`,
      hint:
        ctx.kind === 'camera'
          ? 'Add at least one [time, value] key or use cameraForSpan().'
          : 'Add at least one [time, value] key or use fitCamera3DBounds().',
    });
    return;
  }
  let previous: CameraOrderState | undefined;
  keys.forEach((key, index) => {
    previous = checkCameraKey(ctx, index, key, previous);
  });
}

function collectCameras(video: VideoSpec, markers: MarkerSource, diagnostics: Diagnostic[]): void {
  if (Array.isArray(video.camera)) {
    collectCameraKeys({ video, kind: 'camera', markers, diagnostics }, video.camera);
  }
  if (Array.isArray(video.camera3d)) {
    collectCameraKeys({ video, kind: 'camera3d', markers, diagnostics }, video.camera3d);
  }
}

interface TreeContext {
  video: VideoSpec;
  markers: MarkerSource;
  audit: AuditContext;
  diagnostics: Diagnostic[];
  resolvedRefs: Map<string, number>;
}

function pathLabel(path: number[]): string {
  return `render${path.map((index) => `[${index}]`).join('')}`;
}

function windowLabel(scene: Scene, path: number[]): string {
  return scene.name ?? pathLabel(path);
}

function refKey(path: number[], field: 'in' | 'out'): string {
  return `${path.join('.')}:${field}`;
}

interface WindowRefResult {
  at?: number;
  diagnostic?: Diagnostic;
}

function resolveWindowRef(
  ctx: TreeContext,
  ref: TimeRef,
  field: 'in' | 'out',
  label: string,
): WindowRefResult {
  if (typeof ref === 'number') {
    if (Number.isFinite(ref)) {
      return { at: ref };
    }
    return {
      diagnostic: {
        severity: 'error',
        kind: 'scene-window-out-of-range',
        video: ctx.video.name,
        subject: label,
        message: `Scene window "${label}" has a non-finite "${field}" time: ${String(ref)}.`,
        hint: 'Use a finite time in seconds or a timeline marker.',
      },
    };
  }
  try {
    return { at: resolveMarkerTime(ref, ctx.markers, `scene window "${label}"`) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      diagnostic: {
        severity: 'error',
        kind: 'unknown-marker',
        video: ctx.video.name,
        subject: label,
        message,
        hint: 'Use one of the available marker names or declare it in timeline().',
      },
    };
  }
}

function collectWindowRefs(ctx: TreeContext): void {
  for (const ref of sceneTimeRefs(ctx.video.render)) {
    if (ref.scene === undefined) {
      continue;
    }
    const label = windowLabel(ref.scene, ref.path);
    const result = resolveWindowRef(ctx, ref.ref, ref.field, label);
    if (result.diagnostic) {
      ctx.diagnostics.push(result.diagnostic);
    } else if (result.at !== undefined) {
      ctx.resolvedRefs.set(refKey(ref.path, ref.field), result.at);
    }
  }
}

function windowTime(
  ctx: TreeContext,
  scene: Scene,
  field: 'in' | 'out',
  path: number[],
): number | undefined {
  const ref = scene[field];
  if (ref === undefined) {
    return field === 'in' ? 0 : undefined;
  }
  if (typeof ref === 'number') {
    const result = resolveWindowRef(ctx, ref, field, windowLabel(scene, path));
    if (result.diagnostic) {
      ctx.diagnostics.push(result.diagnostic);
    }
    return result.at;
  }
  return ctx.resolvedRefs.get(refKey(path, field));
}

function checkFadeValue(
  ctx: TreeContext,
  scene: Scene,
  label: string,
  field: 'fadeIn' | 'fadeOut',
): void {
  const value = scene[field];
  if (value === undefined) {
    return;
  }
  if (!Number.isFinite(value)) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'error',
      kind: 'scene-window-out-of-range',
      subject: label,
      message: `Scene window "${label}" has a non-finite ${field}: ${String(value)}.`,
      hint: 'Use a finite, non-negative fade duration.',
    });
  } else if (value < 0) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'warning',
      kind: 'scene-window-out-of-range',
      subject: label,
      message: `Scene window "${label}" has a negative ${field} (${formatSeconds(value)}s); fades must be ≥ 0s.`,
      hint: 'Use a non-negative fade duration.',
    });
  }
}

function checkFadeOutOverrun(
  ctx: TreeContext,
  scene: Scene,
  label: string,
  outAt: number | undefined,
): void {
  const fadeOut = scene.fadeOut ?? 0.5;
  const duration = ctx.video.duration;
  if (
    outAt === undefined ||
    !Number.isFinite(outAt) ||
    !Number.isFinite(fadeOut) ||
    outAt > duration + 1e-6 ||
    outAt + fadeOut <= duration + 1e-6
  ) {
    return;
  }
  pushIssue(ctx.diagnostics, ctx.video, {
    severity: 'warning',
    kind: 'scene-window-out-of-range',
    subject: label,
    time: outAt,
    message: `Scene window "${label}" fades out starting at ${formatSeconds(outAt)}s and runs until ${formatSeconds(outAt + fadeOut)}s, after the video duration (${formatSeconds(duration)}s); the fade never completes.`,
    hint: 'Raise duration or shorten the fade-out.',
  });
}

function checkWindowOut(
  ctx: TreeContext,
  label: string,
  inAt: number | undefined,
  outAt: number,
): void {
  if (inAt !== undefined && outAt <= inAt) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'error',
      kind: 'scene-window-order',
      subject: label,
      time: outAt,
      message: `Scene window "${label}" ends at ${formatSeconds(outAt)}s before it starts at ${formatSeconds(inAt)}s.`,
      hint: 'Swap in/out or fix the marker times.',
    });
    return;
  }
  if (outAt < 0) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'warning',
      kind: 'scene-window-out-of-range',
      subject: label,
      time: outAt,
      message: `Scene window "${label}" ends at ${formatSeconds(outAt)}s before the timeline start (0s).`,
      hint: 'Move "out" to 0s or later.',
    });
  } else if (Number.isFinite(ctx.video.duration) && outAt > ctx.video.duration + 1e-6) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'warning',
      kind: 'scene-window-out-of-range',
      subject: label,
      time: outAt,
      message: `Scene window "${label}" fades out starting at ${formatSeconds(outAt)}s, after the video duration (${formatSeconds(ctx.video.duration)}s); the fade never completes.`,
      hint: 'Raise duration or move "out" earlier.',
    });
  }
}

function checkWindowIn(ctx: TreeContext, label: string, inAt: number): void {
  if (inAt < 0) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'warning',
      kind: 'scene-window-out-of-range',
      subject: label,
      time: inAt,
      message: `Scene window "${label}" starts at ${formatSeconds(inAt)}s before the timeline start (0s).`,
      hint: 'Move "in" to 0s or later.',
    });
  } else if (Number.isFinite(ctx.video.duration) && inAt > ctx.video.duration + 1e-6) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'error',
      kind: 'scene-window-out-of-range',
      subject: label,
      time: inAt,
      message: `Scene window "${label}" starts at ${formatSeconds(inAt)}s, after the video duration (${formatSeconds(ctx.video.duration)}s); the layer never appears.`,
      hint: 'Move "in" earlier or raise duration.',
    });
  }
}

function checkSceneWindow(ctx: TreeContext, scene: Scene, path: number[]): void {
  const label = windowLabel(scene, path);
  const inAt = windowTime(ctx, scene, 'in', path);
  const outAt = windowTime(ctx, scene, 'out', path);
  if (inAt !== undefined) {
    checkWindowIn(ctx, label, inAt);
  }
  if (outAt !== undefined) {
    checkWindowOut(ctx, label, inAt, outAt);
  }
  checkFadeValue(ctx, scene, label, 'fadeIn');
  checkFadeValue(ctx, scene, label, 'fadeOut');
  checkFadeOutOverrun(ctx, scene, label, outAt);
}

function timedLayerFailure(ctx: TreeContext, name: string, path: number[], error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const markerError = /marker|time reference|offset|not defined/i.test(message);
  pushIssue(ctx.diagnostics, ctx.video, {
    severity: 'error',
    kind: markerError ? 'unknown-marker' : 'audit-error',
    subject: name,
    message: `Layer "${name}" (${pathLabel(path)}): ${message}`,
    hint: markerError
      ? 'Use one of the available marker names or declare it in timeline().'
      : 'This is likely a library bug; report the layer and message.',
  });
}

function checkTimedLayer(ctx: TreeContext, draw: TimedLayer, path: number[]): void {
  const timing = draw[LAYER_TIMING];
  if (timing === undefined) {
    return;
  }
  let end: number;
  try {
    end = timing.end(ctx.markers);
  } catch (error) {
    timedLayerFailure(ctx, timing.name, path, error);
    return;
  }
  if (!Number.isFinite(end)) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'error',
      kind: 'layer-out-of-range',
      subject: timing.name,
      message: `Layer "${timing.name}" (${pathLabel(path)}) ends at ${String(end)}, which is not a finite time.`,
      hint: 'Check the layer timing metadata.',
    });
    return;
  }
  if (Number.isFinite(ctx.video.duration) && end > ctx.video.duration + 1e-6) {
    pushIssue(ctx.diagnostics, ctx.video, {
      severity: 'warning',
      kind: 'layer-out-of-range',
      subject: timing.name,
      time: end,
      message: `Layer "${timing.name}" ends at ${formatSeconds(end)}s, after the video duration (${formatSeconds(ctx.video.duration)}s); raise duration or shorten the layer.`,
      hint: `Raise duration to at least ${formatSeconds(end + 0.4)}s or shorten the layer.`,
    });
  }
}

function checkLayerAudit(draw: object, context: AuditContext, diagnostics: Diagnostic[]): void {
  const audit = (draw as Auditable).audit;
  if (typeof audit === 'function') {
    collectAudit(diagnostics, () => audit.call(draw, context));
  }
}

function collectTreeChecks(
  video: VideoSpec,
  markers: MarkerSource,
  audit: AuditContext,
  diagnostics: Diagnostic[],
): void {
  const ctx: TreeContext = {
    video,
    markers,
    audit,
    diagnostics,
    resolvedRefs: new Map(),
  };
  collectWindowRefs(ctx);
  walkSceneTree(video.render, (entry) => {
    if (entry.scene !== undefined) {
      checkSceneWindow(ctx, entry.scene, entry.path);
    }
    checkTimedLayer(ctx, entry.draw as TimedLayer, entry.path);
    checkLayerAudit(entry.draw, audit, diagnostics);
  });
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

function compiledRender(
  video: VideoSpec,
  markers: MarkerSource,
  diagnostics: Diagnostic[],
): SceneLayer {
  try {
    return compileLayer(video.render as Layer, markers, video.name) as SceneLayer;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const markerError = /marker|time reference|offset|not defined/i.test(message);
    diagnostics.push({
      severity: 'error',
      kind: markerError ? 'unknown-marker' : 'audit-error',
      video: video.name,
      message,
      hint: markerError
        ? 'Use one of the available marker names or declare it in timeline().'
        : 'Check the layer timing options.',
    });
    return video.render as SceneLayer;
  }
}

/**
 * Static authoring checks for a video spec; never renders and never throws for authoring mistakes.
 *
 * Checks build diagnostics, duration, markers, 2D/3D camera keys (unknown markers, range,
 * order, finiteness), scene windows and timed layers through `walkSceneTree()`/`sceneTimeRefs()`,
 * layer/camera/registered audits, dedupes, and sorts errors before warnings by time.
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
  const markers: MarkerSource = video.markers ?? {};
  collectMarkers(video, diagnostics);
  collectCameras(video, markers, diagnostics);
  const context: AuditContext = {
    name: video.name,
    duration: video.duration,
    markers,
    width: video.width,
    height: video.height,
  };
  const compiled = {
    ...video,
    render: compiledRender(video, markers, diagnostics),
  };
  collectTreeChecks(compiled, markers, context, diagnostics);
  collectAudits(video, context, diagnostics);
  return sortDiagnostics(dedupe(diagnostics));
}
