/** @layout Runs root video scripts against active projects or explicit targets */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  demos: { config: 'demos.json', noun: 'demo', title: 'Demo', packagePrefix: '@video/demo-' },
};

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
  const noun = config === 'demos.json' ? 'demo' : 'video';
  const loaded = readJson<{ active?: unknown }>(resolve(root, config));
  if (!Array.isArray(loaded.active) || loaded.active.some((name) => typeof name !== 'string')) {
    throw new Error(`${config} must contain an "active" array of ${noun} names`);
  }
  const active = [...new Set(loaded.active as string[])];
  for (const name of active) {
    if (!projects.has(name)) {
      const available = [...projects.keys()].join(', ');
      throw new Error(`Unknown active ${noun} "${name}" in ${config} (available: ${available})`);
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

export function planRuns(options: PlanOptions): PlannedRun[] {
  const { root, action, targets, all = false, extraArgs = [], dir = 'videos' } = options;
  const kind = KINDS[dir];
  const projects = loadVideoProjects(root, dir);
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

function spawnRun(run: PlannedRun, root: string, dir: ProjectDir): Bun.Subprocess {
  const cwd = resolve(root, dir, run.project);
  console.log(`▶ ${run.project}: ${run.script}`);
  return Bun.spawn(['bun', 'run', run.script, ...run.args], {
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
    '  target   <project> (default: active videos in videos.json)',
    '  --all    run every video project, active or not',
    '  --demos  target demos/* projects (demos.json) instead of videos',
    '  --list   print active video or demo projects',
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
    const projects = loadVideoProjects(ROOT, dir);
    const active = loadActiveVideos(ROOT, projects, kind.config);
    console.log(active.length > 0 ? active.join('\n') : '(none)');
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
  return runPlans(runs, ROOT, args.action, dir);
}

if (import.meta.main) {
  try {
    process.exit(await main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
