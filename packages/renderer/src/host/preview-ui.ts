/** @layout Preact preview chrome: transport, timeline tracks, render and editor actions */

import { type ComponentChildren, h, render } from 'preact';

import { type Scene, type SceneTreeEntry, walkSceneTree } from '../core/scene.ts';
import {
  LAYER_TIMING,
  markerEntries,
  type MarkerSource,
  resolveMarkerTime,
  type TimedLayer,
} from '../core/timeline.ts';
import type { VideoSpec } from '../core/video.ts';

const RENDER_ENDPOINT = '/__preview/render';
const OPEN_ENDPOINT = '/__preview/open';
const OPEN_STATUS_MS = 3200;
const RENDER_POLL_MS = 300;

export interface TimelineMarker {
  name: string;
  time: number;
}

export interface TimelineElement {
  name: string;
  start: number;
  end: number;
}

export interface PreviewTimeline {
  duration: number;
  fps: number;
  markers: TimelineMarker[];
  elements: TimelineElement[];
}

export interface PreviewSceneTab {
  name: string;
  active: boolean;
}

export interface PreviewUiOptions {
  target: HTMLElement;
  timeline: PreviewTimeline;
  scene?: string;
  scenes?: PreviewSceneTab[];
  onPlayToggle(): void;
  onStep(frames: number): void;
  onSeek(time: number): void;
  onSelectScene?(name: string): void;
}

export interface PreviewUiPatch {
  time?: number;
  playing?: boolean;
  fpsText?: string;
}

export interface PreviewUiHandle {
  update(patch: PreviewUiPatch): void;
  destroy(): void;
}

interface RenderJob {
  id: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
  rendered: number;
  total?: number;
  elapsedMs: number;
  fps?: number;
  fileName?: string;
  fileUrl?: string;
  downloadUrl?: string;
  error?: string;
}

interface OpenStatus {
  available?: boolean;
  file?: string;
  reason?: string;
  error?: string;
  ok?: boolean;
}

interface RenderResult {
  videoUrl?: string;
  downloadUrl?: string;
  fileName?: string;
}

interface RenderState {
  running: boolean;
  status: string;
  tone?: 'ok' | 'error';
  result?: RenderResult;
}

interface OpenState {
  disabled: boolean;
  pending: boolean;
  title: string;
  status: string;
  tone?: 'ok' | 'error';
}

interface UiState {
  time: number;
  playing: boolean;
  fpsText: string;
  render: RenderState;
  open: OpenState;
}

interface UiCallbacks {
  play(): void;
  step(frames: number): void;
  seek(time: number): void;
  render(): void;
  cancel(): void;
  open(): void;
  selectScene(name: string): void;
}

interface ViewProps {
  timeline: PreviewTimeline;
  scenes?: PreviewSceneTab[];
  state: UiState;
  actions: UiCallbacks;
}

function clampTime(time: number, duration: number): number {
  return Math.max(0, Math.min(duration, time));
}

function sceneElement(
  scene: Scene,
  duration: number,
  markers: MarkerSource,
  fallback: string,
): TimelineElement | undefined {
  const start = clampTime(resolveMarkerTime(scene.in ?? 0, markers), duration);
  const rawEnd = scene.out === undefined ? duration : resolveMarkerTime(scene.out, markers);
  const end = clampTime(rawEnd, duration);
  if (end <= start) {
    return undefined;
  }
  return { name: scene.name ?? fallback, start, end };
}

function layerElement(
  entry: SceneTreeEntry,
  duration: number,
  markers: MarkerSource,
): TimelineElement | undefined {
  const timing = (entry.draw as TimedLayer)[LAYER_TIMING];
  if (!timing) {
    return undefined;
  }
  const end = clampTime(timing.end(markers), duration);
  return end > 0 ? { name: timing.name, start: 0, end } : undefined;
}

function entryElement(
  entry: SceneTreeEntry,
  duration: number,
  markers: MarkerSource,
): TimelineElement | undefined {
  if (entry.scene) {
    const fallback = `layer ${entry.path.join('.') || '0'}`;
    return sceneElement(entry.scene, duration, markers, fallback);
  }
  return layerElement(entry, duration, markers);
}

