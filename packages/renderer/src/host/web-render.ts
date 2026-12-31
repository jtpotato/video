/** @layout Browser export host: headless Chrome runs the scene, WebGL grade, and WebCodecs H.264, ffmpeg muxes */

import './font-env.ts';

import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { dataStorePathForPathname } from '../data-store.ts';
import { browserBundleSource, buildBrowserBundle, sceneBaseDir } from './browser-bundle.ts';
import type { ExportRequest, ExportResult } from './browser-export.ts';

interface WebProgress {
  rendered: number;
  total: number;
}

export interface PhaseStats {
  median: number;
  p95: number;
  mean: number;
}

export interface WebRenderStats {
  pages: number;
  frames: number;
  bytes: number;
  launchMs: number;
  buildMs: number;
  pageReadyMs: number;
  loopMs: number;
  muxMs: number;
  totalMs: number;
  msPerFrame: number;
  phases: Record<'render' | 'grade' | 'encode' | 'wait' | 'transfer', PhaseStats>;
}

export interface WebRenderOptions {
  entry: string;
  projectDir: string;
  out: string;
  width: number;
  height: number;
  fps: number;
  start: number;
  frameCount: number;
  audioPath?: string;
  ffmpeg?: string;
  workers?: number;
  crf?: number;
  onProgress?: (progress: WebProgress) => void;
  onStats?: (stats: WebRenderStats) => void;
}

export interface FrameRange {
  startFrame: number;
  frameCount: number;
}

interface ExportServer {
  url: string;
  segments: Uint8Array[][];
  progress: number[];
  stop(): void;
}

export interface Cdp {
  send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown>;
  close(): void;
}

export interface ChromeHost {
  proc: Bun.Subprocess<'ignore', 'ignore', 'pipe'>;
  userDir: string;
  cdp: Cdp;
}

interface HostSession {
  chrome: ChromeHost;
  server: ExportServer;
  sessions: string[];
  launchMs: number;
  buildMs: number;
  pageReadyMs: number;
}

interface SegmentJob {
  sessionId: string;
  request: ExportRequest;
}

export interface EvaluationResponse {
  result?: { value?: ExportResult };
  exceptionDetails?: { exception?: { description?: string }; text?: string };
}

const FONTS_DIR = fileURLToPath(new URL('../../fonts/', import.meta.url));
function clientPath(): string {
  const tsPath = fileURLToPath(new URL('./browser-export.ts', import.meta.url));
  return existsSync(tsPath)
    ? tsPath
    : fileURLToPath(new URL('./browser-export.js', import.meta.url));
}
const DEFAULT_BITRATE_PER_PIXEL = 0.1;
const AUTO_PAGES = 2;
const MAX_PAGES = 8;
const CHROME_TIMEOUT_MS = 30_000;
const SEGMENT_TIMEOUT_MS = 30 * 60_000;
const PAGE_READY_TIMEOUT_MS = 60_000;
const CLOSE_TIMEOUT_MS = 2000;
const FONT_FACES = [
  { family: 'Instrument Serif', file: 'InstrumentSerif-Regular.ttf', weight: '400' },
  { family: 'Noto Sans', file: 'NotoSans-Variable.ttf', weight: '100 900' },
  { family: 'Noto Sans KR', file: 'NotoSansKR-Variable.ttf', weight: '100 900' },
  { family: 'Noto Sans Mono', file: 'NotoSansMono-Variable.ttf', weight: '100 900' },
];
function windowsCandidates(): string[] {
  const bases = [
    process.env.PROGRAMFILES,
    process.env['PROGRAMFILES(X86)'],
    process.env.LOCALAPPDATA,
  ];
  const relative = [
    'Google\\Chrome\\Application\\chrome.exe',
    'Chromium\\Application\\chrome.exe',
    'Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return bases.flatMap((base) => (base ? relative.map((path) => resolve(base, path)) : []));
}

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  ...windowsCandidates(),
];
const CHROME_NAMES = ['google-chrome', 'chromium', 'chromium-browser', 'chrome'];

