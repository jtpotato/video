/**
 * @layout Live Bun preview server with generated page, HMR, and static assets
 *
 * Serve a video project's preview page (custom `index.html` or generated) with
 * Bun's dev server, hot reload, static assets, and bundled fonts.
 *
 * ```bash
 * bun packages/renderer/src/host/dev.ts --port 5175
 * ```
 */

import './font-env.ts';

import { existsSync, statSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { resolvePreviewPage } from './page.ts';
import { createPreviewRenderServer } from './preview-render.ts';
import { refreshScenes } from './refresh.ts';
import { prefetchScenes } from './scenes.ts';

/** Serve a project's preview page (custom index.html or generated) as a live Bun-bundled preview, plus static assets and bundled fonts. */
function flagValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

function positionalArg(args: string[], flags: string[]): string | undefined {
  return args.find((arg, index) => !arg.startsWith('--') && !flags.includes(args[index - 1] ?? ''));
}

const args = process.argv.slice(2);
const portText = flagValue(args, '--port') ?? positionalArg(args, ['--port']) ?? '5174';
const port = Number(portText);
if (portText === undefined || !Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error(`Invalid port: ${portText ?? '(missing)'}`);
}

const root = process.cwd();
const fontsDir = fileURLToPath(new URL('../../fonts/', import.meta.url));
const { htmlPath } = resolvePreviewPage(root);
const { default: page } = await import(pathToFileURL(htmlPath).href);

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

function serveFont(pathname: string): Response {
  const file = resolve(fontsDir, basename(pathname));
  if (isFile(file)) {
    return new Response(Bun.file(file));
  }
  return new Response('Not found', { status: 404 });
}

let prefetch: Promise<void> | undefined;
let prefetching = false;

function startPrefetch(): void {
  if (prefetch) {
    return;
  }
  prefetching = true;
  prefetch = prefetchScenes(root)
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`Scene data prefetch failed: ${message}`);
    })
    .finally(() => {
      prefetching = false;
    });
}

function hostCliPath(): string {
  const tsPath = fileURLToPath(new URL('./cli.ts', import.meta.url));
  return existsSync(tsPath) ? tsPath : fileURLToPath(new URL('./cli.js', import.meta.url));
}

const previewRenders = createPreviewRenderServer({ root, cliPath: hostCliPath() });

/** Serve a static file, waiting for background data prefetch when a browser asks for a missing cache. */
async function resolveStaticFile(pathname: string): Promise<string | undefined> {
  const file = resolve(root, `.${pathname}`);
  if (!file.startsWith(root + sep)) {
    return undefined;
  }
  while (!isFile(file)) {
    if (!pathname.endsWith('.json') || (prefetch && !prefetching)) {
      return undefined;
    }
    startPrefetch();
    await Bun.sleep(25);
  }
  return file;
}

let refreshing: Promise<boolean> | undefined;

function refreshData(): Promise<boolean> {
  if (!refreshing) {
    refreshing = refreshScenes(root)
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`Scene data refresh failed: ${message}`);
        return false;
      })
      .finally(() => {
        refreshing = undefined;
      });
  }
  return refreshing;
}

/** Regenerate a cached JSON file through a browser's stale-cache validation POST. */
async function refreshStaticJson(pathname: string): Promise<Response> {
  const file = resolve(root, `.${pathname}`);
  if (!file.startsWith(root + sep) || !isFile(file)) {
    return new Response('Not found', { status: 404 });
  }
  if (!(await refreshData())) {
    return new Response('Failed to refresh cached data', { status: 502 });
  }
  return new Response(Bun.file(file));
}

const server = Bun.serve({
  port,
  development: true,
  routes: { '/': page },
  async fetch(request) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/__preview/render' || pathname.startsWith('/__preview/render/')) {
      return (await previewRenders.handle(request)) ?? new Response('Not found', { status: 404 });
    }
    if (pathname.startsWith('/fonts/')) {
      return serveFont(pathname);
    }
    if (request.method === 'POST' && pathname.endsWith('.json')) {
      return refreshStaticJson(pathname);
    }
    const file = await resolveStaticFile(pathname);
    if (file) {
      return new Response(Bun.file(file));
    }
    return new Response('Not found', { status: 404 });
  },
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    previewRenders.cancelAll();
    process.exit(0);
  });
}

console.log(`Preview ready at http://localhost:${server.port}`);
