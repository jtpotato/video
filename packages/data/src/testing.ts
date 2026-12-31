/** @layout Test helpers for dataset fixtures and cache presence checks */

import type { Attribution } from '@video/renderer';

import { type WithAttribution, withAttribution } from './attribution.ts';
import {
  attachProvenance,
  type Dataset,
  type DatasetMeta,
  type DatasetProvenance,
} from './dataset.ts';

export interface HasCachesOptions {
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