export function findChrome(): string | undefined {
  const override = process.env.VIDEO_CHROME ?? process.env.CHROME_PATH;
  if (override && existsSync(override)) {
    return override;
  }
  const candidate = CHROME_CANDIDATES.find((path) => existsSync(path));
  if (candidate) {
    return candidate;
  }
  for (const name of CHROME_NAMES) {
    const found = Bun.which(name);
    if (found) {
      return found;
    }
  }
  return undefined;
}

export function splitRanges(frameCount: number, pages: number): FrameRange[] {
  const count = Math.max(1, Math.min(pages, frameCount));
  const base = Math.floor(frameCount / count);
  const extra = frameCount % count;
  const ranges: FrameRange[] = [];
  let startFrame = 0;
  for (let index = 0; index < count; index++) {
    const size = base + (index < extra ? 1 : 0);
    ranges.push({ startFrame, frameCount: size });
    startFrame += size;
  }
  return ranges;
}

export function resolvePageCount(requested: number | undefined, frameCount: number): number {
  if (requested !== undefined && requested > 0) {
    return Math.max(1, Math.min(requested, frameCount));
  }
  const auto = Math.min(MAX_PAGES, Math.max(AUTO_PAGES, Math.floor(availableParallelism() / 4)));
  return Math.max(1, Math.min(auto, frameCount));
}

function muxStreamArgs(
  params: { input: string; fps: number; out: string; duration: number },
  audioPath?: string,
): string[] {
  const args = [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'h264',
    '-r',
    String(params.fps),
    '-i',
    params.input,
  ];
  if (audioPath) {
    args.push('-i', audioPath, '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k');
    args.push('-t', String(params.duration));
    return args;
  }
  return [...args, '-map', '0:v:0'];
}

export function buildMuxArgs(params: {
  input: string;
  fps: number;
  duration: number;
  audioPath?: string;
  out: string;
}): string[] {
  return [
    ...muxStreamArgs(params, params.audioPath),
    '-c:v',
    'copy',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-colorspace',
    'bt709',
    '-color_range',
    'tv',
    '-movflags',
    '+faststart',
    params.out,
  ];
}

function fontFaceCss(): string {
  return FONT_FACES.map(
    ({ family, file, weight }) =>
      `@font-face{font-family:"${family}";src:url("/fonts/${file}") format("truetype");font-weight:${weight};font-style:normal;font-display:block;}`,
  ).join('\n');
}

function exportPageHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>@video/renderer export</title>
    <style>${fontFaceCss()}</style>
  </head>
  <body>
    <script type="module" src="/src/bundle.js"></script>
  </body>
