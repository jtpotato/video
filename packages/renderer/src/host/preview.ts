/** @layout Interactive browser preview: scrub, step, marker buttons, audio sync, scene switcher */

import { type Diagnostic, validateVideo } from '../core/diagnostics.ts';
import { resolveScene, type SceneValue } from '../core/scene-definition.ts';
import { markerEntries, type MarkerSource } from '../core/timeline.ts';
import { renderFrame, totalFrames, type VideoSpec } from '../core/video.ts';
import { createPreviewActions } from './preview-actions.ts';
import { PREVIEW_STYLES } from './preview-styles.ts';

/** Options for `mountPreview()` and `mountPreviewScenes()`. */
export interface PreviewOptions {
  /** URL of an audio file to sync playback (optional). */
  audioUrl?: string;
  /** Timeline markers to jump to; defaults to `video.markers`. */
  markers?: MarkerSource;
  /** Where to append controls (default: canvas.parentElement). */
  controlsContainer?: HTMLElement;
  /** Scene name sent to the dev server's Render button (default: project default scene). */
  scene?: string;
  /** Show static authoring diagnostics in a panel below the stage (default true). */
  diagnostics?: boolean;
}

/** Handle returned by `mountPreview()` for tearing down the preview. */
export interface PreviewHandle {
  /** Stop playback, remove controls and listeners, and release the canvas. */
  destroy(): void;
}

/** One named scene in a project preview. */
export interface PreviewScene {
  /** Scene name shown in the switcher and URL. */
  name: string;
  /** Video rendered for this scene. */
  video?: VideoSpec;
  /** Loader for a scene code-split on demand; called once and cached. */
  load?: () => Promise<SceneValue>;
}

/** Options for `mountPreviewScenes()`. */
export interface PreviewScenesOptions extends PreviewOptions {
  /** Scene shown when the URL has no valid `?scene=` parameter (default: first scene). */
  defaultScene?: string;
}

/** Handle returned by `mountPreviewScenes()` for switching and tearing down scenes. */
export interface PreviewScenesHandle {
  /** Switch to a scene by name. */
  select(name: string): void;
  /** Name of the currently mounted scene. */
  active(): string;
  /** Tear down the active scene and the scene switcher. */
  destroy(): void;
}

/** Measured preview throughput over one sampling window. */
export interface FpsSample {
  /** Rendered frames per second. */
  fps: number;
  /** Average time spent drawing one frame, in milliseconds. */
  frameMs: number;
}

const FPS_WINDOW_MS = 500;

/**
 * Rolls drawn-frame timings into periodic fps and frame-time samples.
 *
 * Feed each drawn frame to `record()` with its timestamp and draw duration; a
 * sample is returned once per sampling window so the live readout updates only
 * a few times per second instead of on every frame.
 */
export class FpsMeter {
  private readonly intervalMs: number;
  private windowStart: number | undefined;
  private frames = 0;
  private drawTime = 0;

  /**
   * @param intervalMs How often to emit a sample, in milliseconds (default 500).
   */
  constructor(intervalMs = FPS_WINDOW_MS) {
    this.intervalMs = intervalMs;
  }

  /**
   * Record one drawn frame that started at `now` and took `drawMs` milliseconds to draw.
   *
   * @returns A sample once the sampling window has elapsed, otherwise undefined.
   */
  record(now: number, drawMs: number): FpsSample | undefined {
    if (this.windowStart === undefined) {
      this.windowStart = now;
    }
    this.frames += 1;
    this.drawTime += drawMs;
    const elapsed = now - this.windowStart;
    if (elapsed < this.intervalMs) {
      return undefined;
    }
    const sample = {
      fps: ((this.frames - 1) * 1000) / elapsed,
      frameMs: this.drawTime / this.frames,
    };
    this.reset();
    return sample;
  }

  /** Clear the current sampling window. */
  reset(): void {
    this.windowStart = undefined;
    this.frames = 0;
    this.drawTime = 0;
  }
}

/**
 * Format a throughput sample as a compact preview readout, e.g. `60 fps · 16.3 ms`.
 *
 * @param sample Sample returned by `FpsMeter.record()`, or undefined while measuring.
 */
