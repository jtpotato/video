/** @layout Shared data cache store paths, worktree resolution, and atomic writes */

interface ProcessLike {
  env?: Record<string, string | undefined>;
  getBuiltinModule?: (id: string) => unknown;
}

interface FsModule {
  existsSync: (path: string) => boolean;
  mkdirSync: (path: string, options: { recursive: true }) => void;
  writeFileSync: (path: string, data: string | Uint8Array) => void;
  renameSync: (from: string, to: string) => void;
  unlinkSync: (path: string) => void;
}

interface OsModule {
  homedir: () => string;
}

interface PathModule {
  dirname: (path: string) => string;
  join: (...parts: string[]) => string;
}

const DATA_MARKER = '/src/data/';

function processLike(): ProcessLike | undefined {
  return (globalThis as { process?: ProcessLike }).process;
}

function builtin<T>(id: string): T | undefined {
  return processLike()?.getBuiltinModule?.(id) as T | undefined;
}

function fsModule(): FsModule | undefined {
  const fs = builtin<Partial<FsModule>>('node:fs');
  if (!fs?.existsSync || !fs.mkdirSync || !fs.writeFileSync || !fs.renameSync || !fs.unlinkSync) {
    return undefined;
  }
  return fs as FsModule;
}

function pathModule(): PathModule | undefined {
  const path = builtin<Partial<PathModule>>('node:path');
  if (!path?.dirname || !path.join) {
    return undefined;
  }
  return path as PathModule;
}

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').replace(/\/+$/, '');
}

function storeOverride(env: Record<string, string | undefined> | undefined): string | undefined {
  const value = env ? env['VIDEO_DATA_CACHE'] : undefined;
  return value ? value.trim() : undefined;
}

function homeDir(env: Record<string, string | undefined> | undefined): string | undefined {
  const os = builtin<Partial<OsModule>>('node:os');
  if (os?.homedir) {
    return os.homedir();
  }
  return env ? env['HOME'] : undefined;
}

export function dataStoreDir(): string | undefined {
  const env = processLike()?.env;
  const override = storeOverride(env);
  if (override) {
    return normalizePath(override);
  }
  const home = homeDir(env);
  if (!home) {
    return undefined;
  }
  return `${normalizePath(home)}/.cache/video/data`;
}

export function dataStoreFile(name: string): string | undefined {
  const trimmed = name.trim();
  if (
    trimmed.length === 0 ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..')
  ) {
    return undefined;
  }
  const dir = dataStoreDir();
  if (!dir) {
    return undefined;
  }
  return `${dir}/${trimmed}`;
}

export function dataStorePathForPathname(pathname: string): string | undefined {
  const prefix = '/src/data/';
  if (!pathname.startsWith(prefix)) {
    return undefined;
  }
  let name: string;
  try {
    name = decodeURIComponent(pathname.slice(prefix.length));
  } catch {
    return undefined;
  }
  return dataStoreFile(name);
}

function decodeFileUrl(raw: string): string {
  try {
    return normalizePath(decodeURIComponent(raw.slice('file://'.length)));
  } catch {
    return normalizePath(raw.slice('file://'.length));
  }
}

export function cacheFilePath(cache: string | URL | undefined): string | undefined {
  if (cache === undefined) {
    return undefined;
  }
  const raw = (typeof cache === 'string' ? cache : cache.href).split(/[?#]/, 1)[0] ?? '';
  if (raw.startsWith('file:')) {
    return decodeFileUrl(raw);
  }
  if (raw.length === 0 || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    return undefined;
  }
  return normalizePath(raw);
}

export function dataCacheFileName(cache: string | URL | undefined): string | undefined {
  const path = cacheFilePath(cache);
  if (!path) {
    return undefined;
  }
  const parts = normalizePath(path).split('/');
  return parts[parts.length - 1] || undefined;
}

function projectParts(path: string): { root: string; relative: string } | undefined {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf(DATA_MARKER);
  if (index < 0) {
    return undefined;
  }
  const relative = normalized.slice(index + DATA_MARKER.length);
  if (relative.length === 0) {
    return undefined;
  }
  return { root: normalized.slice(0, index), relative };
}

export function dataCacheReadPaths(cache: string | URL | undefined): string[] {
  const explicit = cacheFilePath(cache);
  if (!explicit) {
    return [];
  }
  const parts = projectParts(explicit);
  if (!parts) {
    return [explicit];
  }
  const worktree = `${parts.root}${DATA_MARKER}${parts.relative}`;
  const store = dataStoreFile(parts.relative);
  const paths = [explicit];
  if (worktree !== explicit) {
    paths.push(worktree);
  }
  if (store && store !== explicit && store !== worktree) {
    paths.push(store);
  }
  return paths;
}

export function dataCacheWritePaths(cache: string | URL | undefined): string[] {
  return dataCacheReadPaths(cache);
}

export function writeFileAtomic(filePath: string, data: string | Uint8Array): void {
  const fs = fsModule();
  const path = pathModule();
  if (!fs || !path) {
    throw new Error(`Atomic cache write needs node:fs and node:path for ${filePath}`);
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const temp = `${filePath}.${suffix}.tmp`;
  try {
    fs.writeFileSync(temp, data);
    fs.renameSync(temp, filePath);
  } catch (error) {
    try {
      fs.unlinkSync(temp);
    } catch {
      throw error;
    }
    throw error;
  }
}

export function writeDataCache(cache: string | URL | undefined, data: string): void {
  for (const target of dataCacheWritePaths(cache)) {
    writeFileAtomic(target, data);
  }
}
