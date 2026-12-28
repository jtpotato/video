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
  scene?: string;
}

export interface PlannedRun extends RunTarget {
  script: string;
  args: string[];
}

export interface PlanOptions {
  root: string;
  action: string;
  targets: string[];
  all?: boolean;
  extraArgs?: string[];
}

interface CliArgs {
  action?: string;
  targets: string[];
  all: boolean;
  extraArgs: string[];
  list: boolean;
  help: boolean;
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function readJson<T>(path: string): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to read ${path}: ${message}`, { cause: error });
  }
}

function workspacePatterns(root: string): { includes: string[]; excluded: Set<string> } {
  const pkg = readJson<{ workspaces?: string[] }>(resolve(root, 'package.json'));
  const patterns = pkg.workspaces ?? [];
  return {
    includes: patterns.filter((p) => p.startsWith('videos/') && p.endsWith('/*')),
    excluded: new Set(
      patterns.filter((p) => p.startsWith('!videos/')).map((p) => p.slice('!videos/'.length)),
    ),
  };
}

function videoDirs(root: string): string[] {
  const { includes, excluded } = workspacePatterns(root);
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

export function loadVideoProjects(root: string): Map<string, VideoProject> {
  const projects = new Map<string, VideoProject>();
  for (const name of videoDirs(root)) {
    const dir = resolve(root, 'videos', name);
    const pkg = readJson<{ name?: string; scripts?: Record<string, string> }>(
      resolve(dir, 'package.json'),
    );
    projects.set(name, {
      name,
      packageName: pkg.name ?? `@video/${name}`,
      dir,
      scripts: pkg.scripts ?? {},
    });
  }
  return projects;
}

export function loadActiveVideos(root: string, projects: Map<string, VideoProject>): string[] {
  const config = readJson<{ active?: unknown }>(resolve(root, 'videos.json'));
  if (!Array.isArray(config.active) || config.active.some((name) => typeof name !== 'string')) {
    throw new Error('videos.json must contain an "active" array of video names');
  }
  const active = [...new Set(config.active as string[])];
  for (const name of active) {
    if (!projects.has(name)) {
      const available = [...projects.keys()].join(', ');
      throw new Error(`Unknown active video "${name}" in videos.json (available: ${available})`);
    }
  }
  return active;
}

export function parseTarget(raw: string, projects: Map<string, VideoProject>): RunTarget {
  const normalized = raw.startsWith('@video/') ? raw.slice('@video/'.length) : raw;
  const separator = normalized.search(/[/:]/);
  const project = separator === -1 ? normalized : normalized.slice(0, separator);
  const scene = separator === -1 ? undefined : normalized.slice(separator + 1);
  if (!project || scene === '') {
    throw new Error(`Invalid video target "${raw}" (use <project> or <project>/<scene>)`);
  }
  if (!projects.has(project)) {
    const available = [...projects.keys()].join(', ');
    throw new Error(`Unknown video "${project}" (available: ${available})`);
  }
  return { project, scene };
}

function scriptFor(project: VideoProject, action: string, scene?: string): string | undefined {
  const script = scene ? `${action}:${scene}` : action;
  return script in project.scripts ? script : undefined;
}

function selectTargets(
  projects: Map<string, VideoProject>,
  active: string[],
  targets: string[],
  all: boolean,
): { selected: RunTarget[]; explicit: boolean } {
  if (all && targets.length > 0) {
    throw new Error('Cannot combine --all with explicit video targets');
  }
  if (all) {
    return { selected: [...projects.keys()].map((project) => ({ project })), explicit: false };
  }
  if (targets.length > 0) {
    return { selected: targets.map((target) => parseTarget(target, projects)), explicit: true };
  }
  return { selected: active.map((project) => ({ project })), explicit: false };
}

export function planRuns(options: PlanOptions): PlannedRun[] {
  const { root, action, targets, all = false, extraArgs = [] } = options;
  const projects = loadVideoProjects(root);
  const active = loadActiveVideos(root, projects);
  const { selected, explicit } = selectTargets(projects, active, targets, all);
  const runs: PlannedRun[] = [];
  for (const target of selected) {
    const project = projects.get(target.project)!;
    const script = scriptFor(project, action, target.scene);
    if (!script) {
      if (explicit) {
        const wanted = target.scene ? `${action}:${target.scene}` : action;
        const available = Object.keys(project.scripts).join(', ');
        throw new Error(
          `Video "${target.project}" has no "${wanted}" script (available: ${available})`,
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
  if (flag === '--help' || flag === '-h') {
    result.help = true;
    return true;
  }
  return false;
}

export function parseCliArgs(argv: string[]): CliArgs {
  const result: CliArgs = { targets: [], all: false, extraArgs: [], list: false, help: false };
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

function spawnRun(run: PlannedRun, root: string): Bun.Subprocess {
  const cwd = resolve(root, 'videos', run.project);
  const label = run.scene ? `${run.project}/${run.scene}` : run.project;
  console.log(`▶ ${label}: ${run.script}`);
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

async function runPlans(runs: PlannedRun[], root: string, action: string): Promise<number> {
  const children = runs.map((run) => spawnRun(run, root));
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
    'Usage: bun scripts/run-videos.ts <action> [target...] [--all] [-- <args>]',
    '       bun scripts/run-videos.ts --list',
    '',
    '  action   project script to run (dev, still, render, verify, build)',
    '  target   <project> or <project>/<scene> (default: active videos in videos.json)',
    '  --all    run every video project, active or not',
    '  --list   print active video projects',
  ].join('\n');
}

async function main(argv: string[]): Promise<number> {
  const args = parseCliArgs(argv);
  if (args.help) {
    console.log(usage());
    return 0;
  }
  if (args.list) {
    const projects = loadVideoProjects(ROOT);
    const active = loadActiveVideos(ROOT, projects);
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
  });
  if (runs.length === 0) {
    console.log(`No active videos define "${args.action}" (see videos.json)`);
    return 0;
  }
  return runPlans(runs, ROOT, args.action);
}

if (import.meta.main) {
  try {
    process.exit(await main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
