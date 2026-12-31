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
  demo?: string;
  from?: string;
}

const USAGE = 'Usage: bun scripts/demo-cache.ts <demo> [--from <checkout>]';

function readArg(arg: string, argv: string[], index: number, args: Args): number {
  if (arg === '--from') {
    const value = argv[index + 1];
    if (value === undefined) {
      throw new Error('--from needs a checkout path');
    }
    args.from = value;
    return index + 1;
  }
  if (arg.startsWith('-') || args.demo !== undefined) {
    throw new Error(arg === '--help' || arg === '-h' ? USAGE : `Unexpected argument: ${arg}`);
  }
  args.demo = arg;
  return index;
}

function parseArgs(argv: string[]): Required<Pick<Args, 'demo'>> & Args {
  const args: Args = {};
  for (let i = 0; i < argv.length; i++) {
    i = readArg(argv[i]!, argv, i, args);
  }
  if (args.demo === undefined) {
    throw new Error(USAGE);
  }
  return args as Required<Pick<Args, 'demo'>> & Args;
}

function listDemos(root: string): string[] {
  const base = join(root, DEMOS_DIR);
  if (!existsSync(base)) {
    return [];
  }
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(base, entry.name, 'package.json')))
    .map((entry) => entry.name)
    .sort();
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
      `Run \`bun run data:fetch ${name}\` in that checkout first.`,
  );
}

function copyDemoCache(name: string, sourceRoot: string, targetRoot: string): string[] {
  if (!existsSync(join(sourceRoot, DEMOS_DIR, name, 'package.json'))) {
    throw new Error(`Demo "${name}" not found in ${sourceRoot}`);
  }
  const sourceDemo = join(sourceRoot, DEMOS_DIR, name);
  const targetDemo = join(targetRoot, DEMOS_DIR, name);
  const wantsData = needsData(sourceDemo);
  const wantsAssets = needsAssets(sourceDemo);
  const dataFiles = cacheFiles(join(sourceDemo, 'src', 'data'));
  const assetDir = join(sourceDemo, 'assets');
  const missing: string[] = [];
  if (wantsData && dataFiles.length === 0) {
    missing.push(`${DEMOS_DIR}/${name}/src/data`);
  }
  if (wantsAssets && !existsSync(assetDir)) {
    missing.push(`${DEMOS_DIR}/${name}/assets`);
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

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const demos = listDemos(ROOT);
  if (!demos.includes(args.demo)) {
    throw new Error(`Unknown demo "${args.demo}". Known demos: ${demos.join(', ')}`);
  }
  const source = resolve(args.from ?? primaryCheckout(ROOT));
  if (source === ROOT) {
    console.log(`${args.demo}: already running in the main checkout (${ROOT})`);
    return;
  }
  const copied = copyDemoCache(args.demo, source, ROOT);
  if (copied.length === 0) {
    console.log(`${args.demo}: needs no demo cache`);
    return;
  }
  for (const file of copied) {
    console.log(`copied ${relative(ROOT, file)}`);
  }
  console.log(`${args.demo}: copied ${copied.length} cache file(s) from ${source}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
