/** @layout Fast render smoke: sampled full-res frames through the browser host, no sweep/probe/QA */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { VideoSpec } from '../packages/renderer/src/core/video.ts';
import {
  type BrowserFrameHost,
  type FrameProbeResult,
  openBrowserFrames,
} from '../packages/renderer/src/host/browser-frames.ts';
import { SMOKE_CLI_USAGE } from '../packages/renderer/src/host/cli-flags.ts';
import { registerBundledFonts } from '../packages/renderer/src/host/fonts.ts';
import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';
import { importSceneEntry } from '../packages/renderer/src/host/scenes.ts';
import {
  resolveActiveDemoScenes,
  resolveAllScenes,
  resolveChangedScope,
  resolveExplicitScenes,
  type SceneTarget,
} from './verify-scope.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

interface SmokeArgs {
  targets: string[];
  changed: boolean;
  base?: string;
  all: boolean;
  demos: boolean;
  samples: number;
  audit: boolean;
  list: boolean;
  projects: boolean;
  help: boolean;
}

interface SmokeOptions {
  samples: number;
}

interface SceneResult {
  target: SceneTarget;
  ok: boolean;
  frames: number;
  ms: number;
  errors: string[];
}

type BooleanKey = 'all' | 'demos' | 'audit' | 'list' | 'projects' | 'help';

const BOOLEAN_FLAGS: Record<string, BooleanKey> = {
  '--all': 'all',
  '--demos': 'demos',
  '--audit': 'audit',
  '--list': 'list',
  '--projects': 'projects',
  '--help': 'help',
  '-h': 'help',
};

type ValueHandler = (args: SmokeArgs, value: string) => void;

const VALUE_FLAGS: Record<string, ValueHandler> = {
  '--base': (args, value) => {
    args.base = value;
  },
  '--samples': (args, value) => {
    args.samples = sampleCount(value);
  },
};

function sampleCount(raw: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`--samples expects a positive integer, got "${raw}"`);
  }
  return value;
}

function parseChanged(args: SmokeArgs, argv: string[], index: number): number {
  args.changed = true;
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('-')) {
    return index;
  }
  args.base = next;
  return index + 1;
}

function parseValue(args: SmokeArgs, argv: string[], index: number, handler: ValueHandler): number {
  const value = argv[index + 1];
  if (value === undefined) {
    throw new Error(`Missing value for ${argv[index]!}`);
  }
  handler(args, value);
  return index + 1;
}

function parseToken(args: SmokeArgs, argv: string[], index: number): number {
  const token = argv[index]!;
  if (token === '--') {
    return index;
  }
  const booleanKey = BOOLEAN_FLAGS[token];
  if (booleanKey) {
    args[booleanKey] = true;
    return index;
  }
  if (token === '--changed') {
    return parseChanged(args, argv, index);
  }
  if (token.startsWith('--changed=')) {
    args.changed = true;
    args.base = token.slice('--changed='.length);
    return index;
  }
  const handler = VALUE_FLAGS[token];
  if (handler) {
    return parseValue(args, argv, index, handler);
  }
  if (token.startsWith('-')) {
    throw new Error(`Unknown flag: ${token}\n${SMOKE_CLI_USAGE}`);
  }
  args.targets.push(token);
  return index;
}

function validateSmokeArgs(args: SmokeArgs): void {
  if (args.changed && args.all) {
    throw new Error('Use --changed or --all, not both');
  }
  if (args.changed && args.targets.length > 0) {
    throw new Error('--changed resolves targets from git; pass a base ref or drop targets');
  }
  if (args.all && args.targets.length > 0) {
    throw new Error('--all cannot be combined with explicit targets');
  }
}

function parseSmokeArgs(argv: string[]): SmokeArgs {
  const args: SmokeArgs = {
    targets: [],
    changed: false,
    all: false,
    demos: false,
    samples: 5,
    audit: false,
    list: false,
    projects: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    i = parseToken(args, argv, i);
  }
  validateSmokeArgs(args);
  return args;
}

function resolveTargets(root: string, args: SmokeArgs): SceneTarget[] {
  if (args.changed) {
    return resolveChangedScope(root, args.base).scenes;
  }
  if (args.all) {
    return resolveAllScenes(root);
  }
  if (args.targets.length > 0) {
    return resolveExplicitScenes(root, args.targets, { demosOnly: args.demos });
  }
  if (args.demos) {
    return resolveActiveDemoScenes(root);
  }
  return resolveChangedScope(root, args.base).scenes;
}

function printList(scenes: readonly SceneTarget[], projectsOnly: boolean): void {
  if (projectsOnly) {
    const names = [...new Set(scenes.map((scene) => scene.project))];
    console.log(names.join('\n'));
    return;
  }
  for (const scene of scenes) {
    console.log(`${scene.kind}/${scene.project}/${scene.scene}  ${scene.entry}`);
  }
}

function smokeTimes(video: VideoSpec, samples: number): number[] {
  const last = Math.max(0, video.duration - 1 / video.fps);
  const count = Math.max(1, samples);
  const raw = Array.from({ length: count }, (_, index) =>
    count === 1 ? 0 : (last * index) / (count - 1),
  );
  return [...new Set(raw.map((time) => Math.round(time * 1000) / 1000))].sort((a, b) => a - b);
}

