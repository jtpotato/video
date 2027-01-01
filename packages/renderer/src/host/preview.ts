/** @layout Interactive browser preview: scrub, step, timeline tracks, scene switcher */

import { type Diagnostic, validateVideo } from '../core/diagnostics.ts';
import type { Frame } from '../core/frame.ts';
import { resolveScene, type SceneValue } from '../core/scene-definition.ts';
import type { MarkerSource } from '../core/timeline.ts';
import { filmRequest, renderFrame, type VideoSpec } from '../core/video.ts';
import { createFilmGrader, type FilmGrader } from '../draw/film-webgl.ts';
import type { FilmLook } from '../draw/film.ts';
import { clearMeasureCache } from '../draw/text.ts';
import { PREVIEW_STYLES } from './preview-styles.ts';
import {
  buildPreviewTimeline,
  mountPreviewUi,
  type PreviewSceneTab,
  type PreviewUiHandle,
  type PreviewUiPatch,
} from './preview-ui.ts';

export interface PreviewOptions {
  audioUrl?: string;
  markers?: MarkerSource;
  controlsContainer?: HTMLElement;
  scene?: string;
  diagnostics?: boolean;
  scenes?: PreviewSceneTab[];
  onSelectScene?: (name: string) => void;
}

export interface PreviewHandle {
  destroy(): void;
}

export interface PreviewScene {
  name: string;
  video?: VideoSpec;
  load?: () => Promise<SceneValue>;
}

export interface PreviewScenesOptions extends PreviewOptions {
  defaultScene?: string;
}

export interface PreviewScenesHandle {
  select(name: string): void;
  active(): string;
  destroy(): void;
}

export interface FpsSample {
  fps: number;
  frameMs: number;
}

const FPS_WINDOW_MS = 500;

export class FpsMeter {
  private readonly intervalMs: number;
  private windowStart: number | undefined;
  private frames = 0;
  private drawTime = 0;

  constructor(intervalMs = FPS_WINDOW_MS) {
    this.intervalMs = intervalMs;
  }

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

  reset(): void {
    this.windowStart = undefined;
    this.frames = 0;
    this.drawTime = 0;
  }
}

export function formatFpsReadout(sample: FpsSample | undefined): string {
  if (!sample) {
    return '…';
  }
  const fps = sample.fps >= 10 ? Math.round(sample.fps).toString() : sample.fps.toFixed(1);
  return `${fps} fps · ${sample.frameMs.toFixed(1)} ms`;
}

const FONT_FACES = [
  { family: 'Instrument Serif', file: 'InstrumentSerif-Regular.ttf', weight: '400' },
  { family: 'Noto Sans', file: 'NotoSans-Variable.ttf', weight: '100 900' },
  { family: 'Noto Sans KR', file: 'NotoSansKR-Variable.ttf', weight: '100 900' },
  { family: 'Noto Sans Mono', file: 'NotoSansMono-Variable.ttf', weight: '100 900' },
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
    ({ family, file, weight }) =>
      `@font-face{font-family:"${family}";src:url("/fonts/${file}") format("truetype");font-weight:${weight};font-style:normal;font-display:swap;}`,
  ).join('\n');
  document.head.append(style);
}

function whenFontsReady(draw: () => void): () => void {
  if (typeof document === 'undefined' || !document.fonts) {
    return () => {};
  }
  let cancelled = false;
  document.fonts.addEventListener('loadingdone', clearMeasureCache);
  const loads = FONT_FACES.map(({ family }) => document.fonts.load(`400 16px "${family}"`));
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

interface GradeState {
  canvas: HTMLCanvasElement;
  grader: FilmGrader;
  look: FilmLook;
}

interface PreviewRenderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  scene: HTMLCanvasElement;
  sceneCtx: CanvasRenderingContext2D;
  grade?: GradeState;
  draw(time: number): void;
  dispose(): void;
}

function prepareCanvas(canvas: HTMLCanvasElement, video: VideoSpec): CanvasRenderingContext2D {
  canvas.width = video.width;
  canvas.height = video.height;
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.minHeight = '0';
  canvas.style.objectFit = 'contain';
  canvas.style.display = 'block';
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Preview canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context');
  }
  return ctx;
}

