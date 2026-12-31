/** @layout Data CLI: fetch/adapt/status/clean declared project datasets with rate-limit waits */

import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import type { Attribution } from '@video/renderer';
import { dataCacheReadPaths } from '@video/renderer/data-store';

import { dataFetchHint } from '../adapters/hints.ts';
import { adapterFor } from '../adapters/index.ts';
import { rateLimitedFetch, type RateLimitWaitEvent } from '../adapters/rate-limit.ts';
import type { AdapterContext } from '../adapters/types.ts';
import { type DatasetMeta, provenanceOf } from '../dataset.ts';
import {
  byteSize,
  type CacheInspection,
  cachePathOf,
  inspectCache,
  inspectCacheFile,
  writeCache,
} from './cache-state.ts';
import { DATA_CLI_USAGE } from './cli-flags.ts';
import { type DeclaredDataset, loadProjectDatasets, resolveProjectTarget } from './project.ts';
import {
  clearStore,
  findWorktreeRoot,
  seedStoreFromCheckout,
  seedStoreFromWorktree,
} from './store-seed.ts';

export interface DataCliFlags {
  refresh: boolean;
  offline: boolean;
  wait: boolean;
  adapt: boolean;
  json: boolean;
  store: boolean;
  concurrency: number;
  timeoutMs?: number;
  from?: string;
}

export interface DataCliIO {
  cwd?: string;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  now?: () => number;
}

export interface ParsedDataArgs {
  command: 'fetch' | 'adapt' | 'status' | 'clean' | 'cache';
  project?: string;
  scene?: string;
  flags: DataCliFlags;
}

type DatasetState = 'cached' | 'fetching' | 'fetched' | 'failed' | 'skipped';

export interface DatasetEvent {
  event: 'dataset';
  key: string;
  scene: string;
  kind: string;
  state: DatasetState;
  cache?: string;
  bytes?: number;
  ms?: number;
  optional?: boolean;
  bundled?: boolean;
  error?: string;
}

export type DataCliEvent =
  | { event: 'start'; command: string; project: string; scenes: string[]; datasets: number }
  | DatasetEvent
  | { event: 'wait'; host: string; url: string; status: number; waitMs: number; attempt: number }
  | { event: 'project'; project: string; scenes: string[]; datasets: number }
  | {
      event: 'status';
      key: string;
      scene: string;
      kind: string;
      state: 'cached' | 'missing' | 'stale';
      reason?: string;
      cache?: string;
      bytes?: number;
      source: string;
      licence: string;
      attribution: readonly Attribution[];
      optional: boolean;
      bundled: boolean;
    }
  | { event: 'removed'; path: string }
  | {
      event: 'cache';
      from: string;
      store: string | undefined;
      copied: number;
      skipped: number;
    }
  | {
      event: 'summary';
      cached?: number;
      fetched?: number;
      failed?: number;
      optionalFailed?: number;
      missing?: number;
      stale?: number;
      removed?: number;
      worktreeHits?: number;
      worktreeBytes?: number;
      storeHits?: number;
      storeBytes?: number;
      store?: string | undefined;
      seeded?: number;
      exitCode?: number;
    };

interface Emitter {
  json: boolean;
  out: (line: string) => void;
  err: (line: string) => void;
  event: (event: DataCliEvent) => void;
}

interface FetchCounters {
  cached: number;
  fetched: number;
  failed: number;
  optionalFailed: number;
}

interface FetchRun {
  io: Required<DataCliIO>;
  flags: DataCliFlags;
  projectRoot: string;
  emit: Emitter;
  counters: FetchCounters;
}

const BOOLEAN_FLAGS: Record<string, keyof DataCliFlags> = {
  '--refresh': 'refresh',
  '--offline': 'offline',
  '--wait': 'wait',
  '--adapt': 'adapt',
  '--json': 'json',
};

const VALUE_FLAGS = new Set(['--concurrency', '--timeout', '--from']);

const DEFAULT_CONCURRENCY = 4;

function defaultFlags(): DataCliFlags {
  return {
    refresh: false,
    offline: false,
    wait: true,
    adapt: false,
    json: false,
    store: false,
    concurrency: DEFAULT_CONCURRENCY,
  };
}

