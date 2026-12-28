import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { refreshScenes } from '../packages/renderer/src/host/refresh.ts';
import {
  loadSceneRegistry,
  prefetchScenes,
  resolveCliScenes,
  sceneOutputPaths,
} from '../packages/renderer/src/host/scenes.ts';

const dirs: string[] = [];

function tempProject(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'video-scenes-'));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('scene registry', () => {
  test('falls back to src/video.ts when scenes.json is absent', () => {
    const root = tempProject({ 'src/video.ts': 'export default {};\n' });
    expect(loadSceneRegistry(root)).toEqual({
      defaultScene: 'default',
      scenes: [{ name: 'default', entry: 'src/video.ts' }],
    });
  });

  test('loads scenes in declaration order with an explicit default', () => {
    const root = tempProject({
      'src/video.ts': 'export default {};\n',
      'src/walk.ts': 'export default {};\n',
      'scenes.json': JSON.stringify({
        default: 'walk',
        scenes: { arrival: 'src/video.ts', walk: 'src/walk.ts' },
      }),
    });
    expect(loadSceneRegistry(root)).toEqual({
      defaultScene: 'walk',
      scenes: [
        { name: 'arrival', entry: 'src/video.ts' },
        { name: 'walk', entry: 'src/walk.ts' },
      ],
    });
  });

  test('defaults to the first scene when default is omitted', () => {
    const root = tempProject({
      'src/video.ts': 'export default {};\n',
      'scenes.json': JSON.stringify({ scenes: { arrival: 'src/video.ts' } }),
    });
    expect(loadSceneRegistry(root).defaultScene).toBe('arrival');
  });
});

describe('scene prefetch', () => {
  test('imports the default scene first, then the remaining scenes in order', async () => {
    const log = join(mkdtempSync(join(tmpdir(), 'video-scenes-order-')), 'order.log');
    dirs.push(join(log, '..'));
    const entry = (name: string) =>
      `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(log)}, '${name}');\nexport default {};\n`;
    const root = tempProject({
      'src/video.ts': entry('arrival'),
      'src/walk.ts': entry('walk'),
      'scenes.json': JSON.stringify({
        default: 'walk',
        scenes: { arrival: 'src/video.ts', walk: 'src/walk.ts' },
      }),
    });
    await prefetchScenes(root);
    expect(readFileSync(log, 'utf8')).toBe('walkarrival');
  });
});

describe('scene data refresh', () => {
  test('refetches a cache that fails validation in a fresh process', async () => {
    const cacheModule = pathToFileURL(
      resolve(import.meta.dir, '../packages/data/src/cache.ts'),
    ).href;
    const scene = [
      `import { loadCachedJson } from ${JSON.stringify(cacheModule)};`,
      `const isCurrent = (value: unknown) => (value as { version?: number } | null)?.version === 2;`,
      `await loadCachedJson('scenes test', { cache: new URL('./data/basemap.json', import.meta.url), validate: isCurrent }, async () => ({ version: 2 }));`,
      'export default {};',
    ].join('\n');
    const root = tempProject({
      'src/video.ts': scene,
      'src/data/basemap.json': JSON.stringify({ version: 1 }),
    });
    expect(await refreshScenes(root)).toBe(true);
    expect(JSON.parse(readFileSync(join(root, 'src/data/basemap.json'), 'utf8'))).toEqual({
      version: 2,
    });
  });

  test('reports a failed refresh', async () => {
    const root = tempProject({
      'src/video.ts': `throw new Error('upstream unavailable');\n`,
    });
    expect(await refreshScenes(root)).toBe(false);
  });
});

describe('scene registry validation', () => {
  test('rejects malformed registries and missing entries', () => {
    const noEntry = tempProject({ 'scenes.json': JSON.stringify({ scenes: {} }) });
    expect(() => loadSceneRegistry(noEntry)).toThrow('must define at least one scene');

    const badJson = tempProject({ 'scenes.json': '{' });
    expect(() => loadSceneRegistry(badJson)).toThrow('Failed to read');

    const badShape = tempProject({ 'scenes.json': JSON.stringify({ scenes: [] }) });
    expect(() => loadSceneRegistry(badShape)).toThrow('must contain a "scenes" object');

    const badName = tempProject({
      'src/video.ts': 'export default {};\n',
      'scenes.json': JSON.stringify({ scenes: { 'bad name': 'src/video.ts' } }),
    });
    expect(() => loadSceneRegistry(badName)).toThrow('Invalid scene name');

    const badEntry = tempProject({
      'scenes.json': JSON.stringify({ scenes: { arrival: 42 } }),
    });
    expect(() => loadSceneRegistry(badEntry)).toThrow('must map to an entry file path');

    const badDefault = tempProject({
      'src/video.ts': 'export default {};\n',
      'scenes.json': JSON.stringify({ default: 'nope', scenes: { arrival: 'src/video.ts' } }),
    });
    expect(() => loadSceneRegistry(badDefault)).toThrow('Unknown default scene');

    const missing = tempProject({
      'scenes.json': JSON.stringify({ scenes: { arrival: 'src/missing.ts' } }),
    });
    expect(() => loadSceneRegistry(missing)).toThrow('Missing video entry');
  });
});

describe('CLI scene resolution', () => {
  test('uses the registry when no entries are given', () => {
    const root = tempProject({
      'src/video.ts': 'export default {};\n',
      'src/walk.ts': 'export default {};\n',
      'scenes.json': JSON.stringify({
        scenes: { arrival: 'src/video.ts', walk: 'src/walk.ts' },
      }),
    });
    expect(resolveCliScenes(root, [])).toEqual([
      { name: 'arrival', entry: 'src/video.ts', path: join(root, 'src/video.ts') },
      { name: 'walk', entry: 'src/walk.ts', path: join(root, 'src/walk.ts') },
    ]);
  });

  test('names explicit entries from their filenames', () => {
    const root = tempProject({
      'src/video.ts': 'export default {};\n',
      'src/walk.ts': 'export default {};\n',
    });
    expect(resolveCliScenes(root, ['src/video.ts', 'src/walk.ts'])).toEqual([
      { name: 'video', entry: 'src/video.ts', path: join(root, 'src/video.ts') },
      { name: 'walk', entry: 'src/walk.ts', path: join(root, 'src/walk.ts') },
    ]);
    expect(() => resolveCliScenes(root, ['src/missing.ts'])).toThrow('Missing video entry');
  });
});

describe('scene output paths', () => {
  test('keeps legacy names for single-scene projects', () => {
    expect(sceneOutputPaths('default', false, 'map-starter', 7)).toEqual({
      still: 'output/still-7.png',
      sheet: 'output/contact-sheet.png',
      render: 'output/map-starter.mp4',
    });
  });

  test('includes the scene name for multi-scene projects', () => {
    expect(sceneOutputPaths('walk', true, 'south-korea-walk', 6)).toEqual({
      still: 'output/still-walk-6.png',
      sheet: 'output/contact-sheet-walk.png',
      render: 'output/walk.mp4',
    });
  });
});
