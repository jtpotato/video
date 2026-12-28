/** @layout Browser preview Render/Still actions: dev-server render progress, cancel, and result links */

const ENDPOINT = '/__preview/render';
const POLL_MS = 300;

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

/** Options for `createPreviewActions()`. */
export interface PreviewActionsOptions {
  /** Canvas holding the current preview frame, used by the Still button. */
  canvas: HTMLCanvasElement;
  /** Scene name to render; omitted renders the project's default scene. */
  scene?: string;
  /** Returns the currently previewed time in seconds (used in the still filename). */
  currentTime: () => number;
}

/** Handle returned by `createPreviewActions()`. */
export interface PreviewActions {
  /** Buttons to append to the preview control bar (Render and Still). */
  buttons: HTMLButtonElement[];
  /** Status/progress bar to append below the control bar. */
  statusBar: HTMLDivElement;
  /** Stop polling and remove the status bar. */
  destroy(): void;
}

interface ActionState {
  destroyed: boolean;
  jobId?: string;
  timer?: ReturnType<typeof setTimeout>;
  renderButton: HTMLButtonElement;
  stillButton: HTMLButtonElement;
  cancelButton: HTMLButtonElement;
  statusBar: HTMLDivElement;
  status: HTMLSpanElement;
  result: HTMLDivElement;
}

const PRIMARY_BUTTON =
  'background:#2563eb;color:white;border:0;border-radius:6px;padding:6px 12px;cursor:pointer;font:inherit;';
const SECONDARY_BUTTON =
  'background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:5px;padding:4px 8px;cursor:pointer;font:inherit;';

function createButton(label: string, onClick?: () => void, secondary = false): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.style.cssText = secondary ? SECONDARY_BUTTON : PRIMARY_BUTTON;
  if (onClick) {
    button.addEventListener('click', onClick);
  }
  return button;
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

function jobColor(job: RenderJob): string {
  if (job.status === 'done') {
    return '#86efac';
  }
  if (job.status === 'error') {
    return '#f87171';
  }
  return '#94a3b8';
}

function setStatus(state: ActionState, text: string, color = '#94a3b8'): void {
  state.statusBar.style.display = 'flex';
  state.status.textContent = text;
  state.status.style.color = color;
}

function showError(state: ActionState, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  state.renderButton.disabled = false;
  state.renderButton.textContent = 'Render';
  state.jobId = undefined;
  setStatus(state, message || 'Render failed', '#f87171');
}

function clearResult(state: ActionState): void {
  state.result.replaceChildren();
  state.result.style.display = 'none';
}

function showResult(state: ActionState, job: RenderJob): void {
  state.result.replaceChildren();
  if (job.fileUrl) {
    const video = document.createElement('video');
    video.src = job.fileUrl;
    video.controls = true;
    video.style.cssText =
      'display:block;max-width:320px;border-radius:6px;border:1px solid #334155;';
    state.result.append(video);
  }
  if (job.downloadUrl) {
    const link = document.createElement('a');
    link.href = job.downloadUrl;
    link.download = job.fileName ?? 'render.mp4';
    link.textContent = `Download ${job.fileName ?? 'MP4'}`;
    link.style.cssText = 'color:#93c5fd;';
    state.result.append(link);
  }
  state.result.style.display = state.result.childElementCount > 0 ? 'flex' : 'none';
}

function applyJob(state: ActionState, job: RenderJob): void {
  const finished = job.status !== 'running';
  state.renderButton.disabled = !finished;
  state.renderButton.textContent = finished ? 'Render' : 'Rendering…';
  state.cancelButton.disabled = finished;
  state.cancelButton.style.display = job.status === 'running' ? '' : 'none';
  setStatus(state, formatJob(job), jobColor(job));
  if (job.status === 'done') {
    showResult(state, job);
  }
}

async function pollJob(state: ActionState): Promise<void> {
  if (state.destroyed || !state.jobId) {
    return;
  }
  try {
    const response = await fetch(`${ENDPOINT}/${state.jobId}`);
    const job = (await response.json()) as RenderJob & { error?: string };
    if (!response.ok) {
      throw new Error(job.error ?? `Render status failed (${response.status})`);
    }
    applyJob(state, job);
    if (job.status === 'running') {
      state.timer = setTimeout(() => void pollJob(state), POLL_MS);
    } else {
      state.jobId = undefined;
    }
  } catch (error) {
    showError(state, error);
  }
}

