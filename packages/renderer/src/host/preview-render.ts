/** @layout Dev preview render jobs: spawn the CLI, track progress, and serve the resulting MP4 */

import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { RenderProgress } from './render.ts';
import { loadSceneRegistry } from './scenes.ts';

/** Lifecycle state of one preview render job. */
export type PreviewRenderStatus = 'running' | 'done' | 'error' | 'cancelled';

/** JSON snapshot of a preview render job returned by the dev server endpoints. */
export interface PreviewRenderJob {
  /** Unique job id used in progress, cancel, and file URLs. */
  id: string;
  /** Registry scene name being rendered. */
  scene: string;
  /** Current job state. */
  status: PreviewRenderStatus;
  /** Frames finished so far. */
  rendered: number;
  /** Total frames once known. */
  total?: number;
  /** Epoch milliseconds when the render started. */
  startedAt: number;
  /** Epoch milliseconds when the render ended (done, error, or cancelled). */
  finishedAt?: number;
  /** Milliseconds the render has been running (or ran). */
  elapsedMs: number;
  /** Average rendered frames per second so far. */
  fps?: number;
  /** Output filename, e.g. `<scene>.mp4` (set when done). */
  fileName?: string;
  /** Preview-server URL that streams the MP4 inline (set when done). */
  fileUrl?: string;
  /** Preview-server URL that downloads the MP4 (set when done). */
  downloadUrl?: string;
  /** Error text when the render failed. */
  error?: string;
}

/** Options for `createPreviewRenderServer()`. */
export interface PreviewRenderOptions {
  /** Video project root the CLI runs in (the dev server's working directory). */
  root: string;
  /** Path to the renderer CLI script (default: `cli.ts`/`cli.js` beside this module). */
  cliPath?: string;
  /** Extra CLI flags appended to every render (e.g. `--scale 0.5`). */
  cliFlags?: string[];
}

/** HTTP route handler for the preview render endpoints. */
export interface PreviewRenderServer {
  /** Handle a fetch request; returns undefined for paths outside `/__preview/render`. */
  handle(request: Request): Promise<Response | undefined>;
  /** Cancel every running render (used when the dev server shuts down). */
  cancelAll(): void;
}

interface ActiveJob extends PreviewRenderJob {
  tempPath: string;
  finalPath: string;
  child?: ChildProcess;
  stderr: string;
  stdoutTail: string;
}

class PreviewRenderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const ROUTE_PREFIX = '/__preview/render';
const MAX_FINISHED_JOBS = 20;
const ERROR_TAIL = 1600;

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function methodNotAllowed(): Response {
  return json({ error: 'Method not allowed' }, 405);
}

function tail(text: string, limit = ERROR_TAIL): string {
  return text.length > limit ? text.slice(text.length - limit) : text;
}

/**
 * Parse one `--progress` JSON line from the renderer CLI.
 *
 * @param line One stdout line emitted while rendering.
 * @returns Frame progress when the line is a progress object, otherwise undefined.
 */
export function parsePreviewProgress(line: string): RenderProgress | undefined {
  if (!line.startsWith('{')) {
    return undefined;
  }
  try {
    const data = JSON.parse(line) as { type?: unknown; rendered?: unknown; total?: unknown };
    if (data.type !== 'progress' || typeof data.rendered !== 'number') {
      return undefined;
    }
    if (typeof data.total !== 'number') {
      return undefined;
    }
    return { rendered: data.rendered, total: data.total };
  } catch {
    return undefined;
  }
}

function defaultCliPath(): string {
  const tsPath = fileURLToPath(new URL('./cli.ts', import.meta.url));
  if (existsSync(tsPath)) {
    return tsPath;
  }
  return fileURLToPath(new URL('./cli.js', import.meta.url));
}

function attachLineReader(
  stream: NodeJS.ReadableStream | null,
  onLine: (line: string) => void,
): void {
  if (!stream) {
    return;
  }
  let buffer = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.trim()) {
        onLine(line.trim());
      }
    }
  });
}

function killChild(child?: ChildProcess): void {
  if (!child || child.pid === undefined) {
    return;
  }
  const pid = child.pid;
  try {
    if (process.platform === 'win32') {
      child.kill('SIGTERM');
      return;
    }
    process.kill(-pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
    return;
  }
  const timer = setTimeout(() => {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // already exited
    }
  }, 2000);
  timer.unref?.();
}

