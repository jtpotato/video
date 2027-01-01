/** @layout Browser frame host: headless Chrome renders scenes through the WebGL grade and posts pixels back */

import { existsSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Camera } from '../core/camera.ts';
import type { TextRunRecord } from '../core/canvas-probe.ts';
import type { LabelRecord, TimeRefUse } from '../core/diagnostics.ts';
import type { Frame } from '../core/frame.ts';
import { dataStorePathForPathname } from '../data-store.ts';
import type { LayoutFootprint } from '../scene/ledger.ts';
import { browserBundleSource, buildBrowserBundle, sceneBaseDir } from './browser-bundle.ts';
import {
  type Cdp,
  type ChromeHost,
  closeChrome,
  evaluate,
  type EvaluationResponse,
  findChrome,
  launchChrome,
} from './web-render.ts';

export interface FrameSize {
  width: number;
  height: number;
}

export interface FrameProbeRequest {
  time: number;
  instrument?: boolean;
  runtime?: boolean;
  determinism?: boolean;
  pixels?: boolean;
  tile?: FrameSize;
  out?: FrameSize;
}

export interface StillRequest {
  time: number;
}

export interface SheetRequest {
  times: number[];
  labels: string[];
  tileWidth: number;
  tileHeight: number;
  columns: number;
  gutter: number;
  labelHeight: number;
}

export interface FrameProbeMeta {
  time: number;
  width: number;
  height: number;
  runs?: TextRunRecord[];
  nonFinite?: string[];
  smallText?: { text: string; size: number }[];
  runtime?: FrameRuntimeInfo;
  determinism?: boolean;
  layout?: readonly LayoutFootprint[];
}

export interface FrameProbeResult extends FrameProbeMeta {
  pixels: Uint8Array;
  tile?: Uint8Array;
}

export interface FrameRuntimeInfo {
  labels: LabelRecord[];
  timeUses: TimeRefUse[];
  credits: string[];
  camera?: Camera;
  safe: Frame['safe'];
  width: number;
  height: number;
}

export interface BrowserFrameHost {
  probe(request: FrameProbeRequest): Promise<FrameProbeResult>;
  still(time: number): Promise<Uint8Array>;
  sheet(request: SheetRequest): Promise<Uint8Array>;
  close(): Promise<void>;
}

interface Transfer {
  meta: FrameProbeMeta & { png?: boolean };
  pixels: Uint8Array;
  tile?: Uint8Array;
}

interface PendingTransfer {
  resolve: (value: Transfer) => void;
  reject: (error: Error) => void;
}

interface FrameServer {
  url: string;
  pending: Map<string, PendingTransfer>;
  stop(): void;
}

interface FrameSession {
  chrome: ChromeHost;
  server: FrameServer;
  sessionId: string;
  nextToken: number;
}

const FONTS_DIR = fileURLToPath(new URL('../../fonts/', import.meta.url));
const FONT_FACES = [
  { family: 'Instrument Serif', file: 'InstrumentSerif-Regular.ttf', weight: '400' },
  { family: 'Noto Sans', file: 'NotoSans-Variable.ttf', weight: '100 900' },
  { family: 'Noto Sans KR', file: 'NotoSansKR-Variable.ttf', weight: '100 900' },
  { family: 'Noto Sans Mono', file: 'NotoSansMono-Variable.ttf', weight: '100 900' },
];
const FRAME_TIMEOUT_MS = 30_000;
const PAGE_READY_TIMEOUT_MS = 60_000;

function runtimePath(): string {
  const tsPath = fileURLToPath(new URL('./browser-frames-runtime.ts', import.meta.url));
  return existsSync(tsPath)
    ? tsPath
    : fileURLToPath(new URL('./browser-frames-runtime.js', import.meta.url));
}

function fontFaceCss(): string {
  return FONT_FACES.map(
    ({ family, file, weight }) =>
      `@font-face{font-family:"${family}";src:url("/fonts/${file}") format("truetype");font-weight:${weight};font-style:normal;font-display:block;}`,
  ).join('\n');
}

function framePageHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>@video/renderer frames</title>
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
    cache: 'frames',
    entry,
    projectDir,
    source: browserBundleSource({ entry, runtime: runtimePath(), install: 'installFrameRuntime' }),
    label: 'Browser frames bundle',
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

function decodeTransfer(body: Uint8Array): Transfer {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const hasTile = view.getUint8(0) === 1;
  const metaLength = view.getUint32(1, true);
  const meta = JSON.parse(
    new TextDecoder().decode(body.subarray(5, 5 + metaLength)),
  ) as FrameProbeMeta & { png?: boolean };
  let offset = 5 + metaLength;
  const pixelsLength = view.getUint32(offset, true);
  offset += 4;
  const pixels = body.slice(offset, offset + pixelsLength);
  offset += pixelsLength;
  const tileLength = view.getUint32(offset, true);
  offset += 4;
  const tile = hasTile ? body.slice(offset, offset + tileLength) : undefined;
  return { meta, pixels, tile };
}

