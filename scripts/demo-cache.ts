#!/usr/bin/env bun
/** @layout Copies gitignored demo data caches from the main checkout into this worktree */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEMOS_DIR = 'demos';
const DATA_CACHE_EXTENSIONS = new Set(['.json', '.png', '.jpg', '.jpeg', '.webp']);

interface Args {
  demos: string[];
  from?: string;
}

const USAGE = 'Usage: bun scripts/demo-cache.ts [demo...] [--from <checkout>]';

function readArg(arg: string, argv: string[], index: number, args: Args): number {
  if (arg === '--from') {
    const value = argv[index + 1];
    if (value === undefined) {
      throw new Error('--from needs a checkout path');
    }
    args.from = value;
    return index + 1;
  }
  if (arg.startsWith('-')) {
    throw new Error(arg === '--help' || arg === '-h' ? USAGE : `Unexpected argument: ${arg}`);
  }
  args.demos.push(arg);
  return index;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { demos: [] };
  for (let i = 0; i < argv.length; i++) {
    i = readArg(argv[i]!, argv, i, args);
  }
  return args;
}

function demoFolder(entry: string): string {
  if (entry.startsWith('src/')) {
    return '.';
  }
  const marker = entry.indexOf('/src/');
  return marker > 0 ? entry.slice(0, marker) : entry.split('/').slice(0, -1).join('/');
}

function listDemos(root: string): Map<string, string> {
  const path = join(root, DEMOS_DIR, 'scenes.json');
  if (!existsSync(path)) {
    throw new Error(`Missing demo scene registry: ${path}`);
  }
  const raw = JSON.parse(readFileSync(path, 'utf8')) as { scenes?: Record<string, unknown> };
  const entries = Object.entries(raw.scenes ?? {});
  if (entries.length === 0) {
    throw new Error(`${path} must define at least one scene`);
  }
  const demos = new Map<string, string>();
  for (const [name, entry] of entries) {
    if (typeof entry !== 'string' || entry.length === 0) {
      throw new Error(`Scene "${name}" in ${path} must map to an entry file path`);
    }
    demos.set(name, demoFolder(entry));
  }
  return demos;
}

function primaryCheckout(root: string): string {
  const output = execFileSync('git', ['-C', root, 'worktree', 'list', '--porcelain'], {
    encoding: 'utf8',
  });
  const line = output.split('\n').find((row) => row.startsWith('worktree '));
  if (line === undefined) {
    throw new Error(`No git worktree found at ${root}`);
  }
  return resolve(line.slice('worktree '.length).trim());
}

function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(path));
    } else if (entry.isFile()) {
      files.push(path);
    }
  }
  return files;
}

function sourceTexts(demoDir: string): string[] {
  const srcDir = join(demoDir, 'src');
  return walkFiles(srcDir)
    .filter((path) => path.endsWith('.ts'))
    .map((path) => readFileSync(path, 'utf8'));
}

function needsData(demoDir: string): boolean {
  return sourceTexts(demoDir).some((text) => text.includes('datasets('));
}

function needsAssets(demoDir: string): boolean {
  const texts = sourceTexts(demoDir);
  return texts.some((text) => /['"`][./]*assets\//.test(text));
}

function cacheFiles(dataDir: string): string[] {
  return walkFiles(dataDir).filter((path) => DATA_CACHE_EXTENSIONS.has(extensionOf(path)));
}

function extensionOf(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot === -1 ? '' : path.slice(dot).toLowerCase();
}

function copyFiles(files: string[], sourceBase: string, targetBase: string): string[] {
  const copied: string[] = [];
  for (const file of files) {
    const dest = join(targetBase, relative(sourceBase, file));
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(file, dest);
    copied.push(dest);
  }
  return copied;
}

function failMissing(name: string, source: string, missing: string[]): never {
  throw new Error(
    `Missing demo cache for "${name}" in ${source}: ${missing.join(', ')}. ` +
      `Run \`bun run data:fetch demos ${name}\` in that checkout first.`,
  );
}

function copyDemoCache(
  name: string,
  folder: string,
  sourceRoot: string,
  targetRoot: string,
): string[] {
  const sourceDemo = join(sourceRoot, DEMOS_DIR, folder);
  if (!existsSync(sourceDemo)) {
    throw new Error(`Demo "${name}" not found in ${sourceRoot} (missing ${DEMOS_DIR}/${folder})`);
  }
  const targetDemo = join(targetRoot, DEMOS_DIR, folder);
  const wantsData = needsData(sourceDemo);
  const wantsAssets = needsAssets(sourceDemo);
  const dataFiles = cacheFiles(join(sourceDemo, 'src', 'data'));
  const assetDir = join(sourceDemo, 'assets');
  const missing: string[] = [];
  if (wantsData && dataFiles.length === 0) {
    missing.push(`${DEMOS_DIR}/${folder}/src/data`);
  }
  if (wantsAssets && !existsSync(assetDir)) {
    missing.push(`${DEMOS_DIR}/${folder}/assets`);
  }
  if (missing.length > 0) {
    failMissing(name, sourceRoot, missing);
  }
  const copied = copyFiles(
    dataFiles,
    join(sourceDemo, 'src', 'data'),
    join(targetDemo, 'src', 'data'),
  );
  if (existsSync(assetDir)) {
    copied.push(...copyFiles(walkFiles(assetDir), assetDir, join(targetDemo, 'assets')));
  }
  return copied;
}

function copyOne(name: string, folder: string, source: string, target: string): number {
  const copied = copyDemoCache(name, folder, source, target);
  if (copied.length === 0) {
    console.log(`${name}: needs no demo cache`);
    return 0;
  }
  for (const file of copied) {
    console.log(`copied ${relative(ROOT, file)}`);
  }
  console.log(`${name}: copied ${copied.length} cache file(s) from ${source}`);
  return copied.length;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const demos = listDemos(ROOT);
  const names = args.demos.length > 0 ? args.demos : [...demos.keys()];
  for (const name of names) {
    if (!demos.has(name)) {
      throw new Error(`Unknown demo "${name}". Known demos: ${[...demos.keys()].join(', ')}`);
    }
  }
  const source = resolve(args.from ?? primaryCheckout(ROOT));
  if (source === ROOT) {
    console.log(`demos: already running in the main checkout (${ROOT})`);
    return;
  }
  let total = 0;
  for (const name of names) {
    total += copyOne(name, demos.get(name)!, source, ROOT);
  }
  if (names.length > 1) {
    console.log(`demos: copied ${total} cache file(s) for ${names.length} demo(s) from ${source}`);
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