export function formatFpsReadout(sample: FpsSample | undefined): string {
  if (!sample) {
    return '…';
  }
  const fps = sample.fps >= 10 ? Math.round(sample.fps).toString() : sample.fps.toFixed(1);
  return `${fps} fps · ${sample.frameMs.toFixed(1)} ms`;
}

const FONT_FACES = [
  { family: 'Noto Sans', file: 'NotoSans-Variable.ttf' },
  { family: 'Noto Sans KR', file: 'NotoSansKR-Variable.ttf' },
  { family: 'Noto Sans Mono', file: 'NotoSansMono-Variable.ttf' },
];

const SCENE_PARAM = 'scene';
const STYLES_ID = 'video-renderer-styles';

function injectPreviewStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLES_ID)) {
    return;
  }
  const style = document.createElement('style');
  style.id = STYLES_ID;
  style.textContent = PREVIEW_STYLES;
  document.head.append(style);
}

function injectFontFaces(): void {
  if (typeof document === 'undefined' || document.getElementById('video-renderer-fonts')) {
    return;
  }
  const style = document.createElement('style');
  style.id = 'video-renderer-fonts';
  style.textContent = FONT_FACES.map(
    ({ family, file }) =>
      `@font-face{font-family:"${family}";src:url("/fonts/${file}") format("truetype");font-weight:100 900;font-style:normal;font-display:swap;}`,
  ).join('\n');
  document.head.append(style);
}

function whenFontsReady(draw: () => void): () => void {
  if (typeof document === 'undefined' || !document.fonts) {
    return () => {};
  }
  let cancelled = false;
  const loads = FONT_FACES.map(({ family }) => document.fonts.load(`500 16px "${family}"`));
  void Promise.all(loads)
    .then(() => {
      if (!cancelled) {
        draw();
      }
    })
    .catch(() => {});
  return () => {
    cancelled = true;
  };
}

interface Clock {
  time: number;
  playing: boolean;
  lastTick: number;
  audio?: HTMLAudioElement;
  draw: () => void;
  seek: (next: number) => void;
  togglePlay: () => void;
}

interface PlaybackParams {
  video: VideoSpec;
  ctx: CanvasRenderingContext2D;
  scrub: HTMLInputElement;
  readout: HTMLSpanElement;
  fpsReadout: HTMLSpanElement;
  audio?: HTMLAudioElement;
}

function prepareCanvas(canvas: HTMLCanvasElement, video: VideoSpec): CanvasRenderingContext2D {
  canvas.width = video.width;
  canvas.height = video.height;
  canvas.style.width = '100%';
  canvas.style.height = 'auto';
  canvas.style.display = 'block';
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context');
  }
  return ctx;
}

function createButton(label: string, onClick: () => void, hint?: string): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'vp-btn';
  el.textContent = label;
  if (hint) {
    el.dataset.hint = hint;
  }
  el.addEventListener('click', onClick);
  return el;
}

function textSpan(className: string, text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}

function createControlBar(
  buttons: HTMLButtonElement[],
  scrub: HTMLInputElement,
  readout: HTMLSpanElement,
  fpsReadout: HTMLSpanElement,
): HTMLDivElement {
  const bar = document.createElement('div');
  bar.className = 'vp-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Playback controls');
  const group = document.createElement('div');
  group.className = 'vp-group';
  group.append(...buttons);
  const readouts = document.createElement('div');
  readouts.className = 'vp-readouts';
  readouts.append(readout, fpsReadout);
  bar.append(group, scrub, readouts);
  return bar;
}

function createScrubber(video: VideoSpec): HTMLInputElement {
  const scrub = document.createElement('input');
  scrub.type = 'range';
  scrub.className = 'vp-scrub';
  scrub.min = '0';
  scrub.max = String(totalFrames(video) - 1);
  scrub.step = '1';
  scrub.setAttribute('aria-label', 'Timeline');
  return scrub;
}