function deliver(server: FrameServer, request: Request, url: URL): Promise<Response> {
  const token = url.searchParams.get('token') ?? '';
  const pending = server.pending.get(token);
  if (!pending) {
    return Promise.resolve(new Response('Unknown token', { status: 400 }));
  }
  server.pending.delete(token);
  return request.arrayBuffer().then((body) => {
    try {
      const decoded = decodeTransfer(new Uint8Array(body));
      pending.resolve({ meta: decoded.meta, pixels: decoded.pixels, tile: decoded.tile });
      return new Response(null, { status: 204 });
    } catch (error) {
      pending.reject(error instanceof Error ? error : new Error(String(error)));
      return new Response('Bad frame body', { status: 400 });
    }
  });
}

function startServer(params: {
  projectDir: string;
  sceneBase: string;
  bundle: string;
}): FrameServer {
  const server: FrameServer = { url: '', pending: new Map(), stop() {} };
  const instance = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (request.method === 'POST' && url.pathname === '/__frames/put') {
        return deliver(server, request, url);
      }
      if (url.pathname === '/') {
        return new Response(framePageHtml(), { headers: { 'content-type': 'text/html' } });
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

const READY_EXPRESSION = `new Promise((resolve, reject) => {
  const started = performance.now();
  window.__frameErrors = [];
  addEventListener('error', (event) => window.__frameErrors.push(String(event.message || event.error)));
  addEventListener('unhandledrejection', (event) => window.__frameErrors.push(String(event.reason)));
  const poll = () => {
    if (window.__videoFrames) return resolve(true);
    if (window.__frameErrors.length) return reject(new Error(window.__frameErrors[0]));
    if (performance.now() - started > 20000) return reject(new Error('frame runtime never loaded'));
    setTimeout(poll, 20);
  };
  poll();
})`;

function exceptionText(response: EvaluationResponse): string {
  const details = response.exceptionDetails;
  return details?.exception?.description ?? details?.text ?? 'browser evaluation failed';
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

function waitForTransfer(server: FrameServer, token: string): Promise<Transfer> {
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      server.pending.delete(token);
      rejectPromise(new Error('Frame transfer timed out'));
    }, FRAME_TIMEOUT_MS);
    server.pending.set(token, {
      resolve(value) {
        clearTimeout(timer);
        resolvePromise(value);
      },
      reject(error) {
        clearTimeout(timer);
        rejectPromise(error);
      },
    });
  });
}

async function callPage(
  session: FrameSession,
  method: string,
  request: unknown,
): Promise<Transfer> {
  const token = String(session.nextToken++);
  const pending = waitForTransfer(session.server, token);
  const expression = `window.__videoFrames.${method}(${JSON.stringify(token)}, ${JSON.stringify(request)})`;
  const response = (await evaluate(
    session.chrome.cdp,
    session.sessionId,
    expression,
    FRAME_TIMEOUT_MS,
  )) as EvaluationResponse;
  if (response.exceptionDetails) {
    const failure = new Error(exceptionText(response));
    session.server.pending.get(token)?.reject(failure);
    throw failure;
  }
  const value = response.result?.value as { error?: string } | null | undefined;
  if (value?.error) {
    session.server.pending.get(token)?.reject(new Error(value.error));
    throw new Error(value.error);
  }
  return pending;
}

async function openSession(entry: string, projectDir: string): Promise<FrameSession> {
  const executable = findChrome();
  if (!executable) {
    throw new Error(
      'Browser frames need a Chrome or Chromium binary: install Google Chrome or point VIDEO_CHROME at the executable',
    );
  }
  const [bundleResult, hostResult] = await Promise.allSettled([
    buildBundle(entry, projectDir),
    launchChrome(executable),
  ]);
  if (bundleResult.status === 'rejected') {
    if (hostResult.status === 'fulfilled') {
      await closeChrome(hostResult.value);
    }
    throw bundleResult.reason;
  }
  if (hostResult.status === 'rejected') {
    throw new Error('Browser frame session failed to start', { cause: hostResult.reason });
  }
  const sceneBase = sceneBaseDir(projectDir, entry);
  const server = startServer({ projectDir, sceneBase, bundle: bundleResult.value });
  try {
    const sessionId = await openPage(hostResult.value.cdp, `${server.url}/`);
    return { chrome: hostResult.value, server, sessionId, nextToken: 1 };
  } catch (error) {
    server.stop();
    await closeChrome(hostResult.value);
    throw error;
  }
}

export async function openBrowserFrames(
  entry: string,
  projectDir: string,
): Promise<BrowserFrameHost> {
  const session = await openSession(entry, projectDir);
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;
    session.server.stop();
    await closeChrome(session.chrome);
  };
  return {
    async probe(request) {
      const transfer = await callPage(session, 'probe', request);
      return {
        ...transfer.meta,
        pixels: transfer.pixels,
        ...(transfer.tile ? { tile: transfer.tile } : {}),
      };
    },
    async still(time) {
      const transfer = await callPage(session, 'still', { time });
      return transfer.pixels;
    },
    async sheet(request) {
      const transfer = await callPage(session, 'sheet', request);
      return transfer.pixels;
    },
    close,
  };
}
