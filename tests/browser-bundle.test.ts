import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  browserBundleSource,
  buildBrowserBundle,
  bundleCacheDir,
} from '../packages/renderer/src/host/browser-bundle.ts';

function writeScenes(root: string, markers: string[]): string[] {
  const runtime = join(root, 'runtime.ts');
  writeFileSync(runtime, 'export function installRuntime(): void {}\n');
  return markers.map((marker) => {
    const path = join(root, `${marker}.ts`);
    writeFileSync(path, `export default { name: '${marker}-marker' };\n`);
    return path;
  });
}

function buildAll(root: string, entries: string[]): Promise<string[]> {
  const runtime = join(root, 'runtime.ts');
  return Promise.all(
    entries.map((entry) =>
      buildBrowserBundle({
        cache: 'frames',
        entry,
        projectDir: root,
        source: browserBundleSource({ entry, runtime, install: 'installRuntime' }),
        label: 'Browser frames bundle',
      }),
    ),
  );
}

describe('browser bundle cache', () => {
  test('maps distinct scene entries to distinct cache dirs', () => {
    const root = '/project';
    const first = bundleCacheDir(root, 'frames', '/project/src/arrival.ts');
    const second = bundleCacheDir(root, 'frames', '/project/src/geology.ts');
    expect(first).not.toBe(second);
    expect(first).toBe(bundleCacheDir(root, 'frames', '/project/src/arrival.ts'));
    expect(
      first.startsWith(resolve(root, 'node_modules/.cache/@video/renderer/frames') + '/'),
    ).toBe(true);
  });

  test('builds each scene into its own bundle concurrently', async () => {
    const root = mkdtempSync(join(tmpdir(), 'video-bundle-'));
    try {
      const bundles = await buildAll(root, writeScenes(root, ['arrival', 'geology']));
      expect(bundles[0]).toContain('arrival-marker');
      expect(bundles[0]).not.toContain('geology-marker');
      expect(bundles[1]).toContain('geology-marker');
      expect(bundles[1]).not.toContain('arrival-marker');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