</html>
`;
}

function buildBundle(entry: string, projectDir: string): Promise<string> {
  return buildBrowserBundle({
    cache: 'web',
    entry,
    projectDir,
    source: browserBundleSource({ entry, runtime: clientPath(), install: 'installExportRuntime' }),
    label: 'Browser export bundle',
  });
}

function staticFile(projectDir: string, sceneBase: string, pathname: string): string | undefined {
  for (const base of [sceneBase, projectDir]) {
    const file = resolve(base, `.${pathname}`);
    if (file.startsWith(base + sep) && existsSync(file)) {
      return file;
    }
  }
  const storeFile = dataStorePathForPathname(pathname);
  return storeFile && existsSync(storeFile) ? storeFile : undefined;
}

function staticResponse(projectDir: string, sceneBase: string, pathname: string): Response {
  if (!pathname.startsWith('/src/') && !pathname.startsWith('/assets/')) {
    return new Response('Not found', { status: 404 });
  }
  const file = staticFile(projectDir, sceneBase, pathname);
  if (!file) {
    return new Response('Not found', { status: 404 });
  }
  return new Response(Bun.file(file));
}

function fontResponse(pathname: string): Response {
  const file = resolve(FONTS_DIR, basename(pathname));
  if (!existsSync(file)) {
    return new Response('Not found', { status: 404 });
  }
  return new Response(Bun.file(file));
}

function handleExportPost(
  server: ExportServer,
  request: Request,
  url: URL,
  onProgress?: () => void,
): Promise<Response> | Response {
  const segment = Number(url.searchParams.get('segment'));
  if (!Number.isInteger(segment) || !server.segments[segment]) {
    return new Response('Bad segment', { status: 400 });
  }
  if (url.pathname === '/__export/progress') {
    server.progress[segment] = Number(url.searchParams.get('rendered'));
    onProgress?.();
    return new Response(null, { status: 204 });
  }
  return request.arrayBuffer().then((body) => {
    server.segments[segment]!.push(new Uint8Array(body));
    return new Response(null, { status: 204 });
  });
}

function startServer(params: {
  projectDir: string;
  sceneBase: string;
  bundle: string;
  html: string;
  pages: number;
  onProgress?: () => void;
}): ExportServer {
  const server: ExportServer = {
    url: '',
    segments: Array.from({ length: params.pages }, () => []),
    progress: new Array<number>(params.pages).fill(0),
    stop() {},
  };
  const instance = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (request.method === 'POST' && url.pathname.startsWith('/__export/')) {
        return handleExportPost(server, request, url, params.onProgress);
      }
      if (url.pathname === '/') {
        return new Response(params.html, { headers: { 'content-type': 'text/html' } });
      }
      if (url.pathname === '/src/bundle.js') {
        return new Response(params.bundle, { headers: { 'content-type': 'text/javascript' } });
      }
      if (url.pathname.startsWith('/fonts/')) {
        return fontResponse(url.pathname);
      }
      return staticResponse(params.projectDir, params.sceneBase, url.pathname);
    },
  });
  server.url = `http://localhost:${instance.port}`;
  server.stop = () => instance.stop(true);
  return server;
}