function createGradeState(width: number, height: number, look: FilmLook): GradeState {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    return { canvas, grader: createFilmGrader(canvas, look), look };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Preview needs a GPU-backed WebGL2 context for the film look: ${reason}`, {
      cause: error,
    });
  }
}

function graderFor(grade: GradeState, look: FilmLook): FilmGrader {
  if (grade.look === look) {
    return grade.grader;
  }
  const canvas = document.createElement('canvas');
  canvas.width = grade.canvas.width;
  canvas.height = grade.canvas.height;
  const grader = createFilmGrader(canvas, look);
  grade.grader.dispose();
  grade.canvas = canvas;
  grade.grader = grader;
  grade.look = look;
  return grader;
}

function gradeSource(
  renderer: PreviewRenderer,
  video: VideoSpec,
  time: number,
  frame: Frame,
): CanvasImageSource {
  const grade = renderer.grade;
  if (!grade) {
    return renderer.scene;
  }
  const request = filmRequest(video, time, frame);
  if (!request) {
    return renderer.scene;
  }
  const grader = graderFor(grade, request.look);
  grader.grade(
    renderer.scene,
    request.seed,
    request,
    frame.hasOverlay ? (frame.typeOverlay?.canvas as TexImageSource | undefined) : undefined,
  );
  return grade.canvas;
}

function createPreviewRenderer(canvas: HTMLCanvasElement, video: VideoSpec): PreviewRenderer {
  const ctx = prepareCanvas(canvas, video);
  const scene = document.createElement('canvas');
  scene.width = video.width;
  scene.height = video.height;
  const sceneCtx = scene.getContext('2d');
  if (!sceneCtx) {
    throw new Error('Could not acquire 2D scene canvas context');
  }
  const grade =
    video.look === undefined ? undefined : createGradeState(video.width, video.height, video.look);
  const renderer: PreviewRenderer = {
    canvas,
    ctx,
    scene,
    sceneCtx,
    grade,
    draw(time) {
      const frame = renderFrame(video, sceneCtx, time);
      const source = gradeSource(renderer, video, time, frame);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(source, 0, 0);
    },
    dispose() {
      grade?.grader.dispose();
    },
  };
  return renderer;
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

function handleArrow(
  video: VideoSpec,
  clock: Clock,
  event: KeyboardEvent,
  direction: 1 | -1,
): void {
  if (isRangeInput(event.target)) {
    return;
  }
  event.preventDefault();
  const frames = event.shiftKey ? 10 : 1;
  clock.seek(clock.time + (direction * frames) / video.fps);
}

function handleKeydown(video: VideoSpec, clock: Clock, event: KeyboardEvent): void {
  if (isTextEntry(event.target)) {
    return;
  }
  if (event.code === 'Space') {
    handleSpace(clock, event);
    return;
  }
  if (event.code === 'ArrowLeft') {
    handleArrow(video, clock, event, -1);
    return;
  }
  if (event.code === 'ArrowRight') {
    handleArrow(video, clock, event, 1);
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

interface PlaybackDeps {
  renderer: PreviewRenderer;
  audio?: HTMLAudioElement;
  notify(patch: PreviewUiPatch): void;
}

function seekClock(
  video: VideoSpec,
  audio: HTMLAudioElement | undefined,
  clock: Clock,
  next: number,
): void {
  clock.time = Math.max(0, Math.min(video.duration, next));
  if (audio) {
    audio.currentTime = Math.min(clock.time, audio.duration || clock.time);
  }
  clock.draw();
}

function createPlayback(video: VideoSpec, deps: PlaybackDeps): Clock {
  const { renderer, audio, notify } = deps;
  const meter = new FpsMeter();
  let fpsText = 'paused';
  const clock: Clock = {
    time: 0,
    playing: false,
    lastTick: 0,
    audio,
    draw: () => {},
    seek: (next) => seekClock(video, audio, clock, next),
    togglePlay: () => {},
  };
  clock.draw = () => {
    const started = performance.now();
    renderer.draw(clock.time);
    if (clock.playing) {
      const sample = meter.record(started, performance.now() - started);
      if (sample) {
        fpsText = formatFpsReadout(sample);
      }
    }
    notify({ time: clock.time, fpsText });
  };
  const setPlaying = (playing: boolean) => {
    clock.playing = playing;
    syncAudio(audio, playing);
    clock.lastTick = performance.now();
    meter.reset();
    fpsText = playing ? formatFpsReadout(undefined) : 'paused';
    notify({ playing, fpsText });
  };
  clock.togglePlay = () => setPlaying(!clock.playing);
  audio?.addEventListener('ended', () => setPlaying(false));
  return clock;
}

interface DiagnosticHandles {
  panel?: HTMLDivElement;
  destroy(): void;
}

function diagnosticSummaryLabel(count: number, severity: 'error' | 'warning'): string {
  return `${count} ${severity}${count === 1 ? '' : 's'}`;
}

function createDiagnosticItem(
  diagnostic: Diagnostic,
  seek: (time: number) => void,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `vp-diagnostic vp-diagnostic-${diagnostic.severity}`;
  button.dataset.severity = diagnostic.severity;
  button.dataset.kind = diagnostic.kind;
  if (diagnostic.time !== undefined) {
    button.dataset.time = String(diagnostic.time);
  }
  button.addEventListener('click', () => {
    if (diagnostic.time !== undefined) {
      seek(diagnostic.time);
    }
  });
  const line = document.createElement('span');
  line.className = 'vp-diagnostic-line';
  line.textContent = `${diagnostic.severity} · ${diagnostic.kind} · ${diagnostic.message}`;
  button.append(line);
  if (diagnostic.hint) {
    const hint = document.createElement('span');
    hint.className = 'vp-diagnostic-hint';
    hint.textContent = diagnostic.hint;
    button.append(hint);
  }
  return button;
}

function createDiagnosticsSummary(diagnostics: readonly Diagnostic[]): HTMLDivElement {
  const summary = document.createElement('div');
  summary.className = 'vp-diagnostics-summary';
  for (const severity of ['error', 'warning'] as const) {
    const count = diagnostics.filter((item) => item.severity === severity).length;
    if (count > 0) {
      const badge = document.createElement('span');
      badge.className = `vp-diagnostics-badge vp-diagnostic-${severity}`;
      badge.textContent = diagnosticSummaryLabel(count, severity);
      summary.append(badge);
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
  target: HTMLElement,
  video: VideoSpec,
  options: PreviewOptions,
  seek: (time: number) => void,
): DiagnosticHandles {
  if (options.diagnostics === false) {
    return { destroy() {} };
  }
  const panel = createDiagnosticsPanel(validateVideo(video), seek);
  if (!panel) {
    return { destroy() {} };
  }
  target.append(panel);
  return {
    panel,
    destroy() {
      panel.remove();
    },
  };
}

interface ControlsTarget {
  target: HTMLElement;
  destroy(): void;
}

function resolveControlsTarget(canvas: HTMLCanvasElement, options: PreviewOptions): ControlsTarget {
  if (options.controlsContainer) {
    return { target: options.controlsContainer, destroy() {} };
  }
  const parent = canvas.parentElement;
  if (!parent) {
    throw new Error('Canvas must have a parent element for controls');
  }
  const host = document.createElement('div');
  host.className = 'vp-mount';
  parent.append(host);
  return {
    target: host,
    destroy() {
      host.remove();
    },
  };
}

function mountControlsUi(
  target: HTMLElement,
  video: VideoSpec,
  options: PreviewOptions,
  clock: Clock,
): PreviewUiHandle {
  return mountPreviewUi({
    target,
    timeline: buildPreviewTimeline(video, options.markers ?? video.markers ?? {}),
    scene: options.scene,
    scenes: options.scenes,
    onPlayToggle: () => clock.togglePlay(),
    onStep: (frames) => clock.seek(clock.time + frames / video.fps),
    onSeek: (time) => clock.seek(time),
    onSelectScene: options.onSelectScene,
  });
}

export function mountPreview(
  canvas: HTMLCanvasElement,
  video: VideoSpec,
  options: PreviewOptions = {},
): PreviewHandle {
  injectFontFaces();
  injectPreviewStyles();
  const renderer = createPreviewRenderer(canvas, video);
  const audio = options.audioUrl ? new Audio(options.audioUrl) : undefined;
  let ui: PreviewUiHandle | undefined;
  const clock = createPlayback(video, {
    renderer,
    audio,
    notify: (patch) => ui?.update(patch),
  });
  const target = resolveControlsTarget(canvas, options);
  ui = mountControlsUi(target.target, video, options, clock);
  const diagnostics = mountDiagnosticsPanel(target.target, video, options, clock.seek);
  const onKeydown = (event: KeyboardEvent) => handleKeydown(video, clock, event);
  window.addEventListener('keydown', onKeydown);
  const loop = startLoop(video, clock);
  const cancelFonts = whenFontsReady(clock.draw);
  clock.draw();
  return {
    destroy() {
      loop.stop();
      cancelFonts();
      window.removeEventListener('keydown', onKeydown);
      audio?.pause();
      diagnostics.destroy();
      ui?.destroy();
      ui = undefined;
      target.destroy();
      renderer.dispose();
    },
  };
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

interface SceneSwitch {
  tabs(): PreviewSceneTab[];
  select(name: string): void;
}

interface SceneMounter {
  mount(name: string): Promise<void>;
  destroy(): void;
}

function createSceneMounter(
  canvas: HTMLCanvasElement,
  scenes: PreviewScene[],
  options: PreviewScenesOptions,
  switcher: SceneSwitch,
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
      handle = mountPreview(canvas, video, {
        ...options,
        scene: name,
        scenes: switcher.tabs(),
        onSelectScene: switcher.select,
      });
    },
    destroy() {
      generation += 1;
      handle?.destroy();
      handle = undefined;
    },
  };
}

export function mountPreviewScenes(
  canvas: HTMLCanvasElement,
  scenes: PreviewScene[],
  options: PreviewScenesOptions = {},
): PreviewScenesHandle {
  const names = validateScenes(scenes);
  injectFontFaces();
  injectPreviewStyles();
  let activeName = resolveInitialScene(scenes, defaultSceneName(scenes, options.defaultScene));
  const switcher: SceneSwitch = {
    tabs: () => scenes.map((scene) => ({ name: scene.name, active: scene.name === activeName })),
    select: (name) => {
      if (!names.has(name) || name === activeName) {
        return;
      }
      activeName = name;
      writeSceneParam(activeName);
      void mounter.mount(activeName);
    },
  };
  const mounter = createSceneMounter(canvas, scenes, options, switcher);
  writeSceneParam(activeName);
  void mounter.mount(activeName);
  return {
    select: (name) => switcher.select(name),
    active: () => activeName,
    destroy() {
      mounter.destroy();
    },
  };
}