function createMarkerBar(markers: MarkerSource, seek: (time: number) => void): HTMLDivElement {
  const bar = document.createElement('div');
  bar.className = 'vp-markers';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Timeline markers');
  for (const [name, at] of markerEntries(markers)) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'vp-chip';
    el.title = `Jump to ${name} at ${at.toFixed(2)}s`;
    el.append(textSpan('vp-chip-name', name), textSpan('vp-chip-time', `${at.toFixed(2)}s`));
    el.addEventListener('click', () => seek(at));
    bar.append(el);
  }
  return bar;
}

function createHints(): HTMLDivElement {
  const hints = document.createElement('div');
  hints.className = 'vp-hints';
  const entries: [string[], string][] = [
    [['Space'], 'Play / pause'],
    [['←', '→'], 'Step frame'],
  ];
  for (const [keys, label] of entries) {
    const hint = document.createElement('span');
    hint.className = 'vp-hint';
    for (const key of keys) {
      const kbd = document.createElement('kbd');
      kbd.textContent = key;
      hint.append(kbd);
    }
    hint.append(document.createTextNode(label));
    hints.append(hint);
  }
  return hints;
}

function updateScrubProgress(scrub: HTMLInputElement, time: number, duration: number): void {
  const ratio = duration > 0 ? Math.max(0, Math.min(1, time / duration)) : 0;
  scrub.style.setProperty('--vp-progress', `${(ratio * 100).toFixed(2)}%`);
}

function syncAudio(audio: HTMLAudioElement | undefined, playing: boolean): void {
  if (!audio) {
    return;
  }
  if (playing) {
    void audio.play().catch(() => {});
  } else {
    audio.pause();
  }
}

function drawPlaybackFrame(params: PlaybackParams, clock: Clock, meter: FpsMeter): void {
  const { video, ctx, scrub, readout, fpsReadout } = params;
  const started = performance.now();
  renderFrame(video, ctx, clock.time);
  if (clock.playing) {
    const sample = meter.record(started, performance.now() - started);
    if (sample) {
      fpsReadout.textContent = formatFpsReadout(sample);
    }
  }
  scrub.value = String(Math.round(clock.time * video.fps));
  updateScrubProgress(scrub, clock.time, video.duration);
  readout.textContent = `${clock.time.toFixed(2)}s / ${video.duration.toFixed(2)}s`;
}

function setFpsStatus(fpsReadout: HTMLSpanElement, meter: FpsMeter, playing: boolean): void {
  meter.reset();
  fpsReadout.textContent = playing ? formatFpsReadout(undefined) : 'paused';
}

function createPlayback(params: PlaybackParams): { clock: Clock; playButton: HTMLButtonElement } {
  const { video, audio, fpsReadout } = params;
  const meter = new FpsMeter();
  const clock: Clock = {
    time: 0,
    playing: false,
    lastTick: 0,
    audio,
    draw: () => {},
    seek: () => {},
    togglePlay: () => {},
  };
  clock.draw = () => drawPlaybackFrame(params, clock, meter);
  clock.seek = (next: number) => {
    clock.time = Math.max(0, Math.min(video.duration, next));
    if (audio) {
      audio.currentTime = Math.min(clock.time, audio.duration || clock.time);
    }
    clock.draw();
  };
  const playButton = createButton('Play', () => clock.togglePlay(), 'Space');
  playButton.classList.add('vp-btn-primary');
  playButton.title = 'Play / pause (Space)';
  clock.togglePlay = () => {
    clock.playing = !clock.playing;
    playButton.textContent = clock.playing ? 'Pause' : 'Play';
    syncAudio(audio, clock.playing);
    clock.lastTick = performance.now();
    setFpsStatus(fpsReadout, meter, clock.playing);
  };
  audio?.addEventListener('ended', () => {
    clock.playing = false;
    playButton.textContent = 'Play';
    setFpsStatus(fpsReadout, meter, false);
  });
  return { clock, playButton };
}

function mountControls(options: {
  canvas: HTMLCanvasElement;
  container?: HTMLElement;
  bar: HTMLDivElement;
  markers: MarkerSource;
  seek: (time: number) => void;
}): HTMLElement[] {
  const { canvas, container, bar, markers, seek } = options;
  const target = container ?? canvas.parentElement;
  if (!target) {
    throw new Error('Canvas must have a parent element for controls');
  }
  target.append(bar);
  const elements: HTMLElement[] = [bar];
  if (markerEntries(markers).length > 0) {
    const markerBar = createMarkerBar(markers, seek);
    target.append(markerBar);
    elements.push(markerBar);
  }
  const hints = createHints();
  target.append(hints);
  elements.push(hints);
  return elements;
}

