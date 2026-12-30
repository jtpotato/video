import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { captureScene } from '@video/renderer/testing';

import {
  loadActiveVideos,
  loadVideoProjects,
  parseCliArgs,
  parseTarget,
  planRuns,
} from '../scripts/run-videos.ts';
import { hasVideoCaches } from './helpers/scene-data.ts';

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

function tempDemosWorkspace(
  active: unknown,
  demos: Record<string, Record<string, string>>,
): string {
  const root = mkdtempSync(join(tmpdir(), 'video-demos-'));
  dirs.push(root);
  writeJson(join(root, 'package.json'), { workspaces: ['videos/*', 'demos/*', '!demos/legacy'] });
  writeJson(join(root, 'demos.json'), { active });
  for (const [name, scripts] of Object.entries(demos)) {
    writeJson(join(root, 'demos', name, 'package.json'), { scripts });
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
  alpha: { dev: 'dev', verify: 'verify' },
  beta: { dev: 'dev' },
};

describe('video target selection', () => {
  test('defaults to active projects and skips missing scripts', () => {
    const root = tempWorkspace(['alpha', 'beta'], SCRIPTS);
    const runs = planRuns({ root, action: 'verify', targets: [] });
    expect(runs).toEqual([{ project: 'alpha', script: 'verify', args: [] }]);
  });

  test('runs explicit projects, including inactive ones', () => {
    const root = tempWorkspace(['alpha'], SCRIPTS);
    expect(planRuns({ root, action: 'dev', targets: ['beta'] })).toEqual([
      { project: 'beta', script: 'dev', args: [] },
    ]);
    expect(planRuns({ root, action: 'verify', targets: ['alpha'] })).toEqual([
      { project: 'alpha', script: 'verify', args: [] },
    ]);
  });

  test('parses @video/ prefixed targets', () => {
    const root = tempWorkspace(['alpha'], SCRIPTS);
    const projects = loadVideoProjects(root);
    expect(parseTarget('@video/alpha', projects)).toEqual({ project: 'alpha' });
  });
});

describe('video target errors and --all', () => {
  test('errors on missing explicit scripts, scene targets, and unknown projects', () => {
    const root = tempWorkspace(['alpha'], SCRIPTS);
    expect(() => planRuns({ root, action: 'verify', targets: ['beta'] })).toThrow(
      'Video "beta" has no "verify" script',
    );
    expect(() => planRuns({ root, action: 'verify', targets: ['alpha/walk'] })).toThrow(
      'Invalid video target',
    );
    expect(() => planRuns({ root, action: 'verify', targets: ['alpha:walk'] })).toThrow(
      'Invalid video target',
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
    expect(parseCliArgs(['dev', 'alpha', '--all'])).toEqual({
      action: 'dev',
      targets: ['alpha'],
      all: true,
      extraArgs: [],
      list: false,
      help: false,
      demos: false,
    });
    expect(parseCliArgs(['still', 'alpha', '--still', '8'])).toEqual({
      action: 'still',
      targets: ['alpha'],
      all: false,
      extraArgs: ['--still', '8'],
      list: false,
      help: false,
      demos: false,
    });
    expect(parseCliArgs(['verify', '--', 'alpha', '--sheet'])).toEqual({
      action: 'verify',
      targets: [],
      all: false,
      extraArgs: ['alpha', '--sheet'],
      list: false,
      help: false,
      demos: false,
    });
    expect(parseCliArgs(['--list']).list).toBe(true);
    expect(parseCliArgs(['--help']).help).toBe(true);
  });
});

describe('runner demo CLI args', () => {
  test('parses --demos for an action and target', () => {
    const expected = {
      action: 'verify',
      targets: ['hello'],
      all: false,
      extraArgs: [],
      list: false,
      help: false,
      demos: true,
    };
    expect(parseCliArgs(['verify', '--demos', 'hello'])).toEqual(expected);
    expect(parseCliArgs(['verify', 'hello', '--demos'])).toEqual(expected);
  });

  test('parses --demos with passthrough args and --list', () => {
    expect(parseCliArgs(['verify', 'hello', '--demos', '--', '--sheet'])).toEqual({
      action: 'verify',
      targets: ['hello'],
      all: false,
      extraArgs: ['--sheet'],
      list: false,
      help: false,
      demos: true,
    });
    expect(parseCliArgs(['--list', '--demos'])).toEqual({
      action: undefined,
      targets: [],
      all: false,
      extraArgs: [],
      list: true,
      help: false,
      demos: true,
    });
  });
});

describe('demo workspace discovery', () => {
  test('discovers demos separately from videos and skips excluded folders', () => {
    const root = tempWorkspace(['alpha'], { alpha: { dev: 'dev' } });
    writeJson(join(root, 'package.json'), {
      workspaces: ['videos/*', 'demos/*', '!demos/legacy'],
    });
    writeJson(join(root, 'demos.json'), { active: ['hello'] });
    writeJson(join(root, 'demos', 'hello', 'package.json'), {
      name: '@video/demo-hello',
      scripts: { verify: 'verify' },
    });
    writeJson(join(root, 'demos', 'legacy', 'package.json'), {
      name: '@video/demo-legacy',
      scripts: { verify: 'verify' },
    });
    const demos = loadVideoProjects(root, 'demos');
    expect([...demos.keys()]).toEqual(['hello']);
    expect(demos.get('hello')?.packageName).toBe('@video/demo-hello');
    expect(demos.get('hello')?.dir).toBe(join(root, 'demos', 'hello'));
    expect([...loadVideoProjects(root).keys()]).toEqual(['alpha']);
    expect(loadActiveVideos(root, demos, 'demos.json')).toEqual(['hello']);
  });

  test('defaults demo package names and rejects unknown active demos', () => {
    const root = tempDemosWorkspace(['hello', 'hello'], { hello: { dev: 'dev' } });
    const demos = loadVideoProjects(root, 'demos');
    expect(demos.get('hello')?.packageName).toBe('@video/demo-hello');
    expect(loadActiveVideos(root, demos, 'demos.json')).toEqual(['hello']);
    const unknown = tempDemosWorkspace(['missing'], { hello: { dev: 'dev' } });
    const unknownDemos = loadVideoProjects(unknown, 'demos');
    expect(() => loadActiveVideos(unknown, unknownDemos, 'demos.json')).toThrow(
      'Unknown active demo "missing" in demos.json',
    );
    const malformed = tempDemosWorkspace('hello', { hello: { dev: 'dev' } });
    const malformedDemos = loadVideoProjects(malformed, 'demos');
    expect(() => loadActiveVideos(malformed, malformedDemos, 'demos.json')).toThrow(
      'demos.json must contain an "active" array of demo names',
    );
  });
});

describe('demo target selection', () => {
  test('defaults to active demos and runs explicit or --all demo targets', () => {
    const root = tempDemosWorkspace(['hello'], {
      hello: { dev: 'dev', verify: 'verify' },
      extra: { dev: 'dev' },
    });
    expect(planRuns({ root, action: 'verify', targets: [], dir: 'demos' })).toEqual([
      { project: 'hello', script: 'verify', args: [] },
    ]);
    expect(planRuns({ root, action: 'dev', targets: ['hello'], dir: 'demos' })).toEqual([
      { project: 'hello', script: 'dev', args: [] },
    ]);
    const all = planRuns({ root, action: 'dev', targets: [], all: true, dir: 'demos' });
    expect(all.map((run) => run.project)).toEqual(['extra', 'hello']);
    expect(() => planRuns({ root, action: 'verify', targets: ['extra'], dir: 'demos' })).toThrow(
      'Demo "extra" has no "verify" script',
    );
    expect(() => planRuns({ root, action: 'dev', targets: ['nope'], dir: 'demos' })).toThrow(
      'Unknown demo "nope"',
    );
  });

  test('keeps video planning unaffected when demos exist', () => {
    const root = tempDemosWorkspace(['hello'], { hello: { dev: 'dev' } });
    writeJson(join(root, 'videos.json'), { active: ['alpha'] });
    writeJson(join(root, 'videos', 'alpha', 'package.json'), {
      name: '@video/alpha',
      scripts: { dev: 'dev' },
    });
    expect(planRuns({ root, action: 'dev', targets: [] })).toEqual([
      { project: 'alpha', script: 'dev', args: [] },
    ]);
  });
});

describe('repository active videos', () => {
  test('root scripts target only active projects by default', () => {
    const projects = loadVideoProjects(REPO_ROOT);
    const active = loadActiveVideos(REPO_ROOT, projects);
    expect(projects.has('south-korea')).toBe(true);
    expect(projects.has('map-starter')).toBe(true);
    const runs = planRuns({ root: REPO_ROOT, action: 'dev', targets: [] });
    expect(runs.map((run) => run.project)).toEqual(active);
    const oneOff = planRuns({ root: REPO_ROOT, action: 'dev', targets: ['map-starter'] });
    expect(oneOff).toEqual([{ project: 'map-starter', script: 'dev', args: [] }]);
  });
});

describe('repository demos', () => {
  test('discovers demos separately from videos with demo root scripts', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      workspaces: string[];
      scripts: Record<string, string>;
    };
    expect(pkg.workspaces).toContain('demos/*');
    for (const action of ['dev', 'still', 'verify', 'render', 'list']) {
      expect(pkg.scripts[`demo:${action}`]).toContain('--demos');
    }
    const demos = loadVideoProjects(REPO_ROOT, 'demos');
    expect(demos.has('hello')).toBe(true);
    expect(demos.get('hello')?.packageName).toBe('@video/demo-hello');
    expect(loadVideoProjects(REPO_ROOT).has('hello')).toBe(false);
    const active = loadActiveVideos(REPO_ROOT, demos, 'demos.json');
    expect(active).toContain('hello');
    expect(active.every((name) => demos.has(name))).toBe(true);
    expect(planRuns({ root: REPO_ROOT, action: 'verify', targets: [], dir: 'demos' })).toEqual(
      active.map((project) => ({ project, script: 'verify', args: [] })),
    );
    ]);
    expect(
      planRuns({ root: REPO_ROOT, action: 'verify', targets: ['hello'], dir: 'demos' }),
    ).toEqual([{ project: 'hello', script: 'verify', args: [] }]);
  });

  test('hello demo scene renders deterministically with a title and circle', async () => {
    const entry = await import('../demos/hello/src/video.ts');
    const first = await captureScene(entry, 2);
    const second = await captureScene(entry, 2);
    expect(first.texts).toContain('Hello from @video/renderer');
    expect(first.calls.some((call) => call.name === 'arc')).toBe(true);
    expect(second.calls).toEqual(first.calls);
    expect(second.writes).toEqual(first.writes);
  });

  test('hasVideoCaches resolves videos by default and demos when asked', () => {
    expect(hasVideoCaches('south-korea', ['missing-cache.json'])).toBe(false);
    expect(hasVideoCaches('hello', ['missing-cache.json'], 'demos')).toBe(false);
    expect(hasVideoCaches('hello', [], 'demos')).toBe(true);
  });
});