export function buildPreviewTimeline(video: VideoSpec, markers?: MarkerSource): PreviewTimeline {
  const source = markers ?? video.markers ?? {};
  const markerList = markerEntries(source)
    .map(([name, time]) => ({ name, time }))
    .sort((a, b) => a.time - b.time);
  const elements: TimelineElement[] = [];
  walkSceneTree(video.render, (entry) => {
    const element = entryElement(entry, video.duration, source);
    if (element) {
      elements.push(element);
    }
  });
  elements.sort((a, b) => a.start - b.start || a.name.localeCompare(b.name));
  return { duration: video.duration, fps: video.fps, markers: markerList, elements };
}

function percent(ratio: number): string {
  return `${(Math.max(0, Math.min(1, ratio)) * 100).toFixed(3)}%`;
}

function atVar(time: number, duration: number): Record<string, string> {
  return { '--vp-at': percent(duration > 0 ? time / duration : 0) };
}

function spanVars(start: number, end: number, duration: number): Record<string, string> {
  return {
    '--vp-start': percent(duration > 0 ? start / duration : 0),
    '--vp-end': percent(duration > 0 ? end / duration : 0),
  };
}

function formatClock(time: number): string {
  return `${time.toFixed(2)}s`;
}

function icon(path: string): ComponentChildren {
  return h(
    'svg',
    { class: 'vp-icon', viewBox: '0 0 16 16', 'aria-hidden': 'true' },
    h('path', { d: path, fill: 'currentColor' }),
  );
}

const PLAY_ICON = 'M5 3.2v9.6l8-4.8z';
const PAUSE_ICON = 'M4.2 3.2h2.8v9.6H4.2zM9 3.2h2.8v9.6H9z';
const BACK_ICON = 'M3.4 3.2H5v9.6H3.4zM12.6 3.2v9.6L5.6 8z';
const FORWARD_ICON = 'M12.6 3.2H11v9.6h1.6zM3.4 3.2v9.6L10.4 8z';

interface TransportProps {
  timeline: PreviewTimeline;
  state: UiState;
  actions: UiCallbacks;
}

function StepButton(props: { direction: -1 | 1; actions: UiCallbacks }): ComponentChildren {
  const back = props.direction === -1;
  const title = back ? 'Previous frame (←, Shift+← for 10)' : 'Next frame (→, Shift+→ for 10)';
  const label = back
    ? 'Previous frame (Left arrow; Shift plus Left arrow steps 10 frames)'
    : 'Next frame (Right arrow; Shift plus Right arrow steps 10 frames)';
  return h(
    'button',
    {
      type: 'button',
      class: 'vp-btn vp-btn-icon',
      'data-preview-action': back ? 'step-back' : 'step-forward',
      title,
      'aria-label': label,
      onClick: () => props.actions.step(props.direction),
    },
    icon(back ? BACK_ICON : FORWARD_ICON),
  );
}

function Transport(props: TransportProps): ComponentChildren {
  const { timeline, state, actions } = props;
  const playTitle = state.playing ? 'Pause (Space)' : 'Play (Space)';
  return h(
    'div',
    { class: 'vp-transport', role: 'toolbar', 'aria-label': 'Playback controls' },
    h(StepButton, { direction: -1, actions }),
    h(
      'button',
      {
        type: 'button',
        class: 'vp-btn vp-btn-primary',
        'data-preview-action': 'play',
        title: playTitle,
        'aria-label': playTitle,
        onClick: actions.play,
      },
      icon(state.playing ? PAUSE_ICON : PLAY_ICON),
      h('span', null, state.playing ? 'Pause' : 'Play'),
    ),
    h(StepButton, { direction: 1, actions }),
    h(
      'span',
      { class: 'vp-readout', 'data-preview-readout': 'true' },
      `${formatClock(state.time)} / ${formatClock(timeline.duration)}`,
    ),
    h('span', { class: 'vp-fps', 'data-preview-fps': 'true' }, state.fpsText),
  );
}

function Scrubber(props: TransportProps): ComponentChildren {
  const { timeline, state, actions } = props;
  const frame = Math.round(state.time * timeline.fps);
  const progress = timeline.duration > 0 ? state.time / timeline.duration : 0;
  return h('input', {
    type: 'range',
    class: 'vp-scrub',
    min: '0',
    max: String(Math.max(0, Math.round(timeline.duration * timeline.fps) - 1)),
    step: '1',
    value: String(frame),
    'aria-label': `Timeline, ${formatClock(state.time)} of ${formatClock(timeline.duration)}`,
    style: { '--vp-progress': percent(progress) },
    onInput: (event: Event) => {
      const input = event.currentTarget as HTMLInputElement;
      actions.seek(Number(input.value) / timeline.fps);
    },
  });
}