function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') {
    return true;
  }
  return target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range';
}

function isRangeInput(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement && target.type === 'range';
}

function isButtonTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.tagName === 'BUTTON';
}

function handleSpace(clock: Clock, event: KeyboardEvent): void {
  if (isButtonTarget(event.target) || isRangeInput(event.target)) {
    return;
  }
  event.preventDefault();
  clock.togglePlay();
}

function handleStep(video: VideoSpec, clock: Clock, event: KeyboardEvent, delta: number): void {
  if (isRangeInput(event.target)) {
    return;
  }
  clock.seek(clock.time + delta / video.fps);
}

function handleKeydown(video: VideoSpec, clock: Clock, event: KeyboardEvent): void {
  if (isTextEntry(event.target)) {
    return;
  }
  if (event.code === 'Space') {
    handleSpace(clock, event);
  } else if (event.code === 'ArrowLeft') {
    handleStep(video, clock, event, -1);
  } else if (event.code === 'ArrowRight') {
    handleStep(video, clock, event, 1);
  }
}

function advanceClock(video: VideoSpec, clock: Clock, now: number): void {
  if (!clock.playing) {
    clock.lastTick = now;
    return;
  }
  const next =
    clock.audio && !clock.audio.paused
      ? clock.audio.currentTime
      : clock.time + (now - clock.lastTick) / 1000;
  clock.lastTick = now;
  if (next >= video.duration) {
    clock.seek(video.duration);
    clock.togglePlay();
    return;
  }
  clock.time = Math.max(0, next);
  clock.draw();
}