async function startRender(state: ActionState, scene?: string): Promise<void> {
  if (state.jobId) {
    return;
  }
  clearResult(state);
  state.renderButton.disabled = true;
  state.renderButton.textContent = 'Starting…';
  state.cancelButton.style.display = 'none';
  setStatus(state, 'Starting render…');
  try {
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(scene ? { scene } : {}),
    });
    const job = (await response.json()) as RenderJob & { error?: string };
    if (!response.ok) {
      throw new Error(job.error ?? `Render request failed (${response.status})`);
    }
    state.jobId = job.id;
    applyJob(state, job);
    state.timer = setTimeout(() => void pollJob(state), POLL_MS);
  } catch (error) {
    showError(state, error);
  }
}

async function cancelRender(state: ActionState): Promise<void> {
  const id = state.jobId;
  if (!id) {
    return;
  }
  state.cancelButton.disabled = true;
  try {
    const response = await fetch(`${ENDPOINT}/${id}/cancel`, { method: 'POST' });
    const job = (await response.json()) as RenderJob & { error?: string };
    if (!response.ok) {
      throw new Error(job.error ?? `Cancel failed (${response.status})`);
    }
    if (state.timer) {
      clearTimeout(state.timer);
    }
    state.jobId = undefined;
    applyJob(state, job);
  } catch (error) {
    showError(state, error);
  }
}

function captureStill(
  canvas: HTMLCanvasElement,
  scene: string | undefined,
  time: number,
  state: ActionState,
): void {
  canvas.toBlob((blob) => {
    if (!blob) {
      setStatus(state, 'Could not capture a PNG still', '#f87171');
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `still-${scene ? `${scene}-` : ''}${time.toFixed(2)}s.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(state, `Saved ${link.download}`);
  }, 'image/png');
}

function bindActions(state: ActionState, options: PreviewActionsOptions): void {
  state.renderButton.addEventListener('click', () => void startRender(state, options.scene));
  state.cancelButton.addEventListener('click', () => void cancelRender(state));
  const still = state.stillButton;
  still.addEventListener('click', () =>
    captureStill(options.canvas, options.scene, options.currentTime(), state),
  );
}

function createStatusBar(): {
  statusBar: HTMLDivElement;
  status: HTMLSpanElement;
  result: HTMLDivElement;
} {
  const statusBar = document.createElement('div');
  statusBar.dataset.previewActions = 'true';
  statusBar.style.cssText =
    'display:none;align-items:center;gap:10px;padding:8px 12px;background:#0f172a;color:#94a3b8;font:13px/1.4 system-ui,sans-serif;flex-wrap:wrap;';
  const status = document.createElement('span');
  status.dataset.previewRenderStatus = 'true';
  status.style.cssText = 'font-variant-numeric:tabular-nums;';
  const result = document.createElement('div');
  result.style.cssText = 'display:none;align-items:flex-start;gap:10px;flex-wrap:wrap;';
  return { statusBar, status, result };
}

/**
 * Create the dev preview's Render and Still buttons with live render progress.
 *
 * Render posts to the dev server's `/__preview/render` endpoints, polls progress,
 * and exposes cancel plus inline playback/download links when the MP4 finishes.
 * Still downloads the current canvas frame as a PNG.
 *
 * @param options Canvas, optional scene name, and current-time reader.
 */
export function createPreviewActions(options: PreviewActionsOptions): PreviewActions {
  const { statusBar, status, result } = createStatusBar();
  const renderButton = createButton('Render');
  const stillButton = createButton('Still');
  const cancelButton = createButton('Cancel', undefined, true);
  cancelButton.dataset.previewAction = 'cancel';
  cancelButton.style.display = 'none';
  renderButton.dataset.previewAction = 'render';
  stillButton.dataset.previewAction = 'still';
  const state: ActionState = {
    destroyed: false,
    renderButton,
    stillButton,
    cancelButton,
    statusBar,
    status,
    result,
  };
  bindActions(state, options);
  statusBar.append(status, cancelButton, result);
  return {
    buttons: [renderButton, stillButton],
    statusBar,
    destroy() {
      state.destroyed = true;
      if (state.timer) {
        clearTimeout(state.timer);
      }
      statusBar.remove();
    },
  };
}
