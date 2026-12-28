import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { clearLayerCache, resetCanvasPlatform, type VideoSpec } from '@video/renderer';
import { initVideoProject } from '@video/renderer/init';
import { verifyVideo } from '@video/renderer/verify';

const repoRoot = resolve(import.meta.dir, '..');

function tempRoot(): string {
  const cacheDir = join(repoRoot, 'node_modules/.cache');
  mkdirSync(cacheDir, { recursive: true });
  const root = mkdtempSync(join(cacheDir, 'init-test-'));
  mkdirSync(join(root, 'videos'), { recursive: true });
  writeFileSync(join(root, 'videos.json'), '{\n  "active": []\n}\n');
  return root;
}

test('initVideoProject scaffolds a project, picks a free port, and registers it active', () => {
  const root = tempRoot();
  try {
    const existing = join(root, 'videos', 'existing');
    mkdirSync(existing, { recursive: true });
    writeFileSync(
      join(existing, 'package.json'),
      JSON.stringify({ scripts: { dev: 'bun ../../dev.ts --port 5175' } }),
    );
    const result = initVideoProject({ name: 'demo-video', root });
    expect(result.port).toBe(5176);
    expect(result.files).toEqual([
      'videos/demo-video/package.json',
      'videos/demo-video/scenes.json',
      'videos/demo-video/src/video.ts',
      'videos.json',
    ]);
    expect(existsSync(join(result.dir, 'src/video.ts'))).toBe(true);
    const scenes = JSON.parse(readFileSync(join(result.dir, 'scenes.json'), 'utf8'));
    expect(scenes).toEqual({ default: 'video', scenes: { video: 'src/video.ts' } });
    const active = JSON.parse(readFileSync(join(root, 'videos.json'), 'utf8'));
    expect(active.active).toEqual(['demo-video']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('initVideoProject writes a starter scene that renders and verifies cleanly', async () => {
  const root = tempRoot();
  try {
    const result = initVideoProject({ name: 'demo-video', root });
    const module = (await import(pathToFileURL(join(result.dir, 'src/video.ts')).href)) as {
      default: VideoSpec;
    };
    expect(module.default.name).toBe('demo-video');
    const report = verifyVideo(module.default, { times: [0, 0.5, 1.4], scale: 0.25 });
    expect(report.issues).toEqual([]);
  } finally {
    resetCanvasPlatform();
    clearLayerCache();
    rmSync(root, { recursive: true, force: true });
  }
});

test('initVideoProject validates names, folders, and ports', () => {
  const root = tempRoot();
  try {
    expect(() => initVideoProject({ name: 'Bad Name', root })).toThrow('Invalid project name');
    expect(() => initVideoProject({ name: 'demo', root, port: 0 })).toThrow('--port');
    initVideoProject({ name: 'demo', root, port: 6000 });
    expect(() => initVideoProject({ name: 'demo', root })).toThrow('already exists');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