function startLoop(video: VideoSpec, clock: Clock): { stop: () => void } {
  let stopped = false;
  let rafId = 0;
  const tick = (now: number) => {
    if (stopped) {
      return;
    }
    advanceClock(video, clock, now);
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
  return {
    stop() {
      stopped = true;
      cancelAnimationFrame(rafId);
    },
  };
}

function createReadout(): HTMLSpanElement {
  const readout = document.createElement('span');
  readout.className = 'vp-readout';
  return readout;
}

function createFpsReadout(): HTMLSpanElement {
  const readout = document.createElement('span');
  readout.className = 'vp-fps';
  readout.dataset.previewFps = 'true';
  readout.textContent = 'paused';
  return readout;
}

function createTransportButtons(video: VideoSpec, clock: Clock): HTMLButtonElement[] {
  const previous = createButton('◀', () => clock.seek(clock.time - 1 / video.fps));
  previous.title = 'Previous frame (←)';
  previous.setAttribute('aria-label', 'Previous frame');
  const next = createButton('▶', () => clock.seek(clock.time + 1 / video.fps));
  next.title = 'Next frame (→)';
  next.setAttribute('aria-label', 'Next frame');
  return [previous, next];
}

interface TeardownParts {
  loop: { stop: () => void };
  cancelFonts: () => void;
  onKeydown: (event: KeyboardEvent) => void;
  scrub: HTMLInputElement;
  onScrub: () => void;
  audio?: HTMLAudioElement;
  controls: HTMLElement[];
  destroyActions: () => void;
}

function createTeardown(parts: TeardownParts): () => void {
  return () => {
    parts.loop.stop();
    parts.cancelFonts();
    window.removeEventListener('keydown', parts.onKeydown);
    parts.scrub.removeEventListener('input', parts.onScrub);
    parts.audio?.pause();
    parts.destroyActions();
    for (const element of parts.controls) {
      element.remove();
    }
  };
}

function attachActions(
  canvas: HTMLCanvasElement,
  options: PreviewOptions,
  controls: HTMLElement[],
  currentTime: () => number,
): { buttons: HTMLButtonElement[]; destroy: () => void } {
  const actions = createPreviewActions({ canvas, scene: options.scene, currentTime });
  const target = options.controlsContainer ?? canvas.parentElement;
  target?.append(actions.statusBar);
  controls.push(actions.statusBar);
  return { buttons: actions.buttons, destroy: actions.destroy };
}

interface MountedControls {
  clock: Clock;
  scrub: HTMLInputElement;
  onScrub: () => void;
  audio?: HTMLAudioElement;
  controls: HTMLElement[];
  destroyActions: () => void;
}

function mountPreviewControls(
  canvas: HTMLCanvasElement,
  video: VideoSpec,
  options: PreviewOptions,
  ctx: CanvasRenderingContext2D,
): MountedControls {
  const audio = options.audioUrl ? new Audio(options.audioUrl) : undefined;
  const scrub = createScrubber(video);
  const readout = createReadout();
  const fpsReadout = createFpsReadout();
  const { clock, playButton } = createPlayback({ video, ctx, scrub, readout, fpsReadout, audio });
  const transport = createTransportButtons(video, clock);
  const onScrub = () => clock.seek(Number(scrub.value) / video.fps);
  scrub.addEventListener('input', onScrub);
  const controls = mountControls({
    canvas,
    container: options.controlsContainer,
    bar: createControlBar([playButton, ...transport], scrub, readout, fpsReadout),
    markers: options.markers ?? video.markers ?? {},
    seek: clock.seek,
  });
  const actions = attachActions(canvas, options, controls, () => clock.time);
  controls[0]?.append(...actions.buttons);
  return { clock, scrub, onScrub, audio, controls, destroyActions: actions.destroy };
}

function diagnosticSummaryLabel(count: number, severity: 'error' | 'warning'): string {
  return `${count} ${severity}${count === 1 ? '' : 's'}`;
}

function createDiagnosticItem(
  diagnostic: Diagnostic,
  seek: (time: number) => void,
): HTMLButtonElement {
  const button = createButton('', () => {
    if (diagnostic.time !== undefined) {
      seek(diagnostic.time);
    }
  });
  button.className = `vp-diagnostic vp-diagnostic-${diagnostic.severity}`;
  button.dataset.severity = diagnostic.severity;
  button.dataset.kind = diagnostic.kind;
  if (diagnostic.time !== undefined) {
    button.dataset.time = String(diagnostic.time);
  }
  button.append(
    textSpan(
      'vp-diagnostic-line',
      `${diagnostic.severity} · ${diagnostic.kind} · ${diagnostic.message}`,
    ),
  );
  if (diagnostic.hint) {
    button.append(textSpan('vp-diagnostic-hint', diagnostic.hint));
  }
  return button;
}

function createDiagnosticsSummary(diagnostics: readonly Diagnostic[]): HTMLDivElement {
  const summary = document.createElement('div');
  summary.className = 'vp-diagnostics-summary';
  for (const severity of ['error', 'warning'] as const) {
    const count = diagnostics.filter((item) => item.severity === severity).length;
    if (count > 0) {
      summary.append(
        textSpan(
          `vp-diagnostics-badge vp-diagnostic-${severity}`,
          diagnosticSummaryLabel(count, severity),
        ),
      );
    }
  }
  return summary;
}

function createDiagnosticsPanel(
  diagnostics: readonly Diagnostic[],
  seek: (time: number) => void,
): HTMLDivElement | undefined {
  if (diagnostics.length === 0) {
    return undefined;
  }
  const panel = document.createElement('div');
  panel.className = 'vp-diagnostics';
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', 'Authoring diagnostics');
  panel.append(createDiagnosticsSummary(diagnostics));
  for (const diagnostic of diagnostics) {
    panel.append(createDiagnosticItem(diagnostic, seek));
  }
  return panel;
}

function mountDiagnosticsPanel(
  canvas: HTMLCanvasElement,
  video: VideoSpec,
  options: PreviewOptions,
  mounted: MountedControls,
): void {
  if (options.diagnostics === false) {
    return;
  }
  const target = options.controlsContainer ?? canvas.parentElement;
  if (!target) {
    return;
  }
  const panel = createDiagnosticsPanel(validateVideo(video), mounted.clock.seek);
  if (panel) {
    target.append(panel);
    mounted.controls.push(panel);
  }
}

/**
 * Mount an interactive browser preview with scrubbing, frame stepping and audio sync.
 *
 * Adds play/pause (`Space`), frame stepping (`←`/`→`), a frame-accurate scrubber,
 * marker jump buttons, Render and Still buttons, optional audio-clock playback, and a
 * live fps/frame-time readout measured in the browser while playing (preview-only;
 * never drawn into rendered video).
 *
 * @param canvas Canvas element to render into.
 * @param video Video to preview.
 * @param options Audio URL, marker overrides, controls container, and scene name.
 *
 * @example
 * ```ts
 * import { mountPreview } from '@video/renderer/preview';
 * import video from './video.ts';
 *
 * const canvas = document.getElementById('stage') as HTMLCanvasElement;
 * const preview = mountPreview(canvas, video);
 * // later: preview.destroy();
 * ```
 */
export function mountPreview(
  canvas: HTMLCanvasElement,
  video: VideoSpec,
  options: PreviewOptions = {},
): PreviewHandle {
  injectFontFaces();
  injectPreviewStyles();
  const ctx = prepareCanvas(canvas, video);
  const mounted = mountPreviewControls(canvas, video, options, ctx);
  mountDiagnosticsPanel(canvas, video, options, mounted);
  const { clock } = mounted;
  const onKeydown = (event: KeyboardEvent) => handleKeydown(video, clock, event);
  window.addEventListener('keydown', onKeydown);
  const loop = startLoop(video, clock);
  const cancelFonts = whenFontsReady(clock.draw);
  clock.draw();
  const destroy = createTeardown({
    loop,
    cancelFonts,
    onKeydown,
    scrub: mounted.scrub,
    onScrub: mounted.onScrub,
    audio: mounted.audio,
    controls: mounted.controls,
    destroyActions: mounted.destroyActions,
  });
  return { destroy };
}

function resolveInitialScene(scenes: PreviewScene[], fallback: string): string {
  if (typeof window === 'undefined') {
    return fallback;
  }
  const requested = new URLSearchParams(window.location.search).get(SCENE_PARAM);
  return requested && scenes.some((scene) => scene.name === requested) ? requested : fallback;
}

function writeSceneParam(name: string): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) {
    return;
  }
  const url = new URL(window.location.href);
  url.searchParams.set(SCENE_PARAM, name);
  window.history.replaceState(null, '', url);
}

