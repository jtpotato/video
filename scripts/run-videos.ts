/** @layout Runs root video scripts against active projects or explicit targets */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadSceneRegistry } from '../packages/renderer/src/host/scenes.ts';

export interface VideoProject {
  name: string;
  packageName: string;
  dir: string;
  scripts: Record<string, string>;
}

export interface RunTarget {
  project: string;
}

export interface PlannedRun extends RunTarget {
  script: string;
  args: string[];
}

export type ProjectDir = 'videos' | 'demos';

export interface PlanOptions {
  root: string;
  action: string;
  targets: string[];
  all?: boolean;
  extraArgs?: string[];
  dir?: ProjectDir;
}

interface CliArgs {
  action?: string;
  targets: string[];
  all: boolean;
  extraArgs: string[];
  list: boolean;
  help: boolean;
  demos: boolean;
}

interface KindInfo {
  config: string;
  noun: string;
  title: string;
  packagePrefix: string;
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const KINDS: Record<ProjectDir, KindInfo> = {
  videos: { config: 'videos.json', noun: 'video', title: 'Video', packagePrefix: '@video/' },
  demos: {
    config: 'demos/scenes.json',
    noun: 'demo',
    title: 'Demo',
    packagePrefix: '@video/demos',
  },
};

export interface DemoScene {
  name: string;
  entry: string;
  path: string;
}

export function demosDir(root: string): string {
  return resolve(root, 'demos');
}

export function loadDemoProject(root: string): VideoProject {
  const dir = demosDir(root);
  const pkg = readJson<{ name?: string; scripts?: Record<string, string> }>(
    resolve(dir, 'package.json'),
  );
  return {
    name: 'demos',
    packageName: pkg.name ?? '@video/demos',
    dir,
    scripts: pkg.scripts ?? {},
  };
}

export function loadDemoScenes(root: string): Map<string, DemoScene> {
  const dir = demosDir(root);
  const registry = loadSceneRegistry(dir);
  return new Map(
    registry.scenes.map((scene) => [scene.name, { ...scene, path: resolve(dir, scene.entry) }]),
  );
}

function parseDemoScene(raw: string, scenes: Map<string, DemoScene>): string {
  if (!scenes.has(raw)) {
    const available = [...scenes.keys()].join(', ');
    throw new Error(`Unknown demo scene "${raw}" (available: ${available})`);
  }
  return raw;
}

function demoDevArgs(root: string, targets: string[], extraArgs: string[]): string[] {
  if (targets.length > 1) {
    throw new Error('dev accepts at most one demo scene');
  }
  if (targets.length === 0) {
    return [...extraArgs];
  }
  return ['--scene', parseDemoScene(targets[0]!, loadDemoScenes(root)), ...extraArgs];
}

function demoTargetArgs(root: string, targets: string[], extraArgs: string[]): string[] {
  if (targets.length === 0) {
    return [...extraArgs];
  }
  const scenes = loadDemoScenes(root);
  return [...targets.map((target) => parseDemoScene(target, scenes)), ...extraArgs];
}

function demoActionArgs(options: PlanOptions): string[] {
  const { root, action, targets, all = false, extraArgs = [] } = options;
  if (all && targets.length > 0) {
    throw new Error('Cannot combine --all with explicit demo scene targets');
  }
  if (action === 'dev') {
    return demoDevArgs(root, targets, extraArgs);
  }
  return demoTargetArgs(root, targets, extraArgs);
}

export function planDemoRun(options: PlanOptions): PlannedRun {
  const project = loadDemoProject(options.root);
  const script = scriptFor(project, options.action);
  if (!script) {
    const available = Object.keys(project.scripts).join(', ');
    throw new Error(
      `Demo project "${project.name}" has no "${options.action}" script (available: ${available})`,
    );
  }
  return { project: project.name, script, args: demoActionArgs(options) };
}

function readJson<T>(path: string): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to read ${path}: ${message}`, { cause: error });
  }
}

function workspacePatterns(
  root: string,
  dir: ProjectDir,
): { includes: string[]; excluded: Set<string> } {
  const pkg = readJson<{ workspaces?: string[] }>(resolve(root, 'package.json'));
  const patterns = pkg.workspaces ?? [];
  const prefix = `${dir}/`;
  return {
    includes: patterns.filter((p) => p.startsWith(prefix) && p.endsWith('/*')),
    excluded: new Set(
      patterns.filter((p) => p.startsWith(`!${prefix}`)).map((p) => p.slice(prefix.length + 1)),
    ),
  };
}

function projectDirs(root: string, dir: ProjectDir): string[] {
  const { includes, excluded } = workspacePatterns(root, dir);
  const names = new Set<string>();
  for (const pattern of includes) {
    const base = resolve(root, pattern.slice(0, -2));
    if (!existsSync(base)) {
      continue;
    }
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (entry.isDirectory() && hasPackage(base, entry.name, excluded)) {
        names.add(entry.name);
      }
    }
  }
  return [...names].sort();
}

function hasPackage(base: string, name: string, excluded: Set<string>): boolean {
  return !excluded.has(name) && existsSync(resolve(base, name, 'package.json'));
}

export function loadVideoProjects(
  root: string,
  dir: ProjectDir = 'videos',
): Map<string, VideoProject> {
  const projects = new Map<string, VideoProject>();
  for (const name of projectDirs(root, dir)) {
    const projectDir = resolve(root, dir, name);
    const pkg = readJson<{ name?: string; scripts?: Record<string, string> }>(
      resolve(projectDir, 'package.json'),
    );
    projects.set(name, {
      name,
      packageName: pkg.name ?? `${KINDS[dir].packagePrefix}${name}`,
      dir: projectDir,
      scripts: pkg.scripts ?? {},
    });
  }
  return projects;
}

export function loadActiveVideos(
  root: string,
  projects: Map<string, VideoProject>,
  config = 'videos.json',
): string[] {
  const loaded = readJson<{ active?: unknown }>(resolve(root, config));
  if (!Array.isArray(loaded.active) || loaded.active.some((name) => typeof name !== 'string')) {
    throw new Error(`${config} must contain an "active" array of video names`);
  }
  const active = [...new Set(loaded.active as string[])];
  for (const name of active) {
    if (!projects.has(name)) {
      const available = [...projects.keys()].join(', ');
      throw new Error(`Unknown active video "${name}" in ${config} (available: ${available})`);
    }
  }
  return active;
}

export function parseTarget(
  raw: string,
  projects: Map<string, VideoProject>,
  kind = 'video',
): RunTarget {
  const normalized = raw.startsWith('@video/') ? raw.slice('@video/'.length) : raw;
  if (!normalized || normalized.includes('/') || normalized.includes(':')) {
    throw new Error(
      `Invalid ${kind} target "${raw}" (targets are project-level; switch scenes in the preview UI)`,
    );
  }
  if (!projects.has(normalized)) {
    const available = [...projects.keys()].join(', ');
    throw new Error(`Unknown ${kind} "${normalized}" (available: ${available})`);
  }
  return { project: normalized };
}

function scriptFor(project: VideoProject, action: string): string | undefined {
  return action in project.scripts ? action : undefined;
}

interface TargetSelection {
  projects: Map<string, VideoProject>;
  active: string[];
  targets: string[];
  all: boolean;
  kind: KindInfo;
}

function selectTargets(options: TargetSelection): { selected: RunTarget[]; explicit: boolean } {
  const { projects, active, targets, all, kind } = options;
  if (all && targets.length > 0) {
    throw new Error(`Cannot combine --all with explicit ${kind.noun} targets`);
  }
  if (all) {
    return { selected: [...projects.keys()].map((project) => ({ project })), explicit: false };
  }
  if (targets.length > 0) {
    return {
      selected: targets.map((target) => parseTarget(target, projects, kind.noun)),
      explicit: true,
    };
  }
  return { selected: active.map((project) => ({ project })), explicit: false };
}

export function demoTargets(
  root: string,
  targets: readonly string[],
  projects: Map<string, VideoProject>,
): boolean {
  if (targets.length === 0 || !existsSync(resolve(demosDir(root), 'scenes.json'))) {
    return false;
  }
  const demos = loadDemoScenes(root);
  const kinds = targets.map((raw) => {
    const normalized = raw.startsWith('@video/') ? raw.slice('@video/'.length) : raw;
    if (projects.has(normalized)) {
      return 'video';
    }
    return demos.has(raw) ? 'demo' : 'video';
  });
  if (kinds.includes('video') && kinds.includes('demo')) {
    throw new Error('Cannot combine video project and demo scene targets');
  }
  return kinds.every((kind) => kind === 'demo');
}

export function planRuns(options: PlanOptions): PlannedRun[] {
  const { root, targets, dir = 'videos' } = options;
  if (dir === 'demos') {
    return [planDemoRun(options)];
  }
  const projects = loadVideoProjects(root, dir);
  if (demoTargets(root, targets, projects)) {
    return [planDemoRun({ ...options, dir: 'demos' })];
  }
  return planVideoRuns(options, dir, projects);
}

function planVideoRuns(
  options: PlanOptions,
  dir: ProjectDir,
  projects: Map<string, VideoProject>,
): PlannedRun[] {
  const { root, action, targets, all = false, extraArgs = [] } = options;
  const kind = KINDS[dir];
  const active = loadActiveVideos(root, projects, kind.config);
  const { selected, explicit } = selectTargets({ projects, active, targets, all, kind });
  const runs: PlannedRun[] = [];
  for (const target of selected) {
    const project = projects.get(target.project)!;
    const script = scriptFor(project, action);
    if (!script) {
      if (explicit) {
        const available = Object.keys(project.scripts).join(', ');
        throw new Error(
          `${kind.title} "${target.project}" has no "${action}" script (available: ${available})`,
        );
      }
      continue;
    }
    runs.push({ ...target, script, args: extraArgs });
  }
  return runs;
}

function applyFlag(result: CliArgs, flag: string): boolean {
  if (flag === '--all') {
    result.all = true;
    return true;
  }
  if (flag === '--list') {
    result.list = true;
    return true;
  }
  if (flag === '--demos') {
    result.demos = true;
    return true;
  }
  if (flag === '--help' || flag === '-h') {
    result.help = true;
    return true;
  }
  return false;
}

export function parseCliArgs(argv: string[]): CliArgs {
  const result: CliArgs = {
    targets: [],
    all: false,
    extraArgs: [],
    list: false,
    help: false,
    demos: false,
  };
  const split = argv.indexOf('--');
  const head = split === -1 ? argv : argv.slice(0, split);
  const tail = split === -1 ? [] : argv.slice(split + 1);
  let passthrough = false;
  for (const arg of head) {
    if (passthrough) {
      result.extraArgs.push(arg);
      continue;
    }
    if (arg.startsWith('-')) {
      passthrough = !applyFlag(result, arg);
      if (passthrough) {
        result.extraArgs.push(arg);
      }
      continue;
    }
    if (!result.action) {
      result.action = arg;
    } else {
      result.targets.push(arg);
    }
  }
  result.extraArgs.push(...tail);
  return result;
}

function scriptTokens(command: string): string[] {
  return command
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function flagName(token: string): string | undefined {
  if (!token.startsWith('-')) {
    return undefined;
  }
  const equals = token.indexOf('=');
  return equals === -1 ? token : token.slice(0, equals);
}

function dropOverriddenFlags(tokens: readonly string[], passthrough: readonly string[]): string[] {
  const overridden = new Set(
    passthrough.map(flagName).filter((name): name is string => name !== undefined),
  );
  if (overridden.size === 0) {
    return [...tokens];
  }
  const kept: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const flag = flagName(tokens[i]!);
    if (!flag || !overridden.has(flag)) {
      kept.push(tokens[i]!);
      continue;
    }
    const next = tokens[i + 1];
    if (next !== undefined && !next.startsWith('-')) {
      i++;
    }
  }
  return kept;
}

function projectScript(run: PlannedRun, root: string, dir: ProjectDir): string {
  const project =
    dir === 'demos' ? loadDemoProject(root) : loadVideoProjects(root, dir).get(run.project);
  const command = project?.scripts[run.script];
  if (!command) {
    throw new Error(`Missing "${run.script}" script for ${run.project}`);
  }
  return command;
}

function spawnRun(run: PlannedRun, root: string, dir: ProjectDir): Bun.Subprocess {
  const cwd = dir === 'demos' ? demosDir(root) : resolve(root, dir, run.project);
  console.log(`▶ ${run.project}: ${run.script}`);
  const base = dropOverriddenFlags(scriptTokens(projectScript(run, root, dir)), run.args);
  return Bun.spawn([...base, ...run.args], {
    cwd,
    stdio: ['inherit', 'inherit', 'inherit'],
  });
}

async function raceDev(children: Bun.Subprocess[]): Promise<number[]> {
  if (children.length === 0) {
    return [0];
  }
  const first = await Promise.race(children.map((child) => child.exited));
  for (const child of children) {
    if (child.exitCode === null) {
      child.kill();
    }
  }
  return [first];
}

async function runPlans(
  runs: PlannedRun[],
  root: string,
  action: string,
  dir: ProjectDir = 'videos',
): Promise<number> {
  const children = runs.map((run) => spawnRun(run, root, dir));
  const onSignal = (signal: NodeJS.Signals): void => {
    for (const child of children) {
      if (child.exitCode === null) {
        child.kill();
      }
    }
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  const codes =
    action === 'dev'
      ? await raceDev(children)
      : await Promise.all(children.map((child) => child.exited));
  process.off('SIGINT', onSignal);
  process.off('SIGTERM', onSignal);
  return codes.find((code) => code !== 0) ?? 0;
}

function usage(): string {
  return [
    'Usage: bun scripts/run-videos.ts <action> [target...] [--all] [--demos] [-- <args>]',
    '       bun scripts/run-videos.ts --list [--demos]',
    '',
    '  action   project script to run (dev, still, render, verify, build)',
    '  target   <project> from videos.json or <scene> from demos/scenes.json',
    '           (default: active videos in videos.json; videos win name clashes)',
    '  --all    run every video project, or every demo scene with --demos',
    '  --demos  force the demos project scenes (demos/scenes.json)',
    '  --list   print video projects and demo scenes (with --demos, demo scenes only)',
  ].join('\n');
}

function dirFor(args: CliArgs): ProjectDir {
  return args.demos ? 'demos' : 'videos';
}

async function main(argv: string[]): Promise<number> {
  const args = parseCliArgs(argv);
  if (args.help) {
    console.log(usage());
    return 0;
  }
  const dir = dirFor(args);
  const kind = KINDS[dir];
  if (args.list) {
    printList(args.demos);
    return 0;
  }
  if (!args.action) {
    console.error(usage());
    return 1;
  }
  const runs = planRuns({
    root: ROOT,
    action: args.action,
    targets: args.targets,
    all: args.all,
    extraArgs: args.extraArgs,
    dir,
  });
  if (runs.length === 0) {
    console.log(`No active ${kind.noun}s define "${args.action}" (see ${kind.config})`);
    return 0;
  }
  const runDir: ProjectDir =
    dir === 'demos' || demoTargets(ROOT, args.targets, loadVideoProjects(ROOT, 'videos'))
      ? 'demos'
      : 'videos';
  return runPlans(runs, ROOT, args.action, runDir);
}

function printList(demosOnly: boolean): void {
  if (!demosOnly) {
    const projects = loadVideoProjects(ROOT, 'videos');
    const active = new Set(loadActiveVideos(ROOT, projects));
    console.log('Video projects:');
    for (const name of projects.keys()) {
      console.log(`  ${name}${active.has(name) ? '  (active)' : ''}`);
    }
  }
  const scenes = loadDemoScenes(ROOT);
  console.log('Demo scenes:');
  for (const name of scenes.keys()) {
    console.log(`  ${name}`);
  }
}

if (import.meta.main) {
  try {
    process.exit(await main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