function positiveNumber(value: string, flag: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${flag} must be a positive number, got "${value}"`);
  }
  return parsed;
}

function applyValueFlag(flags: DataCliFlags, flag: string, value: string, command: string): void {
  if (flag === '--from') {
    if (command !== 'cache') {
      throw new Error(`Unknown flag: ${flag}`);
    }
    flags.from = value;
    return;
  }
  if (flag === '--concurrency') {
    const parsed = positiveNumber(value, flag);
    if (!Number.isInteger(parsed)) {
      throw new Error(`--concurrency must be a positive integer, got "${value}"`);
    }
    flags.concurrency = parsed;
    return;
  }
  flags.timeoutMs = positiveNumber(value, flag);
}

function isFetchCommand(command: string): boolean {
  return command === 'fetch' || command === 'adapt';
}

function specialBooleanFlag(flags: DataCliFlags, flag: string, command: string): boolean {
  if (flag === '--store') {
    if (command !== 'clean') {
      throw new Error(`Unknown flag: ${flag}`);
    }
    flags.store = true;
    return true;
  }
  if (flag === '--no-wait') {
    if (!isFetchCommand(command)) {
      throw new Error(`Unknown flag: ${flag}`);
    }
    flags.wait = false;
    return true;
  }
  return false;
}

function applyBooleanFlag(flags: DataCliFlags, flag: string, command: string): void {
  if (specialBooleanFlag(flags, flag, command)) {
    return;
  }
  const key = BOOLEAN_FLAGS[flag];
  if (!key || (!isFetchCommand(command) && key !== 'json')) {
    throw new Error(`Unknown flag: ${flag}`);
  }
  if (key === 'wait') {
    flags.wait = true;
    return;
  }
  (flags as unknown as Record<string, boolean>)[key] = true;
}

function splitFlag(token: string): { flag: string; inline?: string } {
  const eq = token.indexOf('=');
  if (eq < 0) {
    return { flag: token };
  }
  return { flag: token.slice(0, eq), inline: token.slice(eq + 1) };
}

function flagValue(argv: string[], index: number, flag: string, inline?: string): [string, number] {
  if (inline !== undefined) {
    return [inline, index];
  }
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`Missing value for ${flag}`);
  }
  return [value, index + 1];
}

interface ParseState {
  index: number;
  command: ParsedDataArgs['command'];
  flags: DataCliFlags;
}

function applyToken(token: string, argv: string[], state: ParseState): void {
  const { flag, inline } = splitFlag(token);
  if (VALUE_FLAGS.has(flag)) {
    if (!isFetchCommand(state.command) && !(flag === '--from' && state.command === 'cache')) {
      throw new Error(`Unknown flag: ${flag}`);
    }
    const [value, next] = flagValue(argv, state.index, flag, inline);
    applyValueFlag(state.flags, flag, value, state.command);
    state.index = next;
    return;
  }
  applyBooleanFlag(state.flags, flag, state.command);
}

export function parseDataArgs(command: ParsedDataArgs['command'], argv: string[]): ParsedDataArgs {
  const flags = defaultFlags();
  if (command === 'adapt') {
    flags.adapt = true;
  }
  const positionals: string[] = [];
  const state: ParseState = { index: 0, command, flags };
  for (state.index = 0; state.index < argv.length; state.index++) {
    const token = argv[state.index]!;
    if (token.startsWith('-')) {
      applyToken(token, argv, state);
      continue;
    }
    positionals.push(token);
  }
  const parsed: ParsedDataArgs = { command, flags };
  if (positionals[0] !== undefined) {
    parsed.project = positionals[0];
  }
  if (positionals[1] !== undefined) {
    parsed.scene = positionals[1];
  }
  if (positionals.length > 2) {
    throw new Error(`Unexpected argument "${positionals[2]}"`);
  }
  return parsed;
}

function makeEmitter(io: DataCliIO, json: boolean): Emitter {
  const out = io.stdout ?? ((line: string) => console.log(line));
  const err = io.stderr ?? ((line: string) => console.error(line));
  return {
    json,
    out,
    err,
    event: (event) => {
      if (json) {
        out(JSON.stringify(event));
      }
    },
  };
}

function fullIO(io: DataCliIO): Required<DataCliIO> {
  return {
    cwd: io.cwd ?? process.cwd(),
    fetchImpl: io.fetchImpl ?? fetch,
    sleepImpl: io.sleepImpl ?? ((ms: number) => new Promise((done) => setTimeout(done, ms))),
    stdout: io.stdout ?? ((line: string) => console.log(line)),
    stderr: io.stderr ?? ((line: string) => console.error(line)),
    now: io.now ?? (() => Date.now()),
  };
}

function formatWait(waitMs: number): string {
  if (waitMs < 1000) {
    return `${Math.round(waitMs)}ms`;
  }
  return `${Math.round(waitMs / 1000)}s`;
}

function emitWait(emit: Emitter, wait: RateLimitWaitEvent): void {
  emit.event({
    event: 'wait',
    host: wait.host,
    url: wait.url,
    status: wait.status,
    waitMs: wait.waitMs,
    attempt: wait.attempt,
  });
  if (!emit.json) {
    emit.out(`rate limited by ${wait.host}, waiting ${formatWait(wait.waitMs)}`);
  }
}

interface DatasetLineBase {
  key: string;
  scene: string;
  kind: string;
  cache?: string;
  optional: boolean;
}

function datasetLine(
  base: DatasetLineBase,
  state: DatasetState,
  extra: Partial<DatasetEvent>,
): string {
  const where = base.cache ?? 'bundled';
  const bytes = extra.bytes ?? 0;
  const ms = extra.ms ?? 0;
  const lines: Record<DatasetState, string> = {
    cached: `cached   ${base.key}  ${base.kind}  ${where}  ${bytes}B`,
    fetching: `fetching ${base.key}  ${base.kind}`,
    fetched: `fetched  ${base.key}  ${base.kind}  ${ms}ms  ${bytes}B  ${where}`,
    failed: `failed   ${base.key}  ${base.kind}: ${extra.error ?? ''}`,
    skipped: `skipped  ${base.key}  ${base.kind}`,
  };
  return lines[state];
}

function emitDataset(
  emit: Emitter,
  base: DatasetLineBase,
  state: DatasetState,
  extra: Partial<DatasetEvent> = {},
): void {
  emit.event({
    event: 'dataset',
    key: base.key,
    scene: base.scene,
    kind: base.kind,
    state,
    cache: base.cache,
    optional: base.optional,
    ...extra,
  });
  if (emit.json) {
    return;
  }
  const line = datasetLine(base, state, extra);
  if (state === 'failed') {
    emit.err(base.optional ? `warning: optional ${line}` : line);
    return;
  }
  emit.out(line);
}

function lineBase(declared: DeclaredDataset): DatasetLineBase {
  return {
    key: declared.key,
    scene: declared.scenes[0]!,
    kind: declared.entry.kind,
    cache: cachePathOf(declared.entry),
    optional: declared.entry.optional,
  };
}

function endpointOf(meta: DatasetMeta): string | undefined {
  if (typeof meta.params.endpoint === 'string') {
    return meta.params.endpoint;
  }
  return /^https?:\/\//.test(meta.source) ? meta.source : undefined;
}

function adapterContext(run: FetchRun, meta: DatasetMeta): AdapterContext {
  const wrapped = rateLimitedFetch({
    fetchImpl: run.io.fetchImpl,
    sleepImpl: run.io.sleepImpl,
    wait: run.flags.wait,
    onWait: (wait) => emitWait(run.emit, wait),
  });
  const ctx: AdapterContext = { fetchImpl: wrapped, sleepImpl: run.io.sleepImpl };
  const endpoint = endpointOf(meta);
  if (endpoint !== undefined) {
    ctx.endpoint = endpoint;
  }
  if (run.flags.timeoutMs !== undefined) {
    ctx.timeoutMs = run.flags.timeoutMs;
  }
  if (!run.flags.wait) {
    ctx.retries = 0;
  }
  return ctx;
}

function failureMessage(error: unknown, projectRoot: string): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('bun run data:fetch')) {
    return message;
  }
  return `${message}. ${dataFetchHint({ projectDir: projectRoot })}`;
}

function offlineMessage(declared: DeclaredDataset, cachePath: string, projectRoot: string): string {
  const hint = dataFetchHint({ projectDir: projectRoot });
  return `Missing cached data for "${declared.key}" (${cachePath}). ${hint}`;
}

async function loadAdapted(
  declared: DeclaredDataset,
  run: FetchRun,
  cachePath: string,
): Promise<number> {
  const meta = declared.dataset.meta;
  const adapter = adapterFor(meta.kind);
  if (!adapter) {
    const value = await declared.dataset();
    return provenanceOf(value)?.bytes ?? byteSize(value);
  }
  const payload = await adapter.adapt(meta.params, adapterContext(run, meta));
  if (!meta.validate(payload)) {
    throw new Error(`Adapted ${meta.kind} data for "${declared.key}" failed validation`);
  }
  return writeCache(cachePath, meta, payload);
}

function failDataset(
  declared: DeclaredDataset,
  run: FetchRun,
  base: DatasetLineBase,
  error: unknown,
): void {
  const message = failureMessage(error, run.projectRoot);
  emitDataset(run.emit, base, 'failed', { error: message });
  if (declared.entry.optional) {
    run.counters.optionalFailed++;
  } else {
    run.counters.failed++;
  }
}

async function fetchOne(declared: DeclaredDataset, run: FetchRun): Promise<void> {
  const base = lineBase(declared);
  const cachePath = base.cache;
  if (declared.entry.bundled || !cachePath) {
    run.counters.cached++;
    emitDataset(run.emit, base, 'cached', { bundled: true, bytes: 0 });
    return;
  }
  const meta = declared.dataset.meta;
  const inspection = inspectCache(cachePath, meta);
  const forced = run.flags.refresh || run.flags.adapt;
  if (inspection.state === 'cached' && !forced) {
    run.counters.cached++;
    emitDataset(run.emit, base, 'cached', { bytes: inspection.bytes });
    return;
  }
  if (run.flags.offline) {
    failDataset(
      declared,
      run,
      base,
      new Error(offlineMessage(declared, cachePath, run.projectRoot)),
    );
    return;
  }
  emitDataset(run.emit, base, 'fetching');
  const started = run.io.now();
  try {
    const bytes = await loadAdapted(declared, run, cachePath);
    run.counters.fetched++;
    emitDataset(run.emit, base, 'fetched', { bytes, ms: run.io.now() - started });
  } catch (error) {
    failDataset(declared, run, base, error);
  }
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await worker(item);
    }
  });
  await Promise.all(runners);
}

async function runFetch(args: ParsedDataArgs, io: DataCliIO): Promise<number> {
  const full = fullIO(io);
  const emit = makeEmitter(full, args.flags.json);
  const target = resolveProjectTarget(full.cwd, args.project, args.scene);
  const project = target.project;
  const loaded = await loadProjectDatasets(project.root, target.scene, full.cwd);
  emit.event({
    event: 'start',
    command: args.command,
    project: loaded.rel,
    scenes: loaded.scenes.map((scene) => scene.name),
    datasets: loaded.datasets.length,
  });
  const run: FetchRun = {
    io: full,
    flags: args.flags,
    projectRoot: project.root,
    emit,
    counters: { cached: 0, fetched: 0, failed: 0, optionalFailed: 0 },
  };
  await runPool(loaded.datasets, args.flags.concurrency, (declared) => fetchOne(declared, run));
  const exitCode = run.counters.failed > 0 ? 1 : 0;
  const summary = {
    event: 'summary' as const,
    cached: run.counters.cached,
    fetched: run.counters.fetched,
    failed: run.counters.failed,
    optionalFailed: run.counters.optionalFailed,
    exitCode,
  };
  emit.event(summary);
  if (!emit.json) {
    emit.out(
      `summary: ${summary.cached} cached, ${summary.fetched} fetched, ${summary.failed} failed` +
        (summary.optionalFailed > 0 ? `, ${summary.optionalFailed} optional failed` : ''),
    );
  }
  return exitCode;
}

function licenceOf(attribution: readonly Attribution[]): string {
  return [...new Set(attribution.map((entry) => entry.licence ?? 'unknown'))].join(', ');
}

function attributionText(attribution: readonly Attribution[]): string {
  return attribution.map((entry) => entry.text).join('; ');
}

interface StatusCounts {
  cached: number;
  missing: number;
  stale: number;
  worktreeHits: number;
  worktreeBytes: number;
  storeHits: number;
  storeBytes: number;
}

function statusLine(declared: DeclaredDataset, state: string, inspection: CacheInspection): string {
  const entry = declared.entry;
  const where = inspection.path ?? cachePathOf(entry) ?? 'bundled';
  return [
    state.padEnd(7),
    declared.key,
    entry.kind,
    `${inspection.location ?? 'missing'}:${where}`,
    `${inspection.bytes ?? 0}B`,
    `source=${entry.source}`,
    `licence=${licenceOf(entry.attribution)}`,
    `attribution=${attributionText(entry.attribution)}`,
  ].join('  ');
}

function countStatus(counts: StatusCounts, state: CacheInspection['state']): void {
  if (state === 'cached') {
    counts.cached++;
  } else if (state === 'missing') {
    counts.missing++;
  } else {
    counts.stale++;
  }
}

function inspectLocation(file: string | undefined, meta: DatasetMeta): CacheInspection | undefined {
  if (!file || !existsSync(file)) {
    return undefined;
  }
  return inspectCacheFile(file, meta);
}

function countLocations(
  counts: StatusCounts,
  cachePath: string | undefined,
  meta: DatasetMeta,
): void {
  const paths = dataCacheReadPaths(cachePath ?? '');
  const worktree = inspectLocation(paths[0], meta);
  const store = inspectLocation(paths[1], meta);
  if (worktree) {
    counts.worktreeBytes += worktree.bytes ?? 0;
    if (worktree.state === 'cached') {
      counts.worktreeHits++;
    }
  }
  if (store) {
    counts.storeBytes += store.bytes ?? 0;
    if (store.state === 'cached') {
      counts.storeHits++;
    }
  }
}

function emitStatus(emit: Emitter, declared: DeclaredDataset, inspection: CacheInspection): void {
  const entry = declared.entry;
  const stateLabel =
    inspection.state === 'stale' && inspection.reason
      ? `stale(${inspection.reason})`
      : inspection.state;
  emit.event({
    event: 'status',
    key: declared.key,
    scene: declared.scenes[0]!,
    kind: entry.kind,
    state: inspection.state,
    cache: cachePathOf(entry),
    ...(inspection.location ? { location: inspection.location } : {}),
    ...(inspection.path ? { path: inspection.path } : {}),
    bytes: inspection.bytes,
    source: entry.source,
    licence: licenceOf(entry.attribution),
    attribution: entry.attribution,
    optional: entry.optional,
    bundled: entry.bundled,
    ...(inspection.reason ? { reason: inspection.reason } : {}),
  });
  if (!emit.json) {
    emit.out(statusLine(declared, stateLabel, inspection));
  }
}

function statusSummaryLine(counts: StatusCounts, store: string | undefined): string {
  return (
    `summary: ${counts.cached} cached, ${counts.missing} missing, ${counts.stale} stale` +
    ` (worktree ${counts.worktreeHits} hit / ${counts.worktreeBytes}B,` +
    ` store ${counts.storeHits} hit / ${counts.storeBytes}B at ${store ?? '(unresolved)'})`
  );
}

function emptyStatusCounts(): StatusCounts {
  return {
    cached: 0,
    missing: 0,
    stale: 0,
    worktreeHits: 0,
    worktreeBytes: 0,
    storeHits: 0,
    storeBytes: 0,
  };
}

function emitProjectHeader(
  emit: Emitter,
  loaded: Awaited<ReturnType<typeof loadProjectDatasets>>,
): void {
  emit.event({
    event: 'project',
    project: loaded.rel,
    scenes: loaded.scenes.map((scene) => scene.name),
    datasets: loaded.datasets.length,
  });
  if (!emit.json) {
    emit.out(
      `project: ${loaded.rel} (${loaded.scenes.length} scene(s), ${loaded.datasets.length} dataset(s))`,
    );
  }
}

function finishStatus(
  emit: Emitter,
  counts: StatusCounts,
  seeded: { copied: number; store: string | undefined },
): void {
  emit.event({
    event: 'summary',
    ...counts,
    store: seeded.store,
    seeded: seeded.copied,
    exitCode: 0,
  });
  if (!emit.json) {
    emit.out(statusSummaryLine(counts, seeded.store));
  }
}

async function runStatus(args: ParsedDataArgs, io: DataCliIO): Promise<number> {
  const full = fullIO(io);
  const emit = makeEmitter(full, args.flags.json);
  const target = resolveProjectTarget(full.cwd, args.project, args.scene);
  const project = target.project;
  const loaded = await loadProjectDatasets(project.root, target.scene, full.cwd);
  const seeded = seedStoreFromWorktree(project.root);
  emitProjectHeader(emit, loaded);
  const counts = emptyStatusCounts();
  for (const declared of loaded.datasets) {
    const cachePath = cachePathOf(declared.entry);
    const inspection = inspectCache(cachePath, declared.dataset.meta);
    countStatus(counts, inspection.state);
    countLocations(counts, cachePath, declared.dataset.meta);
    emitStatus(emit, declared, inspection);
  }
  finishStatus(emit, counts, seeded);
  return 0;
}

const CACHE_FILE = /\.(json|png|jpe?g|webp)$/i;

function cacheFiles(root: string): string[] {
  const dir = resolve(root, 'src/data');
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && CACHE_FILE.test(entry.name))
    .map((entry) => join(dir, entry.name))
    .sort();
}

function emitRemoved(emit: Emitter, label: string): void {
  emit.event({ event: 'removed', path: label });
  if (!emit.json) {
    emit.out(`removed ${label}`);
  }
}

async function runCleanStore(emit: Emitter): Promise<number> {
  const result = clearStore();
  for (const file of result.removed) {
    emitRemoved(emit, file);
  }
  emit.event({
    event: 'summary',
    removed: result.removed.length,
    store: result.store,
    exitCode: 0,
  });
  if (!emit.json && result.removed.length === 0) {
    emit.out(`no cache files in shared store ${result.store ?? '(unresolved)'}`);
  }
  return 0;
}

async function runCleanWorktree(
  args: ParsedDataArgs,
  full: Required<DataCliIO>,
  emit: Emitter,
): Promise<number> {
  const target = resolveProjectTarget(full.cwd, args.project);
  const project = target.project;
  const files = cacheFiles(project.root);
  for (const file of files) {
    unlinkSync(file);
    emitRemoved(emit, relative(project.root, file).replaceAll('\\', '/'));
  }
  emit.event({ event: 'summary', removed: files.length, exitCode: 0 });
  if (!emit.json && files.length === 0) {
    emit.out(`no cache files under ${project.root}/src/data`);
  }
  return 0;
}

async function runClean(args: ParsedDataArgs, io: DataCliIO): Promise<number> {
  const full = fullIO(io);
  const emit = makeEmitter(full, args.flags.json);
  if (args.flags.store) {
    return runCleanStore(emit);
  }
  return runCleanWorktree(args, full, emit);
}

async function runCache(args: ParsedDataArgs, io: DataCliIO): Promise<number> {
  const full = fullIO(io);
  const emit = makeEmitter(full, args.flags.json);
  const fromArg = args.flags.from;
  const from = fromArg ? resolve(full.cwd, fromArg) : (findWorktreeRoot(full.cwd) ?? full.cwd);
  if (!existsSync(from)) {
    throw new Error(`Cache seed checkout not found: ${from}`);
  }
  const result = seedStoreFromCheckout(from);
  emit.event({
    event: 'cache',
    from,
    store: result.store,
    copied: result.copied,
    skipped: result.skipped,
  });
  if (!emit.json) {
    emit.out(
      `seeded shared data store ${result.store ?? '(unresolved)'} from ${from}: ${result.copied} copied, ${result.skipped} already present`,
    );
  }
  return 0;
}

function hasHelp(argv: string[]): boolean {
  return argv.includes('--help') || argv.includes('-h');
}

function commandOf(argv: string[]): ParsedDataArgs['command'] | undefined {
  const command = argv[0];
  if (
    command === 'fetch' ||
    command === 'adapt' ||
    command === 'status' ||
    command === 'clean' ||
    command === 'cache'
  ) {
    return command;
  }
  return undefined;
}

function runParsed(args: ParsedDataArgs, io: DataCliIO): Promise<number> {
  if (args.command === 'fetch' || args.command === 'adapt') {
    return runFetch(args, io);
  }
  if (args.command === 'cache') {
    return runCache(args, io);
  }
  return args.command === 'status' ? runStatus(args, io) : runClean(args, io);
}

function ioOut(io: DataCliIO): (line: string) => void {
  return io.stdout ?? ((line: string) => console.log(line));
}

function ioErr(io: DataCliIO): (line: string) => void {
  return io.stderr ?? ((line: string) => console.error(line));
}

function reportCliError(
  argv: string[],
  command: ParsedDataArgs['command'],
  error: unknown,
  io: DataCliIO,
): void {
  const message = error instanceof Error ? error.message : String(error);
  ioErr(io)(`video-data ${command}: ${message}`);
  if (argv.includes('--json')) {
    ioOut(io)(JSON.stringify({ event: 'error', command, message }));
  }
}

export async function runDataCli(argv: string[], io: DataCliIO = {}): Promise<number> {
  const command = commandOf(argv);
  if (!command) {
    return 1;
  }
  if (hasHelp(argv)) {
    ioOut(io)(DATA_CLI_USAGE);
    return 0;
  }
  try {
    return await runParsed(parseDataArgs(command, argv.slice(1)), io);
  } catch (error) {
    reportCliError(argv, command, error, io);
    return 1;
  }
}

export function parseDataCliArgs(argv: string[]): ParsedDataArgs {
  const command = commandOf(argv);
  if (!command) {
    throw new Error(`Unknown data command "${argv[0] ?? ''}"`);
  }
  return parseDataArgs(command, argv.slice(1));
}
