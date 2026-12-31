/** @layout Maps git changes or target names to scenes for change-scoped verification */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, relative, resolve } from 'node:path';

import { loadSceneRegistry } from '../packages/renderer/src/host/scenes.ts';
import {
  type DemoScene,
  demosDir,
  loadDemoScenes,
  loadVideoProjects,
  type ProjectDir,
} from './run-videos.ts';

export interface SceneTarget {
  project: string;
  kind: ProjectDir;
  scene: string;
  entry: string;
  projectDir: string;
}

export interface ProjectTarget {
  name: string;
  kind: ProjectDir;
  scenes?: string[];
}

export interface ChangedScope {
  base?: string;
  files: string[];
  library: boolean;
  projects: ProjectTarget[];
  scenes: SceneTarget[];
}

export interface ExplicitTargetOptions {
  demosOnly?: boolean;
}

export const REPRESENTATIVE_DEMOS = ['city-sun', 'earth-at-night', 'quake-film', 'map-styles'];

const IGNORED_PREFIXES = ['docs/', 'examples/', 'tests/', '.github/'];
const IGNORED_FILES = new Set(['README.md', 'AGENTS.md', '.gitignore', 'LICENSE']);

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

function gitOptional(root: string, args: string[]): string | undefined {
  try {
    return git(root, args);
  } catch {
    return undefined;
  }
}

function resolveBaseRef(root: string, explicit?: string): string {
  if (explicit) {
    return explicit;
  }
  const upstream = gitOptional(root, [
    'rev-parse',
    '--abbrev-ref',
    '--symbolic-full-name',
    '@{upstream}',
  ]);
  if (upstream) {
    return upstream;
  }
  for (const candidate of ['origin/main', 'main']) {
    if (gitOptional(root, ['rev-parse', '--verify', candidate])) {
      return candidate;
    }
  }
  return 'HEAD~1';
}

function changedFiles(root: string, base?: string): string[] {
  const baseRef = resolveBaseRef(root, base);
  const mergeBase = gitOptional(root, ['merge-base', baseRef, 'HEAD']) ?? baseRef;
  const diff = git(root, ['diff', '--name-only', mergeBase]);
  const untracked = gitOptional(root, ['ls-files', '--others', '--exclude-standard']) ?? '';
  const files = [...diff.split('\n'), ...untracked.split('\n')]
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return [...new Set(files)].sort();
}

function projectFromFile(
  root: string,
  file: string,
  demos: Map<string, DemoScene>,
): ProjectTarget | undefined {
  const parts = file.split('/');
  if (parts.length < 3) {
    return undefined;
  }
  const [dir, name] = parts;
  if (dir === 'demos' && name && demos.has(name)) {
    return { kind: 'demos', name: 'demos', scenes: [name] };
  }
  if (dir === 'videos' && name && existsSync(resolve(root, 'videos', name, 'package.json'))) {
    return { kind: 'videos', name };
  }
  return undefined;
}

function isIgnoredFile(file: string): boolean {
  return IGNORED_FILES.has(file) || IGNORED_PREFIXES.some((prefix) => file.startsWith(prefix));
}

export function readRepresentativeDemos(root: string): string[] {
  const demos = loadDemoScenes(root);
  for (const name of REPRESENTATIVE_DEMOS) {
    if (!demos.has(name)) {
      throw new Error(`Representative demo "${name}" is missing from demos/scenes.json`);
    }
  }
  return [...REPRESENTATIVE_DEMOS];
}

function mergeTargets(projects: Map<string, ProjectTarget>, target: ProjectTarget): void {
  const key = `${target.kind}/${target.name}`;
  const existing = projects.get(key);
  if (!existing) {
    projects.set(key, target);
    return;
  }
  if (existing.kind === 'demos' && target.kind === 'demos') {
    existing.scenes = [...new Set([...(existing.scenes ?? []), ...(target.scenes ?? [])])].sort();
  }
}

function archivedPrefixes(root: string): string[] {
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
    workspaces?: unknown;
  };
  const entries = Array.isArray(pkg.workspaces) ? pkg.workspaces : [];
  return entries
    .filter((entry): entry is string => typeof entry === 'string' && entry.startsWith('!'))
    .map((entry) => `${entry.slice(1).replace(/\/$/, '')}/`);
}

function classifyFiles(
  root: string,
  files: readonly string[],
): { library: boolean; projects: ProjectTarget[] } {
  const demos = loadDemoScenes(root);
  const archived = archivedPrefixes(root);
  const projects = new Map<string, ProjectTarget>();
  let library = false;
  for (const file of files) {
    if (archived.some((prefix) => file.startsWith(prefix))) {
      continue;
    }
    const target = projectFromFile(root, file, demos);
    if (target) {
      mergeTargets(projects, target);
    } else if (!isIgnoredFile(file)) {
      library = true;
    }
  }
  if (library) {
    mergeTargets(projects, {
      kind: 'demos',
      name: 'demos',
      scenes: readRepresentativeDemos(root),
    });
  }
  return { library, projects: [...projects.values()] };
}