function MarkerTick(props: {
  marker: TimelineMarker;
  index: number;
  duration: number;
  onSeek(time: number): void;
}): ComponentChildren {
  const { marker, index, duration, onSeek } = props;
  const label = `${marker.name} at ${formatClock(marker.time)}`;
  return h(
    'button',
    {
      type: 'button',
      class: index % 2 === 0 ? 'vp-marker' : 'vp-marker vp-marker-alt',
      style: atVar(marker.time, duration),
      title: `Jump to ${label}`,
      'aria-label': `Jump to ${label}`,
      onClick: () => onSeek(marker.time),
    },
    h('span', { class: 'vp-marker-pin', 'aria-hidden': 'true' }),
    h('span', { class: 'vp-marker-label' }, marker.name),
  );
}

export function packElementRows(elements: TimelineElement[], maxRows = 3): TimelineElement[][] {
  const rows: { end: number; elements: TimelineElement[] }[] = [];
  for (const element of [...elements].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const fit = rows.find((row) => row.end <= element.start);
    if (fit) {
      fit.elements.push(element);
      fit.end = element.end;
      continue;
    }
    if (rows.length < maxRows) {
      rows.push({ end: element.end, elements: [element] });
      continue;
    }
    const target = rows.reduce((best, row) => (row.end < best.end ? row : best), rows[0]!);
    target.elements.push(element);
    target.end = Math.max(target.end, element.end);
  }
  return rows.map((row) => row.elements);
}

function ElementTick(props: {
  element: TimelineElement;
  duration: number;
  onSeek(time: number): void;
}): ComponentChildren {
  const { element, duration, onSeek } = props;
  const label = `${element.name} from ${formatClock(element.start)} to ${formatClock(element.end)}`;
  return h(
    'button',
    {
      type: 'button',
      class: 'vp-element',
      style: spanVars(element.start, element.end, duration),
      title: `Jump to ${label}`,
      'aria-label': `Jump to ${label}`,
      onClick: () => onSeek(element.start),
    },
    h('span', { class: 'vp-element-label' }, element.name),
  );
}

function TrackChart(props: TransportProps): ComponentChildren {
  const { timeline, state, actions } = props;
  if (timeline.markers.length === 0 && timeline.elements.length === 0) {
    return null;
  }
  const markers = timeline.markers.map((marker, index) =>
    h(MarkerTick, { marker, index, duration: timeline.duration, onSeek: actions.seek }),
  );
  const rows = packElementRows(timeline.elements).map((row) =>
    h(
      'div',
      { class: 'vp-lane vp-lane-elements' },
      row.map((element) =>
        h(ElementTick, { element, duration: timeline.duration, onSeek: actions.seek }),
      ),
    ),
  );
  return h(
    'div',
    { class: 'vp-tracks', role: 'group', 'aria-label': 'Timeline markers and elements' },
    markers.length > 0 ? h('div', { class: 'vp-lane vp-lane-markers' }, markers) : null,
    rows,
    h('div', {
      class: 'vp-playhead',
      style: atVar(state.time, timeline.duration),
      'aria-hidden': 'true',
    }),
  );
}

function RenderResult(props: { result: RenderResult }): ComponentChildren {
  const { result } = props;
  const children: ComponentChildren[] = [];
  if (result.videoUrl) {
    children.push(h('video', { class: 'vp-result-video', src: result.videoUrl, controls: true }));
  }
  if (result.downloadUrl) {
    children.push(
      h(
        'a',
        {
          class: 'vp-result-link',
          href: result.downloadUrl,
          download: result.fileName ?? 'render.mp4',
        },
        `Download ${result.fileName ?? 'MP4'}`,
      ),
    );
  }
  return h('div', { class: 'vp-result' }, children);
}

function statusClass(base: string, tone?: 'ok' | 'error'): string {
  return tone ? `${base} ${base}-${tone}` : base;
}

