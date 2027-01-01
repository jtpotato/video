/** @layout Interactive browser preview: scrub, step, marker buttons, audio sync, scene switcher */

import { type Diagnostic, validateVideo } from '../core/diagnostics.ts';
import type { Frame } from '../core/frame.ts';
import { resolveScene, type SceneValue } from '../core/scene-definition.ts';
import { markerEntries, type MarkerSource } from '../core/timeline.ts';
import { filmRequest, renderFrame, totalFrames, type VideoSpec } from '../core/video.ts';
import { createFilmGrader, type FilmGrader } from '../draw/film-webgl.ts';
import type { FilmLook } from '../draw/film.ts';
import { clearMeasureCache } from '../draw/text.ts';
import { createPreviewActions } from './preview-actions.ts';
import { PREVIEW_STYLES } from './preview-styles.ts';

export interface PreviewOptions {
  audioUrl?: string;
  markers?: MarkerSource;
  controlsContainer?: HTMLElement;
  scene?: string;
  diagnostics?: boolean;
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
const OPEN_ENDPOINT = '/__preview/open';
const OPEN_STATUS_MS = 3200;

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

interface PlaybackParams {
  video: VideoSpec;
  renderer: PreviewRenderer;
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
  const { video, renderer, scrub, readout, fpsReadout } = params;
  const started = performance.now();
  renderer.draw(clock.time);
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

interface OpenSceneStatus {
  available?: boolean;
  scene?: string;
  file?: string;
  command?: string;
  reason?: string;
  error?: string;
  ok?: boolean;
}

interface OpenUi {
  button: HTMLButtonElement;
  status: HTMLSpanElement;
  destroyed: boolean;
  pending: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

interface OpenControl {
  elements: HTMLElement[];
  destroy(): void;
}

function openFailureText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith('Could not open VS Code')
    ? message
    : `Could not open VS Code: ${message}`;
}

async function readOpenJson(response: Response): Promise<OpenSceneStatus> {
  try {
    return (await response.json()) as OpenSceneStatus;
  } catch {
    return {};
  }
}

async function postOpenScene(scene: string | undefined): Promise<OpenSceneStatus> {
  const response = await fetch(OPEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(scene ? { scene } : {}),
  });
  const data = await readOpenJson(response);
  if (!response.ok || !data.ok) {
    throw new Error(data.error ?? `Open request failed (${response.status})`);
  }
  return data;
}

async function probeOpenScene(scene: string | undefined): Promise<OpenSceneStatus> {
  const query = scene ? `?scene=${encodeURIComponent(scene)}` : '';
  const response = await fetch(`${OPEN_ENDPOINT}${query}`);
  const data = await readOpenJson(response);
  if (!response.ok) {
    throw new Error(data.error ?? 'Open in VS Code needs the dev preview server');
  }
  return data;
}

function setOpenNote(ui: OpenUi, text: string, tone?: 'ok' | 'error'): void {
  ui.status.textContent = text;
  if (tone) {
    ui.status.dataset.tone = tone;
  } else {
    delete ui.status.dataset.tone;
  }
  if (ui.timer) {
    clearTimeout(ui.timer);
    ui.timer = undefined;
  }
  if (!text) {
    return;
  }
  ui.timer = setTimeout(() => setOpenNote(ui, ''), OPEN_STATUS_MS);
}

function disableOpen(ui: OpenUi, reason: string): void {
  ui.button.disabled = true;
  ui.button.title = reason;
}

async function runOpenScene(ui: OpenUi, scene: string | undefined): Promise<void> {
  if (ui.pending || ui.destroyed) {
    return;
  }
  ui.pending = true;
  ui.button.disabled = true;
  try {
    const data = await postOpenScene(scene);
    setOpenNote(ui, `Opened ${data.file ?? 'scene'} in VS Code`, 'ok');
  } catch (error) {
    setOpenNote(ui, openFailureText(error), 'error');
  } finally {
    ui.pending = false;
    if (!ui.destroyed) {
      ui.button.disabled = false;
    }
  }
}

async function probeOpen(ui: OpenUi, scene: string | undefined): Promise<void> {
  try {
    const data = await probeOpenScene(scene);
    if (ui.destroyed) {
      return;
    }
    if (data.available === false) {
      disableOpen(ui, data.reason ?? 'VS Code is not available on the dev server machine');
      return;
    }
    if (data.file) {
      ui.button.title = `Open ${data.file} in VS Code`;
    }
  } catch (error) {
    if (!ui.destroyed) {
      disableOpen(ui, openFailureText(error));
    }
  }
}

function createOpenControl(scene: string | undefined): OpenControl {
  const status = document.createElement('span');
  status.className = 'vp-open-status';
  status.dataset.previewOpenStatus = 'true';
  status.setAttribute('role', 'status');
  const button = createButton('Open in VS Code', () => {});
  button.dataset.previewAction = 'open-in-editor';
  button.title = 'Open the current scene file in VS Code';
  const ui: OpenUi = { button, status, destroyed: false, pending: false };
  button.addEventListener('click', () => void runOpenScene(ui, scene));
  void probeOpen(ui, scene);
  return {
    elements: [button, status],
    destroy() {
      ui.destroyed = true;
      if (ui.timer) {
        clearTimeout(ui.timer);
        ui.timer = undefined;
      }
    },
  };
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
  destroyOpen: () => void;
  disposeRenderer: () => void;
}

function createTeardown(parts: TeardownParts): () => void {
  return () => {
    parts.loop.stop();
    parts.cancelFonts();
    window.removeEventListener('keydown', parts.onKeydown);
    parts.scrub.removeEventListener('input', parts.onScrub);
    parts.audio?.pause();
    parts.destroyActions();
    parts.destroyOpen();
    parts.disposeRenderer();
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

function attachBarControls(
  canvas: HTMLCanvasElement,
  options: PreviewOptions,
  controls: HTMLElement[],
  currentTime: () => number,
): { destroyActions: () => void; destroyOpen: () => void } {
  const actions = attachActions(canvas, options, controls, currentTime);
  controls[0]?.append(...actions.buttons);
  const open = createOpenControl(options.scene);
  controls[0]?.append(...open.elements);
  return { destroyActions: actions.destroy, destroyOpen: open.destroy };
}

interface MountedControls {
  clock: Clock;
  scrub: HTMLInputElement;
  onScrub: () => void;
  audio?: HTMLAudioElement;
  controls: HTMLElement[];
  destroyActions: () => void;
  destroyOpen: () => void;
}

function mountPreviewControls(
  canvas: HTMLCanvasElement,
  video: VideoSpec,
  options: PreviewOptions,
  renderer: PreviewRenderer,
): MountedControls {
  const audio = options.audioUrl ? new Audio(options.audioUrl) : undefined;
  const scrub = createScrubber(video);
  const readout = createReadout();
  const fpsReadout = createFpsReadout();
  const { clock, playButton } = createPlayback({
    video,
    renderer,
    scrub,
    readout,
    fpsReadout,
    audio,
  });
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
  const barControls = attachBarControls(canvas, options, controls, () => clock.time);
  return { clock, scrub, onScrub, audio, controls, ...barControls };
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

export function mountPreview(
  canvas: HTMLCanvasElement,
  video: VideoSpec,
  options: PreviewOptions = {},
): PreviewHandle {
  injectFontFaces();
  injectPreviewStyles();
  const renderer = createPreviewRenderer(canvas, video);
  const mounted = mountPreviewControls(canvas, video, options, renderer);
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
    destroyOpen: mounted.destroyOpen,
    disposeRenderer: () => renderer.dispose(),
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
