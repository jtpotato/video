/** @layout Maps git changes or target names to scenes for change-scoped verification */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, relative, resolve } from 'node:path';

import { loadSceneRegistry } from '../packages/renderer/src/host/scenes.ts';
import { loadVideoProjects, type ProjectDir } from './run-videos.ts';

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

const IGNORED_PREFIXES = ['docs/', 'guides/', 'examples/', 'tests/', '.github/'];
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

function projectFromFile(file: string): ProjectTarget | undefined {
  const parts = file.split('/');
  if (parts.length < 3 || (parts[0] !== 'demos' && parts[0] !== 'videos')) {
    return undefined;
  }
  return { kind: parts[0], name: parts[1]! };
}

function projectExists(root: string, target: ProjectTarget): boolean {
  return existsSync(resolve(root, target.kind, target.name, 'package.json'));
}

function isIgnoredFile(file: string): boolean {
  return IGNORED_FILES.has(file) || IGNORED_PREFIXES.some((prefix) => file.startsWith(prefix));
}

export function readRepresentativeDemos(root: string): string[] {
  const path = resolve(root, 'demos.json');
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { representative?: unknown };
  if (
    !Array.isArray(parsed.representative) ||
    parsed.representative.length === 0 ||
    parsed.representative.some((name) => typeof name !== 'string' || name.length === 0)
  ) {
    throw new Error(`${path} must contain a non-empty "representative" array of demo names`);
  }
  return parsed.representative as string[];
}

function classifyFiles(
  root: string,
  files: readonly string[],
): { library: boolean; projects: ProjectTarget[] } {
  const projects = new Map<string, ProjectTarget>();
  let library = false;
  for (const file of files) {
    const target = projectFromFile(file);
    if (target && projectExists(root, target)) {
      projects.set(`${target.kind}/${target.name}`, target);
    } else if (!target && !isIgnoredFile(file)) {
      library = true;
    }
  }
  if (library) {
    for (const name of readRepresentativeDemos(root)) {
      projects.set(`demos/${name}`, { kind: 'demos', name });
    }
  }
  return { library, projects: [...projects.values()] };
}

export function sceneTargetsForProjects(
  root: string,
  projects: readonly ProjectTarget[],
): SceneTarget[] {
  const scenes: SceneTarget[] = [];
  for (const project of projects) {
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
  const demos = loadVideoProjects(root, 'demos');
  const videos = loadVideoProjects(root, 'videos');
  if (demos.has(name)) {
    return { kind: 'demos', name };
  }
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
  if (parts.length < 2 || (parts[0] !== 'demos' && parts[0] !== 'videos')) {
    throw new Error(`Scene entry "${name}" must live under demos/<name>/ or videos/<name>/`);
  }
  return {
    project: parts[1]!,
    kind: parts[0],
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
  const demos = [...loadVideoProjects(root, 'demos').keys()].map((name) => ({
    kind: 'demos' as const,
    name,
  }));
  const videos = [...loadVideoProjects(root, 'videos').keys()].map((name) => ({
    kind: 'videos' as const,
    name,
  }));
  return sceneTargetsForProjects(root, [...demos, ...videos]);
}

export function resolveActiveDemoScenes(root: string): SceneTarget[] {
  const parsed = JSON.parse(readFileSync(resolve(root, 'demos.json'), 'utf8')) as {
    active?: unknown;
  };
  const active = Array.isArray(parsed.active)
    ? parsed.active.filter((name): name is string => typeof name === 'string')
    : [];
  return sceneTargetsForProjects(
    root,
    active.map((name) => ({ kind: 'demos' as const, name })),
  );
}