function statusSpan(
  base: string,
  text: string,
  tone: 'ok' | 'error' | undefined,
  dataAttr: string,
): ComponentChildren {
  return h('span', { class: statusClass(base, tone), role: 'status', [dataAttr]: 'true' }, text);
}

function RenderControls(props: { state: UiState; actions: UiCallbacks }): ComponentChildren {
  const { state, actions } = props;
  const job = state.render;
  return [
    h(
      'button',
      {
        type: 'button',
        class: 'vp-btn',
        'data-preview-action': 'render',
        disabled: job.running,
        title: 'Render this video to MP4',
        onClick: actions.render,
      },
      job.running ? 'Rendering…' : 'Render',
    ),
    job.running
      ? h(
          'button',
          {
            type: 'button',
            class: 'vp-btn',
            'data-preview-action': 'cancel',
            onClick: actions.cancel,
          },
          'Cancel',
        )
      : null,
    job.status ? statusSpan('vp-status', job.status, job.tone, 'data-preview-render-status') : null,
    job.result ? h(RenderResult, { result: job.result }) : null,
  ];
}

function ActionBar(props: { state: UiState; actions: UiCallbacks }): ComponentChildren {
  const { state, actions } = props;
  const open = state.open;
  return h(
    'div',
    { class: 'vp-actions' },
    h(RenderControls, props),
    h('span', { class: 'vp-spacer' }),
    open.status
      ? statusSpan('vp-open-status', open.status, open.tone, 'data-preview-open-status')
      : null,
    h(
      'button',
      {
        type: 'button',
        class: 'vp-btn',
        'data-preview-action': 'open-in-editor',
        disabled: open.disabled || open.pending,
        title: open.title,
        onClick: actions.open,
      },
      'Open in VS Code',
    ),
  );
}

function SceneTabs(props: { scenes?: PreviewSceneTab[]; onSelect(name: string): void }) {
  const { scenes, onSelect } = props;
  if (!scenes || scenes.length <= 1) {
    return null;
  }
  return h(
    'div',
    { class: 'vp-scenes', role: 'tablist', 'aria-label': 'Scenes' },
    scenes.map((scene) =>
      h(
        'button',
        {
          type: 'button',
          class: 'vp-scene',
          role: 'tab',
          'data-scene': scene.name,
          'aria-selected': String(scene.active),
          onClick: () => onSelect(scene.name),
        },
        scene.name,
      ),
    ),
  );
}

function PreviewView(props: ViewProps): ComponentChildren {
  const { timeline, scenes, state, actions } = props;
  return h(
    'div',
    { class: 'vp-controls' },
    h(SceneTabs, { scenes, onSelect: actions.selectScene }),
    h(
      'div',
      { class: 'vp-timeline' },
      h(Transport, { timeline, state, actions }),
      h(Scrubber, { timeline, state, actions }),
      h(TrackChart, { timeline, state, actions }),
    ),
    h(ActionBar, { state, actions }),
  );
}

function readJson<T>(response: Response): Promise<T> {
  return response
    .json()
    .then((data) => data as T)
    .catch(() => ({}) as T);
}

function openFailureText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith('Could not open VS Code')
    ? message
    : `Could not open VS Code: ${message}`;
}

async function postOpenScene(scene: string | undefined): Promise<OpenStatus> {
  const response = await fetch(OPEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(scene ? { scene } : {}),
  });
  const data = await readJson<OpenStatus>(response);
  if (!response.ok || !data.ok) {
    throw new Error(data.error ?? `Open request failed (${response.status})`);
  }
  return data;
}

async function probeOpenScene(scene: string | undefined): Promise<OpenStatus> {
  const query = scene ? `?scene=${encodeURIComponent(scene)}` : '';
  const response = await fetch(`${OPEN_ENDPOINT}${query}`);
  const data = await readJson<OpenStatus>(response);
  if (!response.ok) {
    throw new Error(data.error ?? 'Open in VS Code needs the dev preview server');
  }
  return data;
}

function formatElapsed(elapsedMs: number): string {
  return `${(elapsedMs / 1000).toFixed(1)}s`;
}

function runningText(job: RenderJob): string {
  const total = job.total === undefined ? '?' : String(job.total);
  const fps = job.fps === undefined ? '' : ` · ${job.fps.toFixed(1)} fps`;
  return `${job.rendered}/${total} frames · ${formatElapsed(job.elapsedMs)}${fps}`;
}

