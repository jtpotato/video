import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadActiveVideos,
  loadVideoProjects,
  parseCliArgs,
  parseTarget,
  planRuns,
} from '../scripts/run-videos.ts';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const dirs: string[] = [];

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
}

function tempWorkspace(active: unknown, videos: Record<string, Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'video-active-'));
  dirs.push(root);
  writeJson(join(root, 'package.json'), { workspaces: ['videos/*', '!videos/legacy'] });
  writeJson(join(root, 'videos.json'), { active });
  for (const [name, scripts] of Object.entries(videos)) {
    writeJson(join(root, 'videos', name, 'package.json'), { name: `@video/${name}`, scripts });
  }
  return root;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('active video config', () => {
  test('discovers workspace videos and skips excluded folders', () => {
    const root = tempWorkspace(['alpha'], {
      alpha: { dev: 'dev' },
      beta: { dev: 'dev' },
      legacy: { dev: 'dev' },
    });
    const projects = loadVideoProjects(root);
    expect([...projects.keys()]).toEqual(['alpha', 'beta']);
    expect(projects.get('alpha')?.packageName).toBe('@video/alpha');
  });

  test('loads active videos and rejects unknown or malformed entries', () => {
    const root = tempWorkspace(['alpha', 'alpha'], { alpha: { dev: 'dev' }, beta: { dev: 'dev' } });
    const projects = loadVideoProjects(root);
    expect(loadActiveVideos(root, projects)).toEqual(['alpha']);

    const unknown = tempWorkspace(['missing'], { alpha: { dev: 'dev' } });
    expect(() => loadActiveVideos(unknown, loadVideoProjects(unknown))).toThrow(
      'Unknown active video "missing"',
    );

    const malformed = tempWorkspace('alpha', { alpha: { dev: 'dev' } });
    expect(() => loadActiveVideos(malformed, loadVideoProjects(malformed))).toThrow(
      'must contain an "active" array',
    );
  });
});

const SCRIPTS = {
  alpha: { dev: 'dev', verify: 'verify', 'verify:walk': 'verify:walk' },
  beta: { dev: 'dev' },
};

describe('video target selection', () => {
  test('defaults to active projects and skips missing scripts', () => {
    const root = tempWorkspace(['alpha', 'beta'], SCRIPTS);
    const runs = planRuns({ root, action: 'verify', targets: [] });
    expect(runs).toEqual([{ project: 'alpha', script: 'verify', args: [] }]);
  });

  test('runs explicit projects and scenes, including inactive ones', () => {
    const root = tempWorkspace(['alpha'], SCRIPTS);
    expect(planRuns({ root, action: 'dev', targets: ['beta'] })).toEqual([
      { project: 'beta', script: 'dev', args: [] },
    ]);
    expect(planRuns({ root, action: 'verify', targets: ['alpha/walk'] })).toEqual([
      { project: 'alpha', scene: 'walk', script: 'verify:walk', args: [] },
    ]);
    expect(planRuns({ root, action: 'verify', targets: ['alpha:walk'] })).toEqual([
      { project: 'alpha', scene: 'walk', script: 'verify:walk', args: [] },
    ]);
  });

  test('parses @video/ prefixed targets', () => {
    const root = tempWorkspace(['alpha'], SCRIPTS);
    const projects = loadVideoProjects(root);
    expect(parseTarget('@video/alpha/walk', projects)).toEqual({ project: 'alpha', scene: 'walk' });
  });
});

describe('video target errors and --all', () => {
  test('errors on missing explicit scripts and unknown targets', () => {
    const root = tempWorkspace(['alpha'], SCRIPTS);
    expect(() => planRuns({ root, action: 'verify', targets: ['beta'] })).toThrow(
      'Video "beta" has no "verify" script',
    );
    expect(() => planRuns({ root, action: 'verify', targets: ['alpha/nope'] })).toThrow(
      'Video "alpha" has no "verify:nope" script',
    );
    expect(() => planRuns({ root, action: 'dev', targets: ['nope'] })).toThrow(
      'Unknown video "nope"',
    );
    expect(() => planRuns({ root, action: 'dev', targets: ['alpha/'] })).toThrow(
      'Invalid video target',
    );
  });

  test('--all runs every project and forwards extra args', () => {
    const root = tempWorkspace(['alpha'], SCRIPTS);
    const runs = planRuns({
      root,
      action: 'dev',
      targets: [],
      all: true,
      extraArgs: ['--port', '6000'],
    });
    expect(runs).toEqual([
      { project: 'alpha', script: 'dev', args: ['--port', '6000'] },
      { project: 'beta', script: 'dev', args: ['--port', '6000'] },
    ]);
    expect(() => planRuns({ root, action: 'dev', targets: ['alpha'], all: true })).toThrow(
      'Cannot combine --all',
    );
  });
});

describe('runner CLI args', () => {
  test('parses action, targets, flags, and passthrough args', () => {
    expect(parseCliArgs(['dev', 'alpha/walk', '--all'])).toEqual({
      action: 'dev',
      targets: ['alpha/walk'],
      all: true,
      extraArgs: [],
      list: false,
      help: false,
    });
    expect(parseCliArgs(['still', 'alpha', '--still', '8'])).toEqual({
      action: 'still',
      targets: ['alpha'],
      all: false,
      extraArgs: ['--still', '8'],
      list: false,
      help: false,
    });
    expect(parseCliArgs(['verify', '--', 'alpha', '--sheet'])).toEqual({
      action: 'verify',
      targets: [],
      all: false,
      extraArgs: ['alpha', '--sheet'],
      list: false,
      help: false,
    });
    expect(parseCliArgs(['--list']).list).toBe(true);
    expect(parseCliArgs(['--help']).help).toBe(true);
  });
});

describe('repository active videos', () => {
  test('root scripts target only active projects by default', () => {
    const projects = loadVideoProjects(REPO_ROOT);
    const active = loadActiveVideos(REPO_ROOT, projects);
    expect(projects.has('buramsan')).toBe(true);
    expect(projects.has('map-starter')).toBe(true);
    const runs = planRuns({ root: REPO_ROOT, action: 'dev', targets: [] });
    expect(runs.map((run) => run.project)).toEqual(active);
    const oneOff = planRuns({ root: REPO_ROOT, action: 'dev', targets: ['map-starter'] });
    expect(oneOff).toEqual([{ project: 'map-starter', script: 'dev', args: [] }]);
  });
});