function isUniform(data: Uint8Array): boolean {
  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) {
      const value = data[i + channel]!;
      if (value < min) {
        min = value;
      }
      if (value > max) {
        max = value;
      }
    }
    if (max - min > 2) {
      return false;
    }
  }
  return true;
}

function validFrameSize(result: FrameProbeResult): boolean {
  return (
    Number.isFinite(result.width) &&
    Number.isFinite(result.height) &&
    result.width > 0 &&
    result.height > 0
  );
}

function probeErrors(result: FrameProbeResult, time: number): string[] {
  if (!validFrameSize(result)) {
    return [`invalid frame size ${result.width}x${result.height} at t=${time.toFixed(2)}s`];
  }
  const expected = result.width * result.height * 4;
  if (result.pixels.length !== expected) {
    return [
      `frame at t=${time.toFixed(2)}s returned ${result.pixels.length} bytes, expected ${expected}`,
    ];
  }
  return isUniform(result.pixels) ? [`blank frame at t=${time.toFixed(2)}s`] : [];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function probeScene(
  host: BrowserFrameHost,
  times: readonly number[],
): Promise<{ frames: number; errors: string[] }> {
  const errors: string[] = [];
  let frames = 0;
  for (const time of times) {
    try {
      const result = await host.probe({
        time,
        instrument: false,
        runtime: false,
        determinism: false,
      });
      frames++;
      const issues = probeErrors(result, time);
      if (issues.length > 0) {
        errors.push(...issues);
        break;
      }
    } catch (error) {
      errors.push(`render error at t=${time.toFixed(2)}s: ${errorMessage(error)}`);
      break;
    }
  }
  return { frames, errors };
}

async function probeTarget(
  target: SceneTarget,
  options: SmokeOptions,
): Promise<{ frames: number; errors: string[] }> {
  const video = await importSceneEntry(target.entry, { context: target.entry });
  const times = smokeTimes(video, options.samples);
  const host = await openBrowserFrames(target.entry, target.projectDir);
  try {
    return await probeScene(host, times);
  } finally {
    await host.close();
  }
}

async function smokeScene(target: SceneTarget, options: SmokeOptions): Promise<SceneResult> {
  const started = performance.now();
  const probed = await probeTarget(target, options).catch((error: unknown) => ({
    frames: 0,
    errors: [errorMessage(error)],
  }));
  return {
    target,
    ok: probed.errors.length === 0,
    frames: probed.frames,
    ms: performance.now() - started,
    errors: probed.errors,
  };
}

function printResult(result: SceneResult): void {
  const status = result.ok ? 'ok  ' : 'FAIL';
  const name = `${result.target.project}/${result.target.scene}`;
  console.log(`${status} ${name}  ${result.frames} frames  ${(result.ms / 1000).toFixed(2)}s`);
  for (const error of result.errors) {
    console.log(`     ${error}`);
  }
}

function summarize(results: readonly SceneResult[]): number {
  const failed = results.filter((result) => !result.ok);
  const totalMs = results.reduce((sum, result) => sum + result.ms, 0);
  const passed = results.length - failed.length;
  console.log(
    `Smoke: ${passed} passed, ${failed.length} failed in ${(totalMs / 1000).toFixed(2)}s`,
  );
  return failed.length === 0 ? 0 : 1;
}

async function runAudit(root: string, scenes: readonly SceneTarget[]): Promise<number> {
  console.log(`Audit: legacy verify rules on ${scenes.length} scene(s)`);
  const cli = resolve(root, 'packages/renderer/src/host/cli.ts');
  const child = Bun.spawn(
    ['bun', cli, '--check', '--sheet', ...scenes.map((scene) => scene.entry)],
    {
      cwd: root,
      stdio: ['inherit', 'inherit', 'inherit'],
    },
  );
  return child.exited;
}

async function runSmoke(scenes: readonly SceneTarget[], options: SmokeOptions): Promise<number> {
  console.log(`Smoke: ${scenes.length} scene(s), ${options.samples} frame(s) each`);
  const results: SceneResult[] = [];
  for (const scene of scenes) {
    const result = await smokeScene(scene, options);
    results.push(result);
    printResult(result);
  }
  return summarize(results);
}

async function main(argv: string[]): Promise<number> {
  const args = parseSmokeArgs(argv);
  if (args.help) {
    console.log(SMOKE_CLI_USAGE);
    return 0;
  }
  const scenes = resolveTargets(ROOT, args);
  if (args.list || args.projects) {
    printList(scenes, args.projects);
    return 0;
  }
  if (scenes.length === 0) {
    console.log('Smoke: no scene changes; run the cheap gates only');
    return 0;
  }
  registerBundledFonts();
  registerHostPlatform();
  if (args.audit) {
    return runAudit(ROOT, scenes);
  }
  return runSmoke(scenes, { samples: args.samples });
}

if (import.meta.main) {
  try {
    process.exit(await main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
