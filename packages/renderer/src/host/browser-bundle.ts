/** @layout Per-entry browser bundle cache shared by the export and frame hosts */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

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

export async function buildBrowserBundle(request: BrowserBundleRequest): Promise<string> {
  const cacheDir = bundleCacheDir(request.projectDir, request.cache, request.entry);
  mkdirSync(cacheDir, { recursive: true });
  const entryPath = resolve(cacheDir, 'entry.ts');
  writeFileSync(entryPath, request.source);
  const result = await Bun.build({
    entrypoints: [entryPath],
    outdir: cacheDir,
    target: 'browser',
    conditions: ['development'],
  });
  if (!result.success) {
    throw new Error(`${request.label} failed:\n${result.logs.map(String).join('\n')}`);
  }
  const output = result.outputs[0];
  if (!output) {
    throw new Error(`${request.label} produced no output`);
  }
  return output.text();
}
