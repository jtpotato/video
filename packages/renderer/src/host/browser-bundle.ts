/** @layout Per-entry browser bundle cache shared by the export and frame hosts */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

export interface BrowserBundleRequest {
  cache: string;
  entry: string;
  projectDir: string;
  source: string;
  label: string;
}

export function browserBundleSource(params: {
  entry: string;
  runtime: string;
  install: string;
}): string {
  return `import { ${params.install} } from ${JSON.stringify(params.runtime)};\nimport scene from ${JSON.stringify(params.entry)};\n${params.install}(scene);\n`;
}

export function sceneBaseDir(projectDir: string, entry: string): string {
  const rel = relative(projectDir, resolve(entry)).split(sep).join('/');
  const marker = rel.indexOf('/src/');
  if (marker <= 0) {
    return resolve(projectDir);
  }
  return resolve(projectDir, rel.slice(0, marker));
}

export function bundleCacheDir(projectDir: string, cache: string, entry: string): string {
  const hash = createHash('sha256').update(resolve(entry)).digest('hex').slice(0, 16);
  return resolve(projectDir, `node_modules/.cache/@video/renderer/${cache}/${hash}`);
}

function hasNodeModules(start: string): boolean {
  let dir = resolve(start);
  while (true) {
    const modules = resolve(dir, 'node_modules');
    if (existsSync(modules) && readdirSync(modules).some((entry) => entry !== '.cache')) {
      return true;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return false;
    }
    dir = parent;
  }
}

function buildLogs(error: unknown): string[] {
  if (error && typeof error === 'object' && 'errors' in error && Array.isArray(error.errors)) {
    return error.errors.map(String);
  }
  return [error instanceof Error ? error.message : String(error)];
}

function bundleFailure(
  request: BrowserBundleRequest,
  logs: string[],
  missingDependencies: boolean,
): Error {
  const details = logs.join('\n');
  if (!missingDependencies) {
    return new Error(`${request.label} failed:${details ? `\n${details}` : ''}`);
  }
  const reason =
    'Dependencies are not installed (no node_modules found) — run `bun install` from the repository root.';
  return new Error(`${request.label} failed: ${reason}${details ? `\n${details}` : ''}`);
}

export async function buildBrowserBundle(request: BrowserBundleRequest): Promise<string> {
  const missingDependencies =
    !hasNodeModules(request.projectDir) && !hasNodeModules(dirname(request.entry));
  const cacheDir = bundleCacheDir(request.projectDir, request.cache, request.entry);
  mkdirSync(cacheDir, { recursive: true });
  const entryPath = resolve(cacheDir, 'entry.ts');
  writeFileSync(entryPath, request.source);
  let result: Awaited<ReturnType<typeof Bun.build>>;
  try {
    result = await Bun.build({
      entrypoints: [entryPath],
      outdir: cacheDir,
      target: 'browser',
      conditions: ['development'],
    });
  } catch (error) {
    throw bundleFailure(request, buildLogs(error), missingDependencies);
  }
  if (!result.success) {
    throw bundleFailure(request, result.logs.map(String), missingDependencies);
  }
  const output = result.outputs[0];
  if (!output) {
    throw new Error(`${request.label} produced no output`);
  }
  return output.text();
}
