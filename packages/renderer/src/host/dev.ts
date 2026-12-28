/** @layout Live Bun preview server with HTML bundling and static assets */

import { existsSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Serve a video's index.html as a live Bun-bundled preview, plus static assets. */
const args = process.argv.slice(2);
const portText = args[0] === '--port' ? args[1] : (args[0] ?? '5174');
const port = Number(portText);
if (portText === undefined || !Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error(`Invalid port: ${portText ?? '(missing)'}`);
}

const root = process.cwd();
const { default: page } = await import(pathToFileURL(resolve(root, 'index.html')).href);

const server = Bun.serve({
  port,
  development: true,
  routes: { '/': page },
  fetch(request) {
    const pathname = new URL(request.url).pathname;
    const file = resolve(root, `.${pathname}`);
    if (file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile()) {
      return new Response(Bun.file(file));
    }
    return new Response('Not found', { status: 404 });
  },
});

console.log(`Preview ready at http://localhost:${server.port}`);