function styleSceneTab(tab: HTMLButtonElement, active: boolean): void {
  tab.setAttribute('aria-selected', String(active));
}

interface SceneSwitcher {
  bar: HTMLDivElement;
  tabs: Map<string, HTMLButtonElement>;
}

function createSceneSwitcher(
  scenes: PreviewScene[],
  active: string,
  onSelect: (name: string) => void,
): SceneSwitcher {
  const bar = document.createElement('div');
  bar.className = 'vp-scenes';
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-label', 'Scenes');
  const tabs = new Map<string, HTMLButtonElement>();
  for (const scene of scenes) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'vp-scene';
    tab.textContent = scene.name;
    tab.dataset.scene = scene.name;
    tab.setAttribute('role', 'tab');
    styleSceneTab(tab, scene.name === active);
    tab.addEventListener('click', () => onSelect(scene.name));
    tabs.set(scene.name, tab);
    bar.append(tab);
  }
  return { bar, tabs };
}

function validateScenes(scenes: PreviewScene[]): Set<string> {
  if (scenes.length === 0) {
    throw new Error('mountPreviewScenes requires at least one scene');
  }
  const names = new Set(scenes.map((scene) => scene.name));
  if (names.size !== scenes.length) {
    throw new Error('Scene names must be unique');
  }
  for (const scene of scenes) {
    if (!scene.video && !scene.load) {
      throw new Error(`Scene "${scene.name}" requires a video or load function`);
    }
  }
  return names;
}

async function loadSceneVideo(
  scene: PreviewScene,
  cache: Map<string, VideoSpec>,
): Promise<VideoSpec> {
  if (scene.video) {
    return scene.video;
  }
  const cached = cache.get(scene.name);
  if (cached) {
    return cached;
  }
  if (!scene.load) {
    throw new Error(`Scene "${scene.name}" has no loader`);
  }
  const video = await resolveScene(await scene.load());
  cache.set(scene.name, video);
  return video;
}