function formatJob(job: RenderJob): string {
  if (job.status === 'running') {
    return runningText(job);
  }
  if (job.status === 'done') {
    return `Rendered ${job.total ?? job.rendered} frames in ${formatElapsed(job.elapsedMs)}`;
  }
  if (job.status === 'cancelled') {
    return `Render cancelled after ${formatElapsed(job.elapsedMs)}`;
  }
  return job.error ?? 'Render failed';
}

function jobTone(job: RenderJob): 'ok' | 'error' | undefined {
  if (job.status === 'done') {
    return 'ok';
  }
  return job.status === 'error' ? 'error' : undefined;
}

function jobResult(job: RenderJob): RenderResult | undefined {
  if (job.status !== 'done' || (!job.fileUrl && !job.downloadUrl)) {
    return undefined;
  }
  return { videoUrl: job.fileUrl, downloadUrl: job.downloadUrl, fileName: job.fileName };
}

function renderStateFromJob(job: RenderJob): RenderState {
  return {
    running: job.status === 'running',
    status: formatJob(job),
    tone: jobTone(job),
    result: jobResult(job),
  };
}

interface RenderController {
  start(): Promise<void>;
  cancel(): Promise<void>;
  destroy(): void;
}

interface RenderDeps {
  scene?: string;
  setState(next: RenderState): void;
}

interface RenderCtx extends RenderDeps {
  timer?: ReturnType<typeof setTimeout>;
  destroyed: boolean;
  jobId?: string;
}

function stopRenderTimer(ctx: RenderCtx): void {
  if (ctx.timer) {
    clearTimeout(ctx.timer);
    ctx.timer = undefined;
  }
}

function failRender(ctx: RenderCtx, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  ctx.jobId = undefined;
  ctx.setState({ running: false, status: message || 'Render failed', tone: 'error' });
}

async function pollRender(ctx: RenderCtx): Promise<void> {
  if (ctx.destroyed || !ctx.jobId) {
    return;
  }
  try {
    const response = await fetch(`${RENDER_ENDPOINT}/${ctx.jobId}`);
    const job = await readJson<RenderJob & { error?: string }>(response);
    if (!response.ok) {
      throw new Error(job.error ?? `Render status failed (${response.status})`);
    }
    ctx.setState(renderStateFromJob(job));
    ctx.jobId = job.status === 'running' ? job.id : undefined;
    if (ctx.jobId) {
      ctx.timer = setTimeout(() => void pollRender(ctx), RENDER_POLL_MS);
    }
  } catch (error) {
    failRender(ctx, error);
  }
}

