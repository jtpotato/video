/** @layout Live Bun preview server with generated page, HMR, and static assets */

import './font-env.ts';

import { existsSync, statSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { dataStorePathForPathname } from '../data-store.ts';
import { sceneBaseDir } from './browser-bundle.ts';
import { resolvePreviewPage } from './page.ts';
import { registerHostPlatform } from './platform.ts';
import { createPreviewOpenServer, OPEN_ROUTE } from './preview-open.ts';
import { createPreviewRenderServer } from './preview-render.ts';
import { refreshScenes } from './refresh.ts';
import { loadSceneRegistry, prefetchScenes, type SceneRegistry } from './scenes.ts';

function flagValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

function positionalArg(args: string[], flags: string[]): string | undefined {
  return args.find((arg, index) => !arg.startsWith('--') && !flags.includes(args[index - 1] ?? ''));
}

function resolveInitialScene(root: string, requested: string | undefined): string | undefined {
  if (requested === undefined) {
    return undefined;
  }
  const registry = loadSceneRegistry(root);
  const match = registry.scenes.find((scene) => scene.name === requested);
  if (!match) {
    const available = registry.scenes.map((scene) => scene.name).join(', ');
    throw new Error(`Unknown scene "${requested}" (available: ${available})`);
  }
  return match.name;
}

const args = process.argv.slice(2);
const portText = flagValue(args, '--port') ?? positionalArg(args, ['--port', '--scene']) ?? '5174';
const port = Number(portText);
if (portText === undefined || !Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error(`Invalid port: ${portText ?? '(missing)'}`);
}

registerHostPlatform();
const root = process.cwd();
const scene = resolveInitialScene(root, flagValue(args, '--scene'));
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
const previewOpen = createPreviewOpenServer({ root });

let cachedRegistry: SceneRegistry | undefined;

function registry(): SceneRegistry {
  cachedRegistry ??= loadSceneRegistry(root);
  return cachedRegistry;
}

function sceneQuery(url: string | null): string | undefined {
  if (!url) {
    return undefined;
  }
  try {
    return new URL(url).searchParams.get('scene') ?? undefined;
  } catch {
    return undefined;
  }
}

function sceneBases(request: Request): string[] {
  const scenes = registry();
  const requested =
    sceneQuery(request.url) ??
    sceneQuery(request.headers.get('referer')) ??
    scene ??
    scenes.defaultScene;
  const match = scenes.scenes.find((entry) => entry.name === requested);
  if (!match) {
    return [root];
  }
  const base = sceneBaseDir(root, resolve(root, match.entry));
  return base === root ? [root] : [base, root];
}

function staticFile(bases: string[], pathname: string): string | undefined {
  for (const base of bases) {
    const file = resolve(base, `.${pathname}`);
    if (file.startsWith(base + sep) && isFile(file)) {
      return file;
    }
  }
  const storeFile = dataStorePathForPathname(pathname);
  return storeFile && isFile(storeFile) ? storeFile : undefined;
}

async function resolveStaticFile(request: Request, pathname: string): Promise<string | undefined> {
  const bases = sceneBases(request);
  while (true) {
    const file = staticFile(bases, pathname);
    if (file !== undefined) {
      return file;
    }
    if (!pathname.endsWith('.json') || (prefetch && !prefetching)) {
      return undefined;
    }
    startPrefetch();
    await Bun.sleep(25);
  }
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

async function refreshStaticJson(request: Request, pathname: string): Promise<Response> {
  const file = staticFile(sceneBases(request), pathname);
  if (!file) {
    return new Response('Not found', { status: 404 });
  }
  if (!(await refreshData())) {
    return new Response('Failed to refresh cached data', { status: 502 });
  }
  return new Response(Bun.file(file));
}

async function previewRoute(request: Request, pathname: string): Promise<Response | undefined> {
  if (pathname === '/__preview/render' || pathname.startsWith('/__preview/render/')) {
    return previewRenders.handle(request);
  }
  if (pathname === OPEN_ROUTE || pathname === `${OPEN_ROUTE}/`) {
    return previewOpen.handle(request);
  }
  return undefined;
}

async function staticRoute(request: Request, pathname: string): Promise<Response> {
  if (pathname.startsWith('/fonts/')) {
    return serveFont(pathname);
  }
  if (request.method === 'POST' && pathname.endsWith('.json')) {
    return refreshStaticJson(request, pathname);
  }
  const file = await resolveStaticFile(request, pathname);
  return file ? new Response(Bun.file(file)) : new Response('Not found', { status: 404 });
}

const server = Bun.serve({
  port,
  development: true,
  routes: { '/': page },
  async fetch(request) {
    const pathname = new URL(request.url).pathname;
    const handled = await previewRoute(request, pathname);
    return handled ?? staticRoute(request, pathname);
  },
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    previewRenders.cancelAll();
    process.exit(0);
  });
}

const query = scene === undefined ? '' : `/?scene=${encodeURIComponent(scene)}`;
console.log(`Preview ready at http://localhost:${server.port}${query}`);
