/** @layout Live Bun preview server with HTML bundling and static assets */

import { existsSync, statSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Serve a video's index.html as a live Bun-bundled preview, plus static assets. */
const args = process.argv.slice(2);
const portText = args[0] === '--port' ? args[1] : (args[0] ?? '5174');
const port = Number(portText);
if (portText === undefined || !Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error(`Invalid port: ${portText ?? '(missing)'}`);
}

const root = process.cwd();
const fontsDir = fileURLToPath(new URL('../../fonts/', import.meta.url));
const { default: page } = await import(pathToFileURL(resolve(root, 'index.html')).href);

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