async function startRenderJob(ctx: RenderCtx): Promise<void> {
  if (ctx.jobId) {
    return;
  }
  ctx.setState({ running: true, status: 'Starting render…' });
  try {
    const body = JSON.stringify(ctx.scene ? { scene: ctx.scene } : {});
    const response = await fetch(RENDER_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    const job = await readJson<RenderJob & { error?: string }>(response);
    if (!response.ok) {
      throw new Error(job.error ?? `Render request failed (${response.status})`);
    }
    ctx.jobId = job.id;
    ctx.setState(renderStateFromJob(job));
    ctx.timer = setTimeout(() => void pollRender(ctx), RENDER_POLL_MS);
  } catch (error) {
    failRender(ctx, error);
  }
}

async function cancelRenderJob(ctx: RenderCtx): Promise<void> {
  if (!ctx.jobId) {
    return;
  }
  const id = ctx.jobId;
  try {
    const response = await fetch(`${RENDER_ENDPOINT}/${id}/cancel`, { method: 'POST' });
    const job = await readJson<RenderJob & { error?: string }>(response);
    if (!response.ok) {
      throw new Error(job.error ?? `Cancel failed (${response.status})`);
    }
    stopRenderTimer(ctx);
    ctx.jobId = undefined;
    ctx.setState(renderStateFromJob(job));
  } catch (error) {
    failRender(ctx, error);
  }
}

function createRenderController(deps: RenderDeps): RenderController {
  const ctx: RenderCtx = { ...deps, destroyed: false };
  return {
    start: () => startRenderJob(ctx),
    cancel: () => cancelRenderJob(ctx),
    destroy() {
      ctx.destroyed = true;
      stopRenderTimer(ctx);
    },
  };
}

interface OpenController {
  run(): Promise<void>;
  destroy(): void;
}

interface OpenDeps {
  scene?: string;
  getState(): OpenState;
  setState(next: OpenState): void;
}

interface OpenCtx extends OpenDeps {
  destroyed: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

function stopOpenTimer(ctx: OpenCtx): void {
  if (ctx.timer) {
    clearTimeout(ctx.timer);
    ctx.timer = undefined;
  }
}

function patchOpen(ctx: OpenCtx, next: Partial<OpenState>): void {
  if (!ctx.destroyed) {
    ctx.setState({ ...ctx.getState(), ...next });
  }
}

function setOpenStatus(ctx: OpenCtx, status: string, tone?: 'ok' | 'error'): void {
  patchOpen(ctx, { status, tone });
  stopOpenTimer(ctx);
  if (status) {
    ctx.timer = setTimeout(() => patchOpen(ctx, { status: '', tone: undefined }), OPEN_STATUS_MS);
  }
}

async function runOpen(ctx: OpenCtx): Promise<void> {
  const current = ctx.getState();
  if (current.pending || current.disabled || ctx.destroyed) {
    return;
  }
  patchOpen(ctx, { pending: true });
  try {
    const data = await postOpenScene(ctx.scene);
    setOpenStatus(ctx, `Opened ${data.file ?? 'scene'} in VS Code`, 'ok');
  } catch (error) {
    setOpenStatus(ctx, openFailureText(error), 'error');
  } finally {
    patchOpen(ctx, { pending: false });
  }
}

async function probeOpen(ctx: OpenCtx): Promise<void> {
  try {
    const data = await probeOpenScene(ctx.scene);
    if (data.available === false) {
      const title = data.reason ?? 'VS Code is not available on the dev server machine';
      patchOpen(ctx, { disabled: true, title });
      return;
    }
    if (data.file) {
      patchOpen(ctx, { title: `Open ${data.file} in VS Code` });
    }
  } catch (error) {
    patchOpen(ctx, { disabled: true, title: openFailureText(error) });
  }
}

function createOpenController(deps: OpenDeps): OpenController {
  const ctx: OpenCtx = { ...deps, destroyed: false };
  void probeOpen(ctx);
  return {
    run: () => runOpen(ctx),
    destroy() {
      ctx.destroyed = true;
      stopOpenTimer(ctx);
    },
  };
}

function initialState(): UiState {
  return {
    time: 0,
    playing: false,
    fpsText: 'paused',
    render: { running: false, status: '' },
    open: {
      disabled: false,
      pending: false,
      title: 'Open the current scene file in VS Code',
      status: '',
    },
  };
}

function applyPatch(state: UiState, patch: PreviewUiPatch): UiState {
  return {
    ...state,
    time: patch.time ?? state.time,
    playing: patch.playing ?? state.playing,
    fpsText: patch.fpsText ?? state.fpsText,
  };
}

function createActions(
  options: PreviewUiOptions,
  renderController: RenderController,
  openController: OpenController,
): UiCallbacks {
  return {
    play: () => options.onPlayToggle(),
    step: (frames) => options.onStep(frames),
    seek: (time) => options.onSeek(time),
    render: () => void renderController.start(),
    cancel: () => void renderController.cancel(),
    open: () => void openController.run(),
    selectScene: (name) => options.onSelectScene?.(name),
  };
}

export function mountPreviewUi(options: PreviewUiOptions): PreviewUiHandle {
  let state = initialState();
  let destroyed = false;
  const draw = () => {
    if (!destroyed) {
      const props = { timeline: options.timeline, scenes: options.scenes, state, actions };
      render(h(PreviewView, props), options.target);
    }
  };
  const setRender = (render: RenderState) => {
    state = { ...state, render };
    draw();
  };
  const setOpen = (open: OpenState) => {
    state = { ...state, open };
    draw();
  };
  const renderController = createRenderController({ scene: options.scene, setState: setRender });
  const openController = createOpenController({
    scene: options.scene,
    getState: () => state.open,
    setState: setOpen,
  });
  const actions = createActions(options, renderController, openController);
  draw();
  return {
    update(patch) {
      state = applyPatch(state, patch);
      draw();
    },
    destroy() {
      destroyed = true;
      renderController.destroy();
      openController.destroy();
      render(null, options.target);
    },
  };
}
