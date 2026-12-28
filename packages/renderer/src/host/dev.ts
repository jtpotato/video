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

import { existsSync, statSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { resolvePreviewPage } from './page.ts';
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
await prefetchScenes(root);
const { htmlPath } = resolvePreviewPage(root);
const { default: page } = await import(pathToFileURL(htmlPath).href);

function serveFont(pathname: string): Response {
  const file = resolve(fontsDir, basename(pathname));
  if (existsSync(file) && statSync(file).isFile()) {
    return new Response(Bun.file(file));
  }
  return new Response('Not found', { status: 404 });
}

const server = Bun.serve({
  port,
  development: true,
  routes: { '/': page },
  fetch(request) {
    const pathname = new URL(request.url).pathname;
    if (pathname.startsWith('/fonts/')) {
      return serveFont(pathname);
    }
    const file = resolve(root, `.${pathname}`);
    if (file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile()) {
      return new Response(Bun.file(file));
    }
    return new Response('Not found', { status: 404 });
  },
});

console.log(`Preview ready at http://localhost:${server.port}`);
