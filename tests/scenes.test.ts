import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { refreshScenes } from '../packages/renderer/src/host/refresh.ts';
import {
  importSceneEntry,
  loadSceneRegistry,
  prefetchScenes,
  resolveCliScenes,
  type ResolvedSceneEntry,
  type SceneEntry,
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
      `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(log)}, '${name}');\nexport default { name: '${name}', width: 16, height: 16, fps: 10, duration: 1, render: () => {} };\n`;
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
    const rendererUrl = pathToFileURL(resolve('packages/renderer/src/index.ts')).href;
    const scene = [
      `import { defineScene, video } from ${JSON.stringify(rendererUrl)};`,
      `import { loadCachedJson } from ${JSON.stringify(cacheModule)};`,
      `const isCurrent = (value: unknown) => (value as { version?: number } | null)?.version === 2;`,
      `export default defineScene({`,
      `  name: 'cache',`,
      `  data: { data: () => loadCachedJson('scenes test', { cache: new URL('./data/basemap.json', import.meta.url), validate: isCurrent }, async () => ({ version: 2 })) },`,
      `  build: () => video({ name: 'cache', duration: 1, render: () => {} }),`,
      `});`,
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

describe('parallel scene CLI', () => {
  test('checks every scene through worker processes and merges JSON reports', () => {
    const rendererUrl = pathToFileURL(resolve('packages/renderer/src/index.ts')).href;
    const cli = resolve('packages/renderer/src/host/cli.ts');
    const scene = [
      `import { video } from '${rendererUrl}';`,
      "export default video({ name: 'a', width: 32, height: 32, fps: 10, duration: 1,",
      "  render: (f) => f.clear(f.time < 0.5 ? '#000000' : '#ffffff') });",
      '',
    ].join('\n');
    const root = tempProject({
      'scenes.json': JSON.stringify({ default: 'a', scenes: { a: 'src/a.ts', b: 'src/b.ts' } }),
      'src/a.ts': scene,
      'src/b.ts': scene,
    });
    const result = Bun.spawnSync(['bun', cli, '--check', '--json', '--times', '0,1'], {
      cwd: root,
    });
    expect(result.exitCode).toBe(0);
    const report = JSON.parse(result.stdout.toString()) as {
      ok: boolean;
      scenes: { scene: string; ok: boolean; frames: number; sheet?: string }[];
    };
    expect(report.ok).toBe(true);
    expect(report.scenes.map((item) => item.scene)).toEqual(['a', 'b']);
    expect(report.scenes.map((item) => item.frames)).toEqual([2, 2]);
  });
});

describe('registry entry types', () => {
  test('exposes SceneEntry and ResolvedSceneEntry types', () => {
    const entry: SceneEntry = { name: 'arrival', entry: 'src/video.ts' };
    const resolved: ResolvedSceneEntry = { ...entry, path: '/tmp/project/src/video.ts' };
    expect(resolved.name).toBe('arrival');
    expect(resolved.path).toContain('src/video.ts');
  });
});

describe('importSceneEntry', () => {
  test('resolves plain VideoSpec and defineScene() entry modules', async () => {
    const rendererUrl = pathToFileURL(resolve('packages/renderer/src/index.ts')).href;
    const root = tempProject({
      'src/plain.ts': `import { video } from ${JSON.stringify(rendererUrl)};\nexport default video({ name: 'plain', duration: 1, render: () => {} });\n`,
      'src/lazy.ts': `import { defineScene, video } from ${JSON.stringify(rendererUrl)};\nexport default defineScene({ name: 'lazy', data: { n: () => 2 }, build: ({ n }) => video({ name: 'lazy', duration: n, render: () => {} }) });\n`,
    });
    expect((await importSceneEntry(join(root, 'src/plain.ts'))).name).toBe('plain');
    const lazy = await importSceneEntry(join(root, 'src/lazy.ts'));
    expect(lazy.name).toBe('lazy');
    expect(lazy.duration).toBe(2);
  });

  test('throws a descriptive error for missing or invalid default exports', async () => {
    const root = tempProject({
      'src/invalid.ts': 'export default { nope: true };\n',
      'src/none.ts': 'export const x = 1;\n',
    });
    const invalidPath = join(root, 'src/invalid.ts');
    await expect(importSceneEntry(invalidPath)).rejects.toThrow(
      `${invalidPath} must export a default VideoSpec or defineScene(...) definition`,
    );
    const nonePath = join(root, 'src/none.ts');
    await expect(importSceneEntry(nonePath)).rejects.toThrow(
      `${nonePath} must export a default VideoSpec or defineScene(...) definition`,
    );
  });

  test('propagates lazy loader failures with scene context', async () => {
    const rendererUrl = pathToFileURL(resolve('packages/renderer/src/index.ts')).href;
    const root = tempProject({
      'src/broken.ts': `import { defineScene, video } from ${JSON.stringify(rendererUrl)};\nexport default defineScene({ name: 'broken', data: { map: () => { throw new Error('loader boom'); } }, build: () => video({ duration: 1, render: () => {} }) });\n`,
    });
    const path = join(root, 'src/broken.ts');
    await expect(importSceneEntry(path)).rejects.toThrow(
      `Failed to load scene data "map" for "broken" (${path}): loader boom`,
    );
  });
});

describe('prefetch diagnostics', () => {
  const rendererUrl = pathToFileURL(resolve('packages/renderer/src/index.ts')).href;

  test('logs validateVideo diagnostics once per scene, errors before warnings', async () => {
    const source = (name: string) =>
      `import { video } from ${JSON.stringify(rendererUrl)};\nexport default video({ name: '${name}', duration: 2, markers: { late: 3 }, camera: [[3, { x: 0 }]], render: () => {} });\n`;
    const root = tempProject({
      'src/video.ts': source('alpha'),
      'scenes.json': JSON.stringify({ default: 'alpha', scenes: { alpha: 'src/video.ts' } }),
    });
    const original = console.warn;
    const warnings: string[] = [];
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };
    try {
      await prefetchScenes(root);
      expect(warnings).toHaveLength(2);
      expect(warnings[0]).toContain('[alpha] [error] marker-out-of-range');
      expect(warnings[0]).toContain('Marker "late" is at 3s, after the video duration (2s).');
      expect(warnings[1]).toContain('[alpha] [warning] camera-key-out-of-range');
      expect(warnings[1]).toContain('Raise duration or move the key earlier.');

      warnings.length = 0;
      await prefetchScenes(root, { diagnostics: false });
      expect(warnings).toEqual([]);
    } finally {
      console.warn = original;
    }
  });
});

const rendererUrl = pathToFileURL(resolve('packages/renderer/src/index.ts')).href;

function warningScene(name: string): string {
  return [
    `import { video } from ${JSON.stringify(rendererUrl)};`,
    `export default video({ name: '${name}', width: 32, height: 32, fps: 10, duration: 2,`,
    `  camera: [[3, { x: 0, y: 0, zoom: 1 }]],`,
    `  render: (f) => { f.clear('#000000'); f.circle([5 + f.time * 10, 16], 4, '#ffffff'); } });`,
    '',
  ].join('\n');
}

describe('CLI diagnostic output', () => {
  test('prints formatted warnings with hints and error/warning counts without failing', () => {
    const cli = resolve('packages/renderer/src/host/cli.ts');
    const root = tempProject({ 'src/video.ts': warningScene('warn') });
    const result = Bun.spawnSync(['bun', cli, '--check', '--times', '0,1'], { cwd: root });
    const stdout = result.stdout.toString();
    expect(result.exitCode).toBe(0);
    expect(stdout).toContain(
      '[warning] camera-key-out-of-range (warn, t=3s): Camera key 0 is at 3s, after the video duration (2s); the camera move never finishes. — Raise duration or move the key earlier.',
    );
    expect(stdout).toContain('Checked 2 frames: 0 error(s), 1 warning(s)');
  });

  test('includes subject and hint in JSON issues', () => {
    const cli = resolve('packages/renderer/src/host/cli.ts');
    const root = tempProject({ 'src/video.ts': warningScene('warn') });
    const result = Bun.spawnSync(['bun', cli, '--check', '--json', '--times', '0,1'], {
      cwd: root,
    });
    expect(result.exitCode).toBe(0);
    const report = JSON.parse(result.stdout.toString()) as {
      ok: boolean;
      scenes: { issues: { kind: string; subject?: string; hint?: string; time: number }[] }[];
    };
    expect(report.ok).toBe(true);
    const issues = report.scenes[0]!.issues;
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      kind: 'camera-key-out-of-range',
      subject: 'camera key 0',
      hint: 'Raise duration or move the key earlier.',
      time: 3,
    });
  });
});
