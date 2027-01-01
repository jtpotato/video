import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { captureScene } from '@video/renderer/testing';

import {
  loadActiveVideos,
  loadDemoProject,
  loadDemoScenes,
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
  scripts: Record<string, string>,
  scenes: string[] = ['hello', 'extra'],
): string {
  const root = mkdtempSync(join(tmpdir(), 'video-demos-'));
  dirs.push(root);
  writeJson(join(root, 'package.json'), { workspaces: ['videos/*', 'demos'] });
  writeJson(join(root, 'demos', 'package.json'), { name: '@video/demos', scripts });
  const entries: Record<string, string> = {};
  for (const name of scenes) {
    entries[name] = `${name}/src/video.ts`;
    const entry = join(root, 'demos', name, 'src', 'video.ts');
    mkdirSync(dirname(entry), { recursive: true });
    writeFileSync(entry, 'export {};\n');
  }
  writeJson(join(root, 'demos', 'scenes.json'), { default: scenes[0], scenes: entries });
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

describe('demo project discovery', () => {
  test('loads the single demos project and its scenes registry', () => {
    const root = tempDemosWorkspace({ verify: 'verify' });
    const project = loadDemoProject(root);
    expect(project.name).toBe('demos');
    expect(project.packageName).toBe('@video/demos');
    expect(project.dir).toBe(join(root, 'demos'));
    const scenes = loadDemoScenes(root);
    expect([...scenes.keys()]).toEqual(['hello', 'extra']);
    expect(scenes.get('hello')?.entry).toBe('hello/src/video.ts');
    expect(scenes.get('hello')?.path).toBe(join(root, 'demos', 'hello', 'src', 'video.ts'));
    expect(loadVideoProjects(root, 'demos').size).toBe(0);
  });
});

describe('demo scene targets', () => {
  test('plans one demos project run with scene targets or all scenes', () => {
    const root = tempDemosWorkspace({ dev: 'dev', verify: 'verify', still: 'still' });
    expect(planRuns({ root, action: 'verify', targets: [], dir: 'demos' })).toEqual([
      { project: 'demos', script: 'verify', args: [] },
    ]);
    expect(planRuns({ root, action: 'verify', targets: ['hello'], dir: 'demos' })).toEqual([
      { project: 'demos', script: 'verify', args: ['hello'] },
    ]);
    expect(planRuns({ root, action: 'dev', targets: ['hello'], dir: 'demos' })).toEqual([
      { project: 'demos', script: 'dev', args: ['--scene', 'hello'] },
    ]);
  });

  test('forwards extra args and runs every scene with --all', () => {
    const root = tempDemosWorkspace({ still: 'still', dev: 'dev' });
    expect(
      planRuns({
        root,
        action: 'still',
        targets: ['extra', 'hello'],
        extraArgs: ['--still', '8'],
        dir: 'demos',
      }),
    ).toEqual([{ project: 'demos', script: 'still', args: ['extra', 'hello', '--still', '8'] }]);
    expect(planRuns({ root, action: 'dev', targets: [], all: true, dir: 'demos' })).toEqual([
      { project: 'demos', script: 'dev', args: [] },
    ]);
  });
});

describe('demo target errors', () => {
  test('rejects unknown scenes, missing scripts, and conflicting dev targets', () => {
    const root = tempDemosWorkspace({ dev: 'dev' });
    expect(() => planRuns({ root, action: 'dev', targets: ['nope'], dir: 'demos' })).toThrow(
      'Unknown demo scene "nope"',
    );
    expect(() =>
      planRuns({ root, action: 'dev', targets: ['hello', 'extra'], dir: 'demos' }),
    ).toThrow('dev accepts at most one demo scene');
    expect(() =>
      planRuns({ root, action: 'dev', targets: ['hello'], all: true, dir: 'demos' }),
    ).toThrow('Cannot combine --all with explicit demo scene targets');
    expect(() => planRuns({ root, action: 'verify', targets: [], dir: 'demos' })).toThrow(
      'Demo project "demos" has no "verify" script',
    );
  });

  test('keeps video planning unaffected when demos exist', () => {
    const root = tempDemosWorkspace({ dev: 'dev' });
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

describe('one CLI surface targets', () => {
  test('resolves demo scene names without --demos, preferring video projects', () => {
    const root = tempDemosWorkspace({ still: 'still', dev: 'dev' });
    writeJson(join(root, 'videos.json'), { active: ['alpha'] });
    writeJson(join(root, 'videos', 'alpha', 'package.json'), {
      name: '@video/alpha',
      scripts: { still: 'still', dev: 'dev' },
    });
    writeJson(join(root, 'videos', 'hello', 'package.json'), {
      name: '@video/hello',
      scripts: { still: 'still' },
    });
    expect(
      planRuns({ root, action: 'still', targets: ['hello'], extraArgs: ['--still', '3'] }),
    ).toEqual([{ project: 'hello', script: 'still', args: ['--still', '3'] }]);
    expect(
      planRuns({ root, action: 'still', targets: ['extra'], extraArgs: ['--still', '3'] }),
    ).toEqual([{ project: 'demos', script: 'still', args: ['extra', '--still', '3'] }]);
    expect(() => planRuns({ root, action: 'still', targets: ['alpha', 'extra'] })).toThrow(
      'Cannot combine video project and demo scene targets',
    );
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
  test('is one @video/demos workspace with demo root scripts', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      workspaces: string[];
      scripts: Record<string, string>;
    };
    expect(pkg.workspaces).toContain('demos');
    expect(pkg.workspaces).not.toContain('demos/*');
    for (const name of Object.keys(pkg.scripts)) {
      expect(name.startsWith('demo:')).toBe(false);
    }
    expect(pkg.scripts.list).toContain('--list');
    expect(pkg.scripts.still).toBe('bun scripts/run-videos.ts still');
    const project = loadDemoProject(REPO_ROOT);
    expect(project.packageName).toBe('@video/demos');
    expect(project.scripts).toHaveProperty('dev');
    expect(loadVideoProjects(REPO_ROOT).has('hello')).toBe(false);
  });

  test('registers all nine demos as scenes and plans scene targets', () => {
    const scenes = loadDemoScenes(REPO_ROOT);
    expect([...scenes.keys()]).toEqual([
      'hello',
      'code-to-video',
      'map-styles',
      'quake-pulse',
      'city-sun',
      'seoul-busan',
      'world-cities',
      'earth-at-night',
      'quake-film',
    ]);
    expect(planRuns({ root: REPO_ROOT, action: 'verify', targets: [], dir: 'demos' })).toEqual([
      { project: 'demos', script: 'verify', args: [] },
    ]);
    expect(
      planRuns({ root: REPO_ROOT, action: 'verify', targets: ['hello'], dir: 'demos' }),
    ).toEqual([{ project: 'demos', script: 'verify', args: ['hello'] }]);
  });
});

describe('repository demo scenes', () => {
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
