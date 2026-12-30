/**
 * @layout Test helpers for dataset fixtures and cache presence checks
 *
 * Browser-safe entry (`@video/data/testing`): `fixture()` tags synthetic data with
 * attribution and provenance so scene overrides keep the loader's type and renderer
 * auto-credit works; `hasCaches()` checks descriptor cache files on Node/Bun via
 * `process.getBuiltinModule('node:fs')` (no static Node imports).
 */

import type { Attribution } from '@video/renderer';

import { type WithAttribution, withAttribution } from './attribution.ts';
import {
  attachProvenance,
  type Dataset,
  type DatasetMeta,
  type DatasetProvenance,
} from './dataset.ts';

/** Options for `hasCaches()`. */
export interface HasCachesOptions {
  /** Directory containing cache files; defaults to each descriptor's resolved cache location. */
  root?: string | URL;
}

interface NodeModules {
  existsSync: (path: string) => boolean;
  fileURLToPath: (url: string | URL) => string;
  join: (...parts: string[]) => string;
}

interface ProcessLike {
  getBuiltinModule?: (id: string) => unknown;
}

function nodeModules(): NodeModules | undefined {
  const proc = (globalThis as { process?: ProcessLike }).process;
  if (!proc?.getBuiltinModule) {
    return undefined;
  }
  const fs = proc.getBuiltinModule('node:fs') as { existsSync?: (path: string) => boolean };
  const url = proc.getBuiltinModule('node:url') as {
    fileURLToPath?: (url: string | URL) => string;
  };
  const path = proc.getBuiltinModule('node:path') as { join?: (...parts: string[]) => string };
  if (!fs.existsSync || !url.fileURLToPath || !path.join) {
    return undefined;
  }
  return {
    existsSync: fs.existsSync,
    fileURLToPath: url.fileURLToPath,
    join: path.join,
  };
}

function toPath(value: string | URL, modules: NodeModules): string {
  if (value instanceof URL) {
    return value.protocol === 'file:' ? modules.fileURLToPath(value) : value.href;
  }
  return value.startsWith('file:') ? modules.fileURLToPath(value) : value;
}

function fileNameOf(cache: string | URL | undefined): string | undefined {
  if (cache === undefined) {
    return undefined;
  }
  const href = typeof cache === 'string' ? cache : cache.href;
  const cleaned = href.split(/[?#]/, 1)[0] ?? href;
  const parts = cleaned.replaceAll('\\', '/').split('/');
  return parts[parts.length - 1] || undefined;
}

function cachePathFor(
  meta: DatasetMeta,
  root: string | URL | undefined,
  modules: NodeModules,
): string | undefined {
  if (root !== undefined) {
    const name = meta.defaultFile ?? fileNameOf(meta.cache);
    if (name === undefined) {
      return undefined;
    }
    const rootPath = toPath(root, modules);
    const dir = rootPath.endsWith('/') || rootPath.endsWith('\\') ? rootPath : `${rootPath}/`;
    return `${dir}${name}`;
  }
  if (meta.cache === undefined) {
    return undefined;
  }
  return toPath(meta.cache, modules);
}

/**
 * Tag synthetic test data with attribution and fixture provenance, matching the shape
 * of a resolved dataset value so `resolveScene({ data })` overrides type-check and
 * renderer auto-credit keeps working.
 *
 * @param value Synthetic payload (object or array).
 * @param attribution Attribution entries credited to the fixture.
 */
export function fixture<T>(value: T, attribution: readonly Attribution[] = []): WithAttribution<T> {
  const credits = attribution.map((entry) => ({ ...entry }));
  const tagged = (
    typeof value === 'object' && value !== null ? withAttribution(value as object, credits) : value
  ) as WithAttribution<T>;
  const provenance: DatasetProvenance = {
    kind: 'fixture',
    params: {},
    version: 1,
    source: 'fixture',
    attribution: credits,
    fromCache: true,
  };
  return attachProvenance(tagged, provenance);
}

/**
 * True when every file-backed dataset descriptor's cache file exists (bundled and
 * derived descriptors are skipped). Test-only: requires a Node/Bun runtime.
 *
 * @param data Record of dataset descriptors keyed like scene data.
 * @param options Optional cache directory root override.
 */
export function hasCaches(
  data: Record<string, Dataset<unknown>>,
  options: HasCachesOptions = {},
): boolean {
  const modules = nodeModules();
  if (!modules) {
    throw new Error('hasCaches() requires a Node/Bun runtime with node:fs');
  }
  return Object.values(data).every((dataset) => {
    const path = cachePathFor(dataset.meta, options.root, modules);
    return path === undefined || modules.existsSync(path);
  });
}