function demoSceneTargets(root: string, names: readonly string[] | undefined): SceneTarget[] {
  const dir = demosDir(root);
  const demos = loadDemoScenes(root);
  const wanted = names ?? [...demos.keys()];
  return wanted.map((name) => {
    const scene = demos.get(name);
    if (!scene) {
      throw new Error(`Unknown demo scene "${name}" (available: ${[...demos.keys()].join(', ')})`);
    }
    return {
      project: 'demos',
      kind: 'demos' as const,
      scene: name,
      entry: scene.path,
      projectDir: dir,
    };
  });
}

export function sceneTargetsForProjects(
  root: string,
  projects: readonly ProjectTarget[],
): SceneTarget[] {
  const scenes: SceneTarget[] = [];
  for (const project of projects) {
    if (project.kind === 'demos') {
      scenes.push(...demoSceneTargets(root, project.scenes));
      continue;
    }
    const projectDir = resolve(root, project.kind, project.name);
    const registry = loadSceneRegistry(projectDir);
    for (const scene of registry.scenes) {
      scenes.push({
        project: project.name,
        kind: project.kind,
        scene: scene.name,
        entry: resolve(projectDir, scene.entry),
        projectDir,
      });
    }
  }
  return scenes;
}

export function resolveChangedScope(root: string, base?: string): ChangedScope {
  const files = changedFiles(root, base);
  const classified = classifyFiles(root, files);
  return {
    base,
    files,
    library: classified.library,
    projects: classified.projects,
    scenes: sceneTargetsForProjects(root, classified.projects),
  };
}

function projectTargetForName(
  root: string,
  name: string,
  options: ExplicitTargetOptions,
): ProjectTarget {
  const demos = loadDemoScenes(root);
  if (demos.has(name)) {
    return { kind: 'demos', name: 'demos', scenes: [name] };
  }
  const videos = loadVideoProjects(root, 'videos');
  if (!options.demosOnly && videos.has(name)) {
    return { kind: 'videos', name };
  }
  const available = [...demos.keys(), ...(options.demosOnly ? [] : videos.keys())].join(', ');
  const noun = options.demosOnly ? 'demo' : 'project';
  throw new Error(`Unknown ${noun} "${name}" (available: ${available})`);
}

function findProjectDir(entryPath: string): string {
  let dir = dirname(entryPath);
  while (dir !== dirname(dir)) {
    if (existsSync(resolve(dir, 'package.json'))) {
      return dir;
    }
    dir = dirname(dir);
  }
  return dirname(entryPath);
}

function sceneNameForEntry(entryPath: string, projectDir: string): string {
  const registry = loadSceneRegistry(projectDir);
  const match = registry.scenes.find((scene) => resolve(projectDir, scene.entry) === entryPath);
  return match?.name ?? basename(entryPath, extname(entryPath));
}

function sceneTargetForPath(root: string, name: string): SceneTarget {
  const entry = resolve(root, name);
  const projectDir = findProjectDir(entry);
  const rel = relative(root, projectDir).split('\\').join('/');
  const parts = rel.split('/');
  if (parts[0] === 'demos' && parts.length === 1) {
    const scene = sceneNameForEntry(entry, projectDir);
    return { project: 'demos', kind: 'demos', scene, entry, projectDir };
  }
  if (parts.length < 2 || parts[0] !== 'videos') {
    throw new Error(`Scene entry "${name}" must live under demos/ or videos/<name>/`);
  }
  return {
    project: parts[1]!,
    kind: 'videos',
    scene: sceneNameForEntry(entry, projectDir),
    entry,
    projectDir,
  };
}

export function resolveExplicitScenes(
  root: string,
  names: readonly string[],
  options: ExplicitTargetOptions = {},
): SceneTarget[] {
  const targets: SceneTarget[] = [];
  for (const name of names) {
    if (name.endsWith('.ts')) {
      targets.push(sceneTargetForPath(root, name));
      continue;
    }
    const project = projectTargetForName(root, name, options);
    targets.push(...sceneTargetsForProjects(root, [project]));
  }
  return targets;
}

export function resolveAllScenes(root: string): SceneTarget[] {
  const videos = [...loadVideoProjects(root, 'videos').keys()].map((name) => ({
    kind: 'videos' as const,
    name,
  }));
  return sceneTargetsForProjects(root, [{ kind: 'demos', name: 'demos' }, ...videos]);
}

export function resolveActiveDemoScenes(root: string): SceneTarget[] {
  return demoSceneTargets(root, undefined);
}
