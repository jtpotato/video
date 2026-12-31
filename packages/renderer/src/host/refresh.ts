/** @layout Refresh stale video data caches by re-running scene loaders in a fresh Bun process */

import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function refreshSource(root: string): string {
  const scenes = pathToFileURL(fileURLToPath(new URL('./scenes.ts', import.meta.url))).href;
  const platform = pathToFileURL(fileURLToPath(new URL('./platform.ts', import.meta.url))).href;
  return [
    `const { registerHostPlatform } = await import(${JSON.stringify(platform)});`,
    `const { prefetchScenes } = await import(${JSON.stringify(scenes)});`,
    `registerHostPlatform();`,
    `await prefetchScenes(${JSON.stringify(resolve(root))});`,
  ].join('\n');
}

export async function refreshScenes(root: string): Promise<boolean> {
  const proc = Bun.spawn([process.execPath, '-e', refreshSource(root)], {
    cwd: resolve(root),
    stdout: 'ignore',
    stderr: 'inherit',
  });
  return (await proc.exited) === 0;
}
