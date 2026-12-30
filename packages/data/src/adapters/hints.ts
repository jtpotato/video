/** @layout Actionable data-fetch hints (command, project path, worktree copy location) */

interface NodeFs {
  existsSync: (path: string) => boolean;
  readFileSync: (path: string, encoding: string) => string;
}

interface ProcessLike {
  getBuiltinModule?: (id: string) => unknown;
  cwd?: () => string;
}

function processLike(): ProcessLike | undefined {
  return (globalThis as { process?: ProcessLike }).process;
}

function nodeFs(): NodeFs | undefined {
  const fs = processLike()?.getBuiltinModule?.('node:fs') as Partial<NodeFs> | undefined;
  if (!fs?.existsSync || !fs.readFileSync) {
    return undefined;
  }
  return fs as NodeFs;
}

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').replace(/\/+$/, '');
}

export function cacheToPath(cache: string | URL | undefined): string | undefined {
  if (cache === undefined) {
    return undefined;
  }
  const raw = typeof cache === 'string' ? cache : cache.href;
  if (raw.startsWith('file://')) {
    try {
      return decodeURIComponent(raw.slice('file://'.length));
    } catch {
      return raw.slice('file://'.length);
    }
  }
  if (/^https?:\/\//.test(raw)) {
    return undefined;
  }
  return raw;
}

export function projectDirFromCache(cache: string | URL | undefined): string | undefined {
  const path = cacheToPath(cache);
  if (!path) {
    return undefined;
  }
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf('/src/data/');
  return index < 0 ? undefined : normalized.slice(0, index);
}

export function projectDirFromEntry(entry: string | undefined): string | undefined {
  if (!entry) {
    return undefined;
  }
  const path = normalizePath(entry.startsWith('file://') ? entry.slice('file://'.length) : entry);
  const index = path.lastIndexOf('/src/');
  return index < 0 ? undefined : path.slice(0, index);
}

function findWorktreeRoot(start: string): string | undefined {
  const fs = nodeFs();
  if (!fs) {
    return undefined;
  }
  let current = normalizePath(start);
  while (current.length > 0) {
    if (fs.existsSync(`${current}/.git`)) {
      return current;
    }
    const slash = current.lastIndexOf('/');
    if (slash <= 0) {
      return undefined;
    }
    current = current.slice(0, slash);
  }
  return undefined;
}

function mainRootOf(worktreeRoot: string): string | undefined {
  const fs = nodeFs();
  if (!fs) {
    return undefined;
  }
  try {
    const match = /gitdir:\s*(.+)/.exec(fs.readFileSync(`${worktreeRoot}/.git`, 'utf8'));
    const gitdir = match?.[1]?.trim();
    if (!gitdir) {
      return undefined;
    }
    const main = /^(.*?)\/\.git\/worktrees\/[^/]+\/?$/.exec(normalizePath(gitdir));
    return main?.[1];
  } catch {
    return worktreeRoot;
  }
}

function relativeInside(base: string, target: string): string | undefined {
  const root = normalizePath(base);
  const path = normalizePath(target);
  if (path === root) {
    return '.';
  }
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : undefined;
}

function relativeArg(base: string | undefined, target: string): string | undefined {
  if (!base) {
    return undefined;
  }
  const rel = relativeInside(base, target);
  return rel && rel !== '.' ? rel : undefined;
}

export function projectCommandArg(projectDir: string): string {
  const root = findWorktreeRoot(projectDir);
  const rel = relativeArg(root, projectDir) ?? relativeArg(processLike()?.cwd?.(), projectDir);
  return rel ?? normalizePath(projectDir);
}

export function mainCheckoutDataDir(projectDir: string): string | undefined {
  const root = findWorktreeRoot(projectDir);
  if (!root) {
    return undefined;
  }
  const main = mainRootOf(root);
  if (!main) {
    return undefined;
  }
  const rel = relativeInside(root, projectDir);
  if (rel === undefined) {
    return undefined;
  }
  const project = rel === '.' ? main : `${main}/${rel}`;
  return `${project}/src/data/`;
}

export interface DataFetchHintOptions {
  cache?: string | URL;
  projectDir?: string;
}

export function dataFetchHint(options: DataFetchHintOptions = {}): string {
  const dir = options.projectDir ?? projectDirFromCache(options.cache);
  const arg = dir ? projectCommandArg(dir) : '<project>';
  const main = dir ? mainCheckoutDataDir(dir) : undefined;
  const mainNote = main ? ` (main checkout: ${main})` : '';
  return `Run: bun run data:fetch ${arg} — or copy it from another worktree; caches are gitignored per worktree${mainNote}.`;
}