function defaultSceneName(scenes: PreviewScene[], requested?: string): string {
  return requested && scenes.some((scene) => scene.name === requested)
    ? requested
    : scenes[0]!.name;
}

interface SceneSwitcherCallbacks {
  active: string;
  onSelect: (name: string) => void;
}

function mountSceneSwitcher(
  canvas: HTMLCanvasElement,
  scenes: PreviewScene[],
  preview: PreviewScenesOptions,
  callbacks: SceneSwitcherCallbacks,
): SceneSwitcher | undefined {
  if (scenes.length <= 1) {
    return undefined;
  }
  const target = preview.controlsContainer ?? canvas.parentElement;
  if (!target) {
    throw new Error('Canvas must have a parent element for the scene switcher');
  }
  const switcher = createSceneSwitcher(scenes, callbacks.active, callbacks.onSelect);
  target.prepend(switcher.bar);
  return switcher;
}

function updateSceneTabs(switcher: SceneSwitcher | undefined, active: string): void {
  if (!switcher) {
    return;
  }
  for (const [name, tab] of switcher.tabs) {
    styleSceneTab(tab, name === active);
  }
}

interface SceneMounter {
  mount(name: string): Promise<void>;
  destroy(): void;
}

function createSceneMounter(
  canvas: HTMLCanvasElement,
  scenes: PreviewScene[],
  options: PreviewScenesOptions,
): SceneMounter {
  let handle: PreviewHandle | undefined;
  let generation = 0;
  const loaded = new Map<string, VideoSpec>();
  return {
    async mount(name) {
      const token = ++generation;
      const scene = scenes.find((item) => item.name === name)!;
      let video: VideoSpec;
      try {
        video = await loadSceneVideo(scene, loaded);
      } catch (error) {
        console.error(`Failed to load scene "${scene.name}":`, error);
        return;
      }
      if (token !== generation) {
        return;
      }
      handle?.destroy();
      handle = mountPreview(canvas, video, { ...options, scene: name });
    },
    destroy() {
      generation += 1;
      handle?.destroy();
      handle = undefined;
    },
  };
}

/**
 * Mount a project preview with scene tabs that swap the active video without reloading.
 *
 * The selected scene is reflected in the URL as `?scene=<name>`; a single scene mounts
 * without a switcher bar.
 *
 * @param canvas Canvas element to render into.
 * @param scenes Named scenes to make available in the switcher.
 * @param options Audio URL, marker overrides, controls container, and default scene.
 *
 * @example
 * ```ts
 * import { mountPreviewScenes } from '@video/renderer/preview';
 *
 * const canvas = document.getElementById('stage') as HTMLCanvasElement;
 * mountPreviewScenes(canvas, [
 *   { name: 'main', video: mainVideo },
 *   { name: 'walk', video: walkVideo },
 * ]);
 * ```
 */
export function mountPreviewScenes(
  canvas: HTMLCanvasElement,
  scenes: PreviewScene[],
  options: PreviewScenesOptions = {},
): PreviewScenesHandle {
  const names = validateScenes(scenes);
  injectFontFaces();
  injectPreviewStyles();
  let activeName = resolveInitialScene(scenes, defaultSceneName(scenes, options.defaultScene));
  let switcher: SceneSwitcher | undefined;
  const mounter = createSceneMounter(canvas, scenes, options);
  const select = (name: string): void => {
    if (!names.has(name) || name === activeName) {
      return;
    }
    activeName = name;
    updateSceneTabs(switcher, activeName);
    writeSceneParam(activeName);
    void mounter.mount(activeName);
  };
  switcher = mountSceneSwitcher(canvas, scenes, options, { active: activeName, onSelect: select });
  writeSceneParam(activeName);
  void mounter.mount(activeName);
  return {
    select,
    active: () => activeName,
    destroy() {
      mounter.destroy();
      switcher?.bar.remove();
      switcher = undefined;
    },
  };
}
