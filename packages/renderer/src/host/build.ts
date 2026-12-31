/** @layout Build a video's preview page into a static dist bundle */

import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { dataStoreDir } from '../data-store.ts';
import { resolvePreviewPage } from './page.ts';
import { registerHostPlatform } from './platform.ts';
import { prefetchScenes } from './scenes.ts';

const CACHE_FILE = /\.(json|png|jpe?g|webp)$/i;

function copyAssets(root: string, outdir: string): void {
  const assetsDir = resolve(root, 'assets');
  if (existsSync(assetsDir)) {
    cpSync(assetsDir, resolve(outdir, 'assets'), { recursive: true });
  }
}

function localCacheNames(dataDir: string): string[] {
  if (!existsSync(dataDir)) {
    return [];
  }
  return readdirSync(dataDir).filter((name) => !name.endsWith('.ts'));
}

function storeCacheNames(store: string | undefined): string[] {
  if (!store || !existsSync(store)) {
    return [];
  }
  return readdirSync(store).filter((name) => CACHE_FILE.test(name));
}

function copyDataCaches(root: string, outdir: string): void {
  const dataDir = resolve(root, 'src/data');
  const store = dataStoreDir();
  const local = localCacheNames(dataDir);
  const names = new Set([...local, ...storeCacheNames(store)]);
  if (names.size === 0) {
    return;
  }
  const target = resolve(outdir, 'src/data');
  mkdirSync(target, { recursive: true });
  for (const name of names) {
    const localFile = resolve(dataDir, name);
    const source = local.includes(name) ? localFile : resolve(store!, name);
    cpSync(source, resolve(target, name));
  }
}

const args = process.argv.slice(2);
const outdirFlag = args.indexOf('--outdir');
const outdir = outdirFlag >= 0 ? args[outdirFlag + 1] : 'dist';
if (!outdir) {
  throw new Error('Missing value for --outdir');
}

const root = process.cwd();
registerHostPlatform();
await prefetchScenes(root);
const { htmlPath } = resolvePreviewPage(root);
const outdirPath = resolve(root, outdir);
const result = await Bun.build({
  entrypoints: [htmlPath],
  outdir: outdirPath,
  minify: true,
  target: 'browser',
  conditions: ['development'],
});

if (!result.success) {
  for (const log of result.logs) {
    console.error(log);
  }
  throw new Error('Preview build failed');
}

copyDataCaches(root, outdirPath);
copyAssets(root, outdirPath);

console.log(`Built preview to ${outdirPath}`);