function roundFps(fps: number): number {
  return Math.round(fps * 10) / 10;
}

function snapshot(job: ActiveJob): PreviewRenderJob {
  const endedAt = job.finishedAt ?? Date.now();
  const elapsedMs = Math.max(0, endedAt - job.startedAt);
  const fps =
    job.rendered > 0 && elapsedMs > 0 ? roundFps(job.rendered / (elapsedMs / 1000)) : undefined;
  return {
    id: job.id,
    scene: job.scene,
    status: job.status,
    rendered: job.rendered,
    total: job.total,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    elapsedMs,
    fps,
    fileName: job.fileName,
    fileUrl: job.fileUrl,
    downloadUrl: job.downloadUrl,
    error: job.error,
  };
}

function removeTemp(job: ActiveJob): void {
  rmSync(job.tempPath, { force: true });
}

function failJob(job: ActiveJob, message: string): void {
  if (job.status !== 'running') {
    removeTemp(job);
    return;
  }
  job.status = 'error';
  job.finishedAt = Date.now();
  job.error = message;
  removeTemp(job);
}

function completeJob(job: ActiveJob): void {
  try {
    mkdirSync(dirname(job.finalPath), { recursive: true });
    renameSync(job.tempPath, job.finalPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failJob(job, `Failed to move rendered file: ${message}`);
    return;
  }
  job.status = 'done';
  job.finishedAt = Date.now();
  job.fileName = `${job.scene}.mp4`;
  job.fileUrl = `${ROUTE_PREFIX}/${job.id}/file`;
  job.downloadUrl = `${job.fileUrl}?download=1`;
}

function failureMessage(job: ActiveJob, code: number | null, signal: string | null): string {
  const detail = job.stderr.trim() || job.stdoutTail.trim();
  if (detail) {
    return detail;
  }
  if (signal) {
    return `Render terminated (${signal})`;
  }
  return `Render failed (exit ${code ?? 'unknown'})`;
}

function finishJob(job: ActiveJob, code: number | null, signal: string | null): void {
  if (job.status !== 'running') {
    removeTemp(job);
    return;
  }
  if (code === 0 && existsSync(job.tempPath)) {
    completeJob(job);
    return;
  }
  failJob(job, failureMessage(job, code, signal));
}

function handleStdoutLine(job: ActiveJob, line: string): void {
  const progress = parsePreviewProgress(line);
  if (progress) {
    job.rendered = progress.rendered;
    job.total = progress.total;
    return;
  }
  job.stdoutTail = tail(`${job.stdoutTail}${line}\n`);
}

function launchJob(
  job: ActiveJob,
  target: { root: string; cliPath: string; flags: string[]; entry: string },
): void {
  const args = [target.cliPath, target.entry, '--out', job.tempPath, '--progress', ...target.flags];
  const child = spawn(process.execPath, args, {
    cwd: target.root,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  job.child = child;
  attachLineReader(child.stdout, (line) => handleStdoutLine(job, line));
  attachLineReader(child.stderr, (line) => {
    job.stderr = tail(`${job.stderr}${line}\n`);
  });
  child.on('error', (error) => failJob(job, error.message));
  child.on('close', (code, signal) => finishJob(job, code, signal));
}

function abortJob(job: ActiveJob): void {
  if (job.status !== 'running') {
    return;
  }
  job.status = 'cancelled';
  job.finishedAt = Date.now();
  removeTemp(job);
  killChild(job.child);
}

function resolveScene(root: string, requested?: string): { name: string; entry: string } {
  const registry = loadSceneRegistry(root);
  const name = requested ?? registry.defaultScene;
  const scene = registry.scenes.find((item) => item.name === name);
  if (!scene) {
    const available = registry.scenes.map((item) => item.name).join(', ');
    throw new PreviewRenderError(400, `Unknown scene "${name}" (available: ${available})`);
  }
  return { name, entry: resolve(root, scene.entry) };
}

async function readSceneOption(request: Request): Promise<string | undefined> {
  const text = await request.text();
  if (!text.trim()) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new PreviewRenderError(400, 'Request body must be JSON');
  }
  const scene = (parsed as { scene?: unknown }).scene;
  if (scene === undefined) {
    return undefined;
  }
  if (typeof scene !== 'string' || scene.length === 0) {
    throw new PreviewRenderError(400, 'scene must be a non-empty string');
  }
  return scene;
}

function fileResponse(job: ActiveJob, download: boolean): Response {
  if (job.status !== 'done' || !existsSync(job.finalPath)) {
    return json({ error: 'Rendered file is not available' }, 409);
  }
  const disposition = download ? 'attachment' : 'inline';
  const fileName = job.fileName ?? 'render.mp4';
  return new Response(Bun.file(job.finalPath), {
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Disposition': `${disposition}; filename="${fileName}"`,
    },
  });
}

function jobRoute(request: Request, url: URL, job: ActiveJob, parts: string[]): Response {
  const action = parts[1];
  if (action === undefined) {
    return request.method === 'GET' ? json(snapshot(job)) : methodNotAllowed();
  }
  if (action === 'cancel' && request.method === 'POST') {
    abortJob(job);
    return json(snapshot(job));
  }
  if (action === 'file' && request.method === 'GET') {
    return fileResponse(job, url.searchParams.get('download') === '1');
  }
  return json({ error: 'Not found' }, 404);
}

class PreviewRenderService implements PreviewRenderServer {
  private readonly jobs = new Map<string, ActiveJob>();
  private readonly root: string;
  private readonly cliPath: string;
  private readonly flags: string[];

  constructor(options: PreviewRenderOptions) {
    this.root = resolve(options.root);
    this.cliPath = options.cliPath ?? defaultCliPath();
    this.flags = options.cliFlags ?? [];
  }

  private pruneJobs(): void {
    const finished = [...this.jobs.values()]
      .filter((job) => job.status !== 'running')
      .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
    while (finished.length > MAX_FINISHED_JOBS) {
      const oldest = finished.shift();
      if (oldest) {
        this.jobs.delete(oldest.id);
      }
    }
  }

  private startJob(requested?: string): PreviewRenderJob {
    const { name, entry } = resolveScene(this.root, requested);
    const running = [...this.jobs.values()].find(
      (job) => job.scene === name && job.status === 'running',
    );
    if (running) {
      return snapshot(running);
    }
    const outputDir = resolve(this.root, 'output');
    mkdirSync(outputDir, { recursive: true });
    const id = randomUUID();
    const job: ActiveJob = {
      id,
      scene: name,
      status: 'running',
      rendered: 0,
      startedAt: Date.now(),
      elapsedMs: 0,
      tempPath: resolve(outputDir, `.preview-${id}.mp4`),
      finalPath: resolve(outputDir, `${name}.mp4`),
      stderr: '',
      stdoutTail: '',
    };
    this.jobs.set(id, job);
    this.pruneJobs();
    launchJob(job, { root: this.root, cliPath: this.cliPath, flags: this.flags, entry });
    return snapshot(job);
  }

  private async route(request: Request, url: URL, parts: string[]): Promise<Response> {
    if (parts.length === 0) {
      if (request.method !== 'POST') {
        return methodNotAllowed();
      }
      const scene = await readSceneOption(request);
      return json(this.startJob(scene), 202);
    }
    const job = this.jobs.get(parts[0]!);
    if (!job) {
      return json({ error: 'Unknown render job' }, 404);
    }
    return jobRoute(request, url, job, parts);
  }

  async handle(request: Request): Promise<Response | undefined> {
    const url = new URL(request.url);
    if (url.pathname !== ROUTE_PREFIX && !url.pathname.startsWith(`${ROUTE_PREFIX}/`)) {
      return undefined;
    }
    const parts = url.pathname.slice(ROUTE_PREFIX.length).split('/').filter(Boolean);
    try {
      return await this.route(request, url, parts);
    } catch (error) {
      if (error instanceof PreviewRenderError) {
        return json({ error: error.message }, error.status);
      }
      const message = error instanceof Error ? error.message : String(error);
      return json({ error: message }, 500);
    }
  }

  cancelAll(): void {
    for (const job of this.jobs.values()) {
      abortJob(job);
    }
  }
}

/**
 * Create the dev server's preview render endpoints backed by the renderer CLI.
 *
 * Endpoints under `/__preview/render`: `POST /` starts a render (JSON `{ scene? }`),
 * `GET /<id>` reads progress, `POST /<id>/cancel` cancels it, and `GET /<id>/file`
 * streams the finished MP4 (`?download=1` for an attachment). The CLI runs as a
 * detached child process so the dev server stays responsive.
 *
 * @param options Project root, optional CLI path, and extra CLI flags.
 */
export function createPreviewRenderServer(options: PreviewRenderOptions): PreviewRenderServer {
  return new PreviewRenderService(options);
}
