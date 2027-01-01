/** @layout Fast render smoke: sampled full-res frames through the browser host, no sweep/probe */

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { VideoSpec } from '../packages/renderer/src/core/video.ts';
import {
  type BrowserFrameHost,
  type FrameProbeResult,
  openBrowserFrames,
} from '../packages/renderer/src/host/browser-frames.ts';
import { SMOKE_CLI_USAGE } from '../packages/renderer/src/host/cli-flags.ts';
import { importSceneEntry } from '../packages/renderer/src/host/scenes.ts';
import { layoutIssues } from '../packages/renderer/src/scene/ledger.ts';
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

export function layoutErrors(result: FrameProbeResult, time: number, video: VideoSpec): string[] {
  const margin = video.design?.space.margin ?? 40;
  return layoutIssues(
    result.layout ?? [],
    { width: video.width, height: video.height },
    margin,
  ).map((issue) => `layout at t=${time.toFixed(2)}s: ${issue}`);
}

async function probeScene(
  host: BrowserFrameHost,
  times: readonly number[],
  video: VideoSpec,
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
      const issues = [...probeErrors(result, time), ...layoutErrors(result, time, video)];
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
    return await probeScene(host, times, video);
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

const COMPONENT_FIT_ENTRY = [
  'import { componentsFor, printDesign, video } from "__RENDERER__";',
  'const ui = componentsFor(printDesign);',
  'export default video({',
  '  name: "component-fit",',
  '  width: 1920,',
  '  height: 1080,',
  '  fps: 1,',
  '  duration: 1,',
  '  design: printDesign,',
  '  render: (frame) => {',
  '    ui.pillStrip({',
  '      lines: [',
  '        { label: "NSL", colour: printDesign.colour.role.line.accent ?? printDesign.colour.role.accent },',
  '        { label: "TEL", colour: printDesign.colour.role.line.route ?? printDesign.colour.role.route },',
  '      ],',
  '      at: "top-left",',
  '    })(frame);',
  '    ui.placeLabel({',
  '      at: [frame.width / 2, frame.height / 2],',
  '      label: { primary: "City Hall", secondary: "City Hall MRT · NS25" },',
  '      options: { scale: 1, recordLabel: false },',
  '    })(frame);',
  '  },',
  '});',
  '',
].join('\n');

const MAX_INK_GAP_DRIFT = 2;

interface PillSpan {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

interface FitRegion {
  w: number;
  h: number;
}

function isPillPixel(r: number, g: number, b: number): boolean {
  return Math.max(r, g, b) - Math.min(r, g, b) > 60;
}

function isInkPixel(r: number, g: number, b: number): boolean {
  return r > 240 && g > 240 && b > 240 && Math.max(r, g, b) - Math.min(r, g, b) < 20;
}

function pillMaskColumns(pixels: Uint8Array, width: number, region: FitRegion): number[] {
  const counts = new Array<number>(region.w).fill(0);
  for (let y = 0; y < region.h; y++) {
    for (let x = 0; x < region.w; x++) {
      const i = (y * width + x) * 4;
      if (isPillPixel(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!)) {
        counts[x]!++;
      }
    }
  }
  return counts;
}

function pillSpan(
  pixels: Uint8Array,
  width: number,
  region: FitRegion,
  columns: readonly [number, number],
): PillSpan {
  let y0 = region.h;
  let y1 = -1;
  for (let y = 0; y < region.h; y++) {
    for (let x = columns[0]; x <= columns[1]; x++) {
      const i = (y * width + x) * 4;
      if (isPillPixel(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!)) {
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
  }
  return { x0: columns[0], x1: columns[1], y0, y1 };
}

function pillSpans(
  pixels: Uint8Array,
  width: number,
  region: FitRegion,
  counts: readonly number[],
): PillSpan[] {
  const spans: PillSpan[] = [];
  let start = -1;
  for (let x = 0; x <= region.w; x++) {
    const active = x < region.w && counts[x]! > 4;
    if (active && start === -1) {
      start = x;
    }
    if (!active && start !== -1) {
      spans.push(pillSpan(pixels, width, region, [start, x - 1]));
      start = -1;
    }
  }
  return spans;
}

function pillInkBox(
  pixels: Uint8Array,
  width: number,
  span: PillSpan,
): { x0: number; y0: number; x1: number; y1: number } | undefined {
  let x0 = span.x1;
  let y0 = span.y1;
  let x1 = -1;
  let y1 = -1;
  for (let y = span.y0 + 10; y <= span.y1 - 10; y++) {
    for (let x = span.x0 + 10; x <= span.x1 - 10; x++) {
      const i = (y * width + x) * 4;
      if (isInkPixel(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!)) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  }
  return x1 < 0 ? undefined : { x0, y0, x1, y1 };
}

function pillFitErrors(pixels: Uint8Array, width: number, height: number): string[] {
  const region: FitRegion = { w: Math.min(width, 900), h: Math.min(height, 260) };
  const counts = pillMaskColumns(pixels, width, region);
  const spans = pillSpans(pixels, width, region, counts);
  if (spans.length < 2) {
    return [`component-fit: expected at least 2 pills, found ${spans.length}`];
  }
  const errors: string[] = [];
  for (const span of spans) {
    const ink = pillInkBox(pixels, width, span);
    if (!ink) {
      errors.push(`component-fit: pill at x=${span.x0} has no visible ink`);
      continue;
    }
    const l = ink.x0 - span.x0;
    const r = span.x1 - ink.x1;
    const t = ink.y0 - span.y0;
    const b = span.y1 - ink.y1;
    if (Math.abs(l - r) > MAX_INK_GAP_DRIFT || Math.abs(t - b) > MAX_INK_GAP_DRIFT) {
      errors.push(
        `component-fit: pill x=${span.x0} ink gaps L${l} R${r} T${t} B${b} differ by more than ${MAX_INK_GAP_DRIFT}px`,
      );
    }
  }
  return errors;
}

function placeLabelVisible(pixels: Uint8Array, width: number, height: number): boolean {
  const x0 = Math.max(0, Math.round(width / 2 - 320));
  const x1 = Math.min(width - 1, Math.round(width / 2 + 320));
  const y0 = Math.max(0, Math.round(height / 2 - 160));
  const y1 = Math.min(height - 1, Math.round(height / 2 + 160));
  let dark = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * width + x) * 4;
      if (pixels[i]! < 120 && pixels[i + 1]! < 120 && pixels[i + 2]! < 120) {
        dark++;
      }
    }
  }
  return dark > 50;
}

async function componentFitErrors(): Promise<string[]> {
  const dir = resolve(ROOT, 'node_modules/.cache/@video/renderer/component-fit');
  mkdirSync(dir, { recursive: true });
  const entryPath = resolve(dir, 'entry.ts');
  const renderer = resolve(ROOT, 'packages/renderer/src/index.ts');
  writeFileSync(entryPath, COMPONENT_FIT_ENTRY.replace('__RENDERER__', renderer));
  const host = await openBrowserFrames(entryPath, ROOT);
  try {
    const result = await host.probe({
      time: 0,
      instrument: false,
      runtime: false,
      determinism: false,
    });
    const errors = pillFitErrors(result.pixels, result.width, result.height);
    if (!placeLabelVisible(result.pixels, result.width, result.height)) {
      errors.push('component-fit: place label rendered no visible ink');
    }
    return errors;
  } finally {
    await host.close();
  }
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
  if (args.audit) {
    return runAudit(ROOT, scenes);
  }
  const fitErrors = await componentFitErrors().catch((error: unknown) => [errorMessage(error)]);
  if (fitErrors.length > 0) {
    console.log('FAIL component-fit');
    for (const error of fitErrors) {
      console.log(`     ${error}`);
    }
    return 1;
  }
  console.log('ok   component-fit  pill and place-label ink centred');
  if (scenes.length === 0) {
    console.log('Smoke: no scene changes; run the cheap gates only');
    return 0;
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
