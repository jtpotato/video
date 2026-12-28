/**
 * @layout Refresh stale video data caches by re-running scene loaders in a fresh Bun process
 */

import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function refreshSource(root: string): string {
  const scenes = pathToFileURL(fileURLToPath(new URL('./scenes.ts', import.meta.url))).href;
  return [
    `const { prefetchScenes } = await import(${JSON.stringify(scenes)});`,
    `await prefetchScenes(${JSON.stringify(resolve(root))});`,
  ].join('\n');
}

/**
 * Re-run a video project's scene loaders in a fresh Bun process.
 *
 * Loaders validate existing caches (for example an outdated `osmSpec` fingerprint)
 * and refetch anything stale, so a dev server serving cached JSON files can heal
 * old caches without a restart.
 *
 * @param root Video project directory.
 * @returns True when every scene loader completed without errors.
 */
export async function refreshScenes(root: string): Promise<boolean> {
  const proc = Bun.spawn([process.execPath, '-e', refreshSource(root)], {
    cwd: resolve(root),
    stdout: 'ignore',
    stderr: 'inherit',
  });
  return (await proc.exited) === 0;
}