function chromeArgs(userDir: string): string[] {
  const gpu =
    process.platform === 'darwin' ? ['--use-angle=metal'] : ['--enable-unsafe-swiftshader'];
  return [
    '--headless=new',
    ...gpu,
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDir}`,
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
    '--mute-audio',
    '--hide-scrollbars',
    'about:blank',
  ];
}

async function drainStream(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  while (true) {
    const { done } = await reader.read();
    if (done) {
      return;
    }
  }
}

async function readDevToolsUrl(
  stream: ReadableStream<Uint8Array>,
  timeoutMs: number,
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Chrome did not report a DevTools endpoint within ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    while (true) {
      const { value, done } = await Promise.race([reader.read(), expired]);
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
      if (match) {
        void drainStream(reader);
        return match[1]!;
      }
    }
    throw new Error(`Chrome exited without a DevTools endpoint: ${buffer.trim()}`);
  } finally {
    clearTimeout(timer);
  }
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

function cdpClient(ws: WebSocket, pending: Map<number, PendingCall>): Cdp {
  let nextId = 0;
  return {
    send(method, params = {}, sessionId) {
      return new Promise((ok, fail) => {
        const id = ++nextId;
        pending.set(id, { resolve: ok, reject: fail });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    },
    close() {
      ws.close();
    },
  };
}

function cdpMessage(pending: Map<number, PendingCall>, raw: unknown): void {
  const message = JSON.parse(String(raw)) as {
    id?: number;
    result?: unknown;
    error?: { message?: string };
  };
  if (message.id === undefined) {
    return;
  }
  const entry = pending.get(message.id);
  if (!entry) {
    return;
  }
  pending.delete(message.id);
  if (message.error) {
    entry.reject(new Error(message.error.message ?? 'CDP command failed'));
  } else {
    entry.resolve(message.result);
  }
}

function connectCdp(wsUrl: string): Promise<Cdp> {
  return new Promise((resolvePromise, rejectPromise) => {
    const ws = new WebSocket(wsUrl);
    const pending = new Map<number, PendingCall>();
    ws.onopen = () => resolvePromise(cdpClient(ws, pending));
    ws.onerror = () => rejectPromise(new Error('Chrome DevTools socket failed'));
    ws.onclose = () => {
      for (const entry of pending.values()) {
        entry.reject(new Error('Chrome DevTools socket closed'));
      }
      pending.clear();
    };
    ws.onmessage = (event) => cdpMessage(pending, event.data);
  });
}

export async function launchChrome(executable: string): Promise<ChromeHost> {
  const userDir = mkdtempSync(`${tmpdir()}/video-chrome-`);
  const proc = Bun.spawn([executable, ...chromeArgs(userDir)], {
    stdin: 'ignore',
    stdout: 'ignore',
    stderr: 'pipe',
  });
  try {
    const wsUrl = await readDevToolsUrl(proc.stderr, CHROME_TIMEOUT_MS);
    return { proc, userDir, cdp: await connectCdp(wsUrl) };
  } catch (error) {
    proc.kill();
    rmSync(userDir, { recursive: true, force: true });
    throw error;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function closeChrome(host: ChromeHost): Promise<void> {
  host.cdp.close();
  host.proc.kill();
  await Promise.race([host.proc.exited, sleep(CLOSE_TIMEOUT_MS)]);
  rmSync(host.userDir, { recursive: true, force: true });
}

const READY_EXPRESSION = `new Promise((resolve, reject) => {
  const started = performance.now();
  window.__exportErrors = [];
  addEventListener('error', (event) => window.__exportErrors.push(String(event.message || event.error)));
  addEventListener('unhandledrejection', (event) => window.__exportErrors.push(String(event.reason)));
  const poll = () => {
    if (window.__videoExport) return resolve(true);
    if (window.__exportErrors.length) return reject(new Error(window.__exportErrors[0]));
    if (performance.now() - started > 20000) return reject(new Error('export runtime never loaded'));
    setTimeout(poll, 20);
  };
  poll();
})`;

function exceptionText(response: EvaluationResponse): string {
  const details = response.exceptionDetails;
  return details?.exception?.description ?? details?.text ?? 'browser evaluation failed';
}

export async function evaluate(
  cdp: Cdp,
  sessionId: string,
  expression: string,
  timeoutMs: number,
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Browser page timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([
      cdp.send(
        'Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      ),
      expired,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function openPage(cdp: Cdp, url: string): Promise<string> {
  const target = (await cdp.send('Target.createTarget', { url: 'about:blank' })) as {
    targetId: string;
  };
  const attached = (await cdp.send('Target.attachToTarget', {
    targetId: target.targetId,
    flatten: true,
  })) as { sessionId: string };
  const { sessionId } = attached;
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Page.navigate', { url }, sessionId);
  const ready = (await evaluate(
    cdp,
    sessionId,
    READY_EXPRESSION,
    PAGE_READY_TIMEOUT_MS,
  )) as EvaluationResponse;
  if (ready.exceptionDetails) {
    throw new Error(exceptionText(ready));
  }
  return sessionId;
}

async function runSegment(cdp: Cdp, job: SegmentJob): Promise<ExportResult> {
  const expression = `window.__videoExport(${JSON.stringify(job.request)})`;
  const response = (await evaluate(
    cdp,
    job.sessionId,
    expression,
    SEGMENT_TIMEOUT_MS,
  )) as EvaluationResponse;
  if (response.exceptionDetails) {
    throw new Error(exceptionText(response));
  }
  const value = response.result?.value;
  if (!value) {
    throw new Error('Browser export returned no result');
  }
  return value;
}

function bitrateFor(width: number, height: number, fps: number, crf: number): number {
  const base = width * height * fps * DEFAULT_BITRATE_PER_PIXEL;
  const factor = 2 ** ((18 - crf) / 6);
  return Math.max(500_000, Math.round(base * factor));
}

function segmentRequests(params: {
  ranges: FrameRange[];
  start: number;
  fps: number;
  width: number;
  height: number;
  crf: number;
}): ExportRequest[] {
  return params.ranges.map((range, segment) => ({
    segment,
    start: params.start + range.startFrame / params.fps,
    frameCount: range.frameCount,
    width: params.width,
    height: params.height,
    fps: params.fps,
    bitrate: bitrateFor(params.width, params.height, params.fps, params.crf),
  }));
}

async function muxStream(params: {
  ffmpeg: string;
  segments: Uint8Array[][];
  fps: number;
  duration: number;
  audioPath?: string;
  out: string;
}): Promise<void> {
  const workDir = mkdtempSync(`${tmpdir()}/video-mux-`);
  try {
    const input = resolve(workDir, 'video.h264');
    writeFileSync(input, Buffer.concat(params.segments.flat()));
    const args = buildMuxArgs({
      input,
      fps: params.fps,
      duration: params.duration,
      audioPath: params.audioPath,
      out: params.out,
    });
    const proc = Bun.spawn([params.ffmpeg, ...args], { stdout: 'ignore', stderr: 'pipe' });
    const [code, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
    if (code !== 0) {
      throw new Error(`ffmpeg mux failed (exit ${code}): ${stderr.trim()}`);
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function phaseStats(values: number[]): PhaseStats {
  if (values.length === 0) {
    return { median: 0, p95: 0, mean: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    median: sorted[Math.floor(sorted.length / 2)]!,
    p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!,
    mean: sum / sorted.length,
  };
}

function aggregatePhases(results: ExportResult[]): WebRenderStats['phases'] {
  const merged = new Map<string, number[]>();
  for (const result of results) {
    for (const [key, values] of Object.entries(result.times)) {
      merged.set(key, [...(merged.get(key) ?? []), ...(values as number[])]);
    }
  }
  const get = (key: string): PhaseStats => phaseStats(merged.get(key) ?? []);
  return {
    render: get('render'),
    grade: get('grade'),
    encode: get('encode'),
    wait: get('wait'),
    transfer: get('transfer'),
  };
}

function progressReporter(
  server: ExportServer,
  total: number,
  onProgress?: (progress: WebProgress) => void,
): () => void {
  let reported = 0;
  let lastTotal = -1;
  return () => {
    const rendered = server.progress.reduce((sum, value) => sum + value, 0);
    if (rendered === lastTotal) {
      return;
    }
    lastTotal = rendered;
    if (onProgress) {
      onProgress({ rendered, total });
      return;
    }
    const every = Math.max(1, Math.round(total / 8));
    if (rendered >= reported + every || rendered === total) {
      reported = rendered;
      console.log(`Rendered ${rendered}/${total} frames`);
    }
  };
}

async function timed<T>(work: Promise<T>): Promise<{ value: T; ms: number }> {
  const started = performance.now();
  return { value: await work, ms: performance.now() - started };
}

async function openPages(
  cdp: Cdp,
  server: ExportServer,
  pages: number,
): Promise<{ sessions: string[]; ms: number }> {
  const started = performance.now();
  const sessions = await Promise.all(
    Array.from({ length: pages }, (_, index) => openPage(cdp, `${server.url}/?segment=${index}`)),
  );
  return { sessions, ms: performance.now() - started };
}

function settled<T>(result: PromiseSettledResult<T>, label: string): T {
  if (result.status === 'fulfilled') {
    return result.value;
  }
  throw new Error(`${label} failed`, { cause: result.reason });
}

async function startPages(params: {
  chrome: ChromeHost;
  bundle: string;
  options: WebRenderOptions;
  pages: number;
}): Promise<{ server: ExportServer; sessions: string[]; pageReadyMs: number }> {
  let report = () => {};
  const server = startServer({
    projectDir: params.options.projectDir,
    sceneBase: sceneBaseDir(params.options.projectDir, params.options.entry),
    bundle: params.bundle,
    html: exportPageHtml(),
    pages: params.pages,
    onProgress: () => report(),
  });
  report = progressReporter(server, params.options.frameCount, params.options.onProgress);
  try {
    const ready = await openPages(params.chrome.cdp, server, params.pages);
    return { server, sessions: ready.sessions, pageReadyMs: ready.ms };
  } catch (error) {
    server.stop();
    throw error;
  }
}

async function openSession(params: {
  executable: string;
  options: WebRenderOptions;
  pages: number;
}): Promise<HostSession> {
  const [bundleResult, hostResult] = await Promise.allSettled([
    timed(buildBundle(params.options.entry, params.options.projectDir)),
    timed(launchChrome(params.executable)),
  ]);
  if (hostResult.status === 'fulfilled' && bundleResult.status === 'rejected') {
    await closeChrome(hostResult.value.value);
  }
  const bundle = settled(bundleResult, 'Browser export bundle');
  const host = settled(hostResult, 'Chrome launch');
  try {
    const started = await startPages({
      chrome: host.value,
      bundle: bundle.value,
      options: params.options,
      pages: params.pages,
    });
    return {
      chrome: host.value,
      server: started.server,
      sessions: started.sessions,
      launchMs: host.ms,
      buildMs: bundle.ms,
      pageReadyMs: started.pageReadyMs,
    };
  } catch (error) {
    await closeChrome(host.value);
    throw error;
  }
}

async function runSegments(
  session: HostSession,
  requests: ExportRequest[],
): Promise<{ results: ExportResult[]; loopMs: number }> {
  const loopAt = performance.now();
  const results = await Promise.all(
    requests.map((request, index) =>
      runSegment(session.chrome.cdp, { sessionId: session.sessions[index]!, request }),
    ),
  );
  return { results, loopMs: performance.now() - loopAt };
}

function buildStats(params: {
  session: HostSession;
  options: WebRenderOptions;
  pages: number;
  results: ExportResult[];
  loopMs: number;
  muxMs: number;
  started: number;
}): WebRenderStats {
  const { session, options, pages, results, loopMs, muxMs, started } = params;
  return {
    pages,
    frames: options.frameCount,
    bytes: results.reduce((sum, result) => sum + result.bytes, 0),
    launchMs: session.launchMs,
    buildMs: session.buildMs,
    pageReadyMs: session.pageReadyMs,
    loopMs,
    muxMs,
    totalMs: performance.now() - started,
    msPerFrame: loopMs / options.frameCount,
    phases: aggregatePhases(results),
  };
}

function exportRequests(options: WebRenderOptions, pages: number): ExportRequest[] {
  return segmentRequests({
    ranges: splitRanges(options.frameCount, pages),
    start: options.start,
    fps: options.fps,
    width: options.width,
    height: options.height,
    crf: options.crf ?? 18,
  });
}

async function runMux(session: HostSession, options: WebRenderOptions): Promise<number> {
  const mux = await timed(
    muxStream({
      ffmpeg: options.ffmpeg ?? 'ffmpeg',
      segments: session.server.segments,
      fps: options.fps,
      duration: options.frameCount / options.fps,
      audioPath: options.audioPath,
      out: options.out,
    }),
  );
  return mux.ms;
}

export async function renderWebVideo(options: WebRenderOptions): Promise<WebRenderStats> {
  const executable = findChrome();
  if (!executable) {
    throw new Error(
      'Browser export needs a Chrome or Chromium binary: install Google Chrome or point VIDEO_CHROME at the executable',
    );
  }
  const started = performance.now();
  const pages = resolvePageCount(options.workers, options.frameCount);
  const session = await openSession({ executable, options, pages });
  try {
    const { results, loopMs } = await runSegments(session, exportRequests(options, pages));
    const muxMs = await runMux(session, options);
    const stats = buildStats({ session, options, pages, results, loopMs, muxMs, started });
    options.onProgress?.({ rendered: options.frameCount, total: options.frameCount });
    options.onStats?.(stats);
    return stats;
  } finally {
    session.server.stop();
    await closeChrome(session.chrome);
  }
}
