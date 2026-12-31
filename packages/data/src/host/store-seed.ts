/** @layout Seed and clear the shared data cache store from worktree caches */

import { existsSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { dataStoreDir, dataStoreFile, writeFileAtomic } from '@video/renderer/data-store';

const CACHE_FILE = /\.(json|png|jpe?g|webp)$/i;

export interface SeedResult {
  copied: number;
  skipped: number;
  store: string | undefined;
}

export function findWorktreeRoot(start: string): string | undefined {
  let current = resolve(start);
  while (current.length > 0) {
    if (existsSync(join(current, '.git'))) {
      return current;
    }
    const parent = resolve(current, '..');
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
  return undefined;
}

function childDataDirs(parent: string, children: string[]): string[] {
  return children.map((name) => join(parent, name, 'src', 'data')).filter((dir) => existsSync(dir));
}

function checkoutDataDirs(root: string): string[] {
  const dirs = [join(root, 'src', 'data')];
  for (const group of ['demos', 'videos']) {
    const dir = join(root, group);
    if (!existsSync(dir)) {
      continue;
    }
    const children = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    dirs.push(...childDataDirs(dir, children));
  }
  return dirs.filter((dir) => existsSync(dir));
}

function cacheNames(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && CACHE_FILE.test(entry.name))
    .map((entry) => entry.name);
}

function seedDir(dir: string): { copied: number; skipped: number } {
  let copied = 0;
  let skipped = 0;
  for (const name of cacheNames(dir)) {
    const target = dataStoreFile(name);
    if (!target) {
      skipped++;
      continue;
    }
    if (existsSync(target)) {
      skipped++;
      continue;
    }
    writeFileAtomic(target, readFileSync(join(dir, name)));
    copied++;
  }
  return { copied, skipped };
}

export function seedStoreFromCheckout(root: string): SeedResult {
  let copied = 0;
  let skipped = 0;
  for (const dir of checkoutDataDirs(resolve(root))) {
    const result = seedDir(dir);
    copied += result.copied;
    skipped += result.skipped;
  }
  return { copied, skipped, store: dataStoreDir() };
}

export function seedStoreFromWorktree(projectRoot: string): SeedResult {
  const root = findWorktreeRoot(projectRoot) ?? resolve(projectRoot);
  return seedStoreFromCheckout(root);
}

export function clearStore(): { removed: string[]; store: string | undefined } {
  const dir = dataStoreDir();
  if (!dir || !existsSync(dir)) {
    return { removed: [], store: dir };
  }
  const removed: string[] = [];
  for (const name of cacheNames(dir)) {
    const file = join(dir, name);
    unlinkSync(file);
    removed.push(file);
  }
  return { removed, store: dir };
}
