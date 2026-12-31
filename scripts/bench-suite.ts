/** @layout Representative heavy-scene bench suite: city-sun, earth-at-night, quake-film, map-styles */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDemoScenes } from './run-videos.ts';
import { readRepresentativeDemos } from './verify-scope.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIN_FPS = 60;

function suiteEntries(): string[] {
  const demos = loadDemoScenes(ROOT);
  return readRepresentativeDemos(ROOT).map((name) => demos.get(name)!.path);
}

function suiteArgs(entries: readonly string[]): string[] {
  const bench = resolve(ROOT, 'packages/renderer/src/host/bench-cli.ts');
  const args = ['bun', bench, '--filter', 'video:', '--min-fps', String(MIN_FPS)];
  for (const entry of entries) {
    args.push('--video', entry);
  }
  return args;
}

async function main(): Promise<number> {
  const entries = suiteEntries();
  console.log(`▶ bench suite: ${entries.length} representative scenes, fps floor ${MIN_FPS}`);
  const child = Bun.spawn(suiteArgs(entries), {
    cwd: ROOT,
    stdio: ['inherit', 'inherit', 'inherit'],
  });
  return child.exited;
}

process.exit(await main());
