/** @layout Lazy scene definitions: defineScene(), resolveScene(), and scene module description */

import { attachBuildDiagnostics, collectDiagnostics } from './diagnostics.ts';
import type { VideoSpec } from './video.ts';

export type SceneDataLoader<T> = () => T | Promise<T>;

export type SceneDataLoaders = Record<string, SceneDataLoader<unknown>>;

export type SceneData<L extends SceneDataLoaders> = {
  [K in keyof L]: Awaited<ReturnType<L[K]>>;
};

export interface SceneDefinitionOptions<L extends SceneDataLoaders> {
  name?: string;
  data?: L;
  build: (data: SceneData<L>) => VideoSpec;
}

type SceneDefinitionData<D extends Record<string, unknown>> = [D] extends [never]
  ? Record<string, SceneDataLoader<unknown>>
  : { [K in keyof D]: SceneDataLoader<D[K]> };

export interface SceneDefinition<D extends Record<string, unknown> = Record<string, never>> {
  readonly kind: 'scene';
  readonly name?: string;
  readonly data?: SceneDefinitionData<D>;
  readonly build: (data: D) => VideoSpec;
}

export type SceneValue = VideoSpec | SceneDefinition<never>;

export interface SceneModule {
  default: SceneValue;
}

export interface ResolveSceneOptions<D extends Record<string, unknown> = Record<string, unknown>> {
  data?: Partial<D>;
  context?: string;
}

let sceneMemo = new WeakMap<object, Promise<VideoSpec>>();

export function clearSceneMemo(): void {
  sceneMemo = new WeakMap();
}

export function isSceneDefinition(value: unknown): value is SceneDefinition<never> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as { kind?: unknown; build?: unknown };
  return candidate.kind === 'scene' && typeof candidate.build === 'function';
}

function validateDataLoaders(data: unknown): void {
  if (typeof data !== 'object' || data === null) {
    throw new Error('defineScene() data must be an object mapping names to loader functions');
  }
  for (const [key, loader] of Object.entries(data)) {
    if (typeof loader !== 'function') {
      throw new Error(`defineScene() data loader "${key}" must be a function`);
    }
  }
}

export function defineScene<L extends SceneDataLoaders>(
  options: SceneDefinitionOptions<L>,
): SceneDefinition<SceneData<L>> {
  if (typeof options.build !== 'function') {
    throw new Error('defineScene() build must be a function');
  }
  if (options.data !== undefined) {
    validateDataLoaders(options.data);
  }
  const definition = {
    kind: 'scene' as const,
    ...(options.name === undefined ? {} : { name: options.name }),
    ...(options.data === undefined ? {} : { data: options.data }),
    build: options.build,
  };
  return Object.freeze(definition) as unknown as SceneDefinition<SceneData<L>>;
}

function isSceneModule(value: unknown): value is SceneModule {
  return typeof value === 'object' && value !== null && 'default' in value;
}

function unwrapScene(source: unknown): unknown {
  return isSceneModule(source) ? source.default : source;
}

function isVideoSpec(value: unknown): value is VideoSpec {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const spec = value as Partial<VideoSpec>;
  return (
    spec.render !== undefined &&
    typeof spec.duration === 'number' &&
    Number.isFinite(spec.duration) &&
    spec.duration > 0
  );
}

function assertVideoSpec(value: unknown, context?: string): VideoSpec {
  if (isVideoSpec(value)) {
    return value;
  }
  const where = context ? ` (${context})` : '';
  throw new Error(`Expected a VideoSpec or defineScene() definition${where}`);
}

export function describeScene(source: SceneValue | SceneModule): {
  name?: string;
  lazy: boolean;
  dataKeys: string[];
} {
  const value = unwrapScene(source);
  if (isSceneDefinition(value)) {
    return {
      ...(value.name === undefined ? {} : { name: value.name }),
      lazy: true,
      dataKeys: Object.keys(value.data ?? {}),
    };
  }
  const spec = isVideoSpec(value) ? value : undefined;
  return {
    ...(spec?.name === undefined ? {} : { name: spec.name }),
    lazy: false,
    dataKeys: [],
  };
}

const DATA_ERROR_CODES = new Set([
  'missing-cache',
  'offline-miss',
  'invalid-cache',
  'params-mismatch',
  'upstream-failed',
  'timeout',
]);

interface NodeFsLike {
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

function fsLike(): NodeFsLike | undefined {
  const fs = processLike()?.getBuiltinModule?.('node:fs') as Partial<NodeFsLike> | undefined;
  if (!fs?.existsSync || !fs.readFileSync) {
    return undefined;
  }
  return fs as NodeFsLike;
}

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').replace(/\/+$/, '');
}

function projectDirFromContext(context: string | undefined): string | undefined {
  if (!context) {
    return undefined;
  }
  const raw = context.startsWith('file://') ? context.slice('file://'.length) : context;
  const path = normalizePath(raw);
  const index = path.lastIndexOf('/src/');
  return index < 0 ? undefined : path.slice(0, index);
}

function findGitRoot(start: string): string | undefined {
  const fs = fsLike();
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

function mainRootOf(root: string): string | undefined {
  const fs = fsLike();
  if (!fs) {
    return undefined;
  }
  try {
    const text = fs.readFileSync(`${root}/.git`, 'utf8');
    const match = /gitdir:\s*(.+)/.exec(text);
    const gitdir = match?.[1]?.trim();
    const main = gitdir ? /^(.*?)\/\.git\/worktrees\/[^/]+\/?$/.exec(normalizePath(gitdir)) : null;
    return main?.[1];
  } catch {
    return root;
  }
}

function relativeInside(base: string, target: string): string | undefined {
  const root = normalizePath(base);
  const path = normalizePath(target);
  return path === root
    ? '.'
    : path.startsWith(`${root}/`)
      ? path.slice(root.length + 1)
      : undefined;
}

function relativeArg(base: string | undefined, target: string): string | undefined {
  if (!base) {
    return undefined;
  }
  const rel = relativeInside(base, target);
  return rel && rel !== '.' ? rel : undefined;
}

function projectArgFor(projectDir: string): string {
  const rel =
    relativeArg(findGitRoot(projectDir), projectDir) ??
    relativeArg(processLike()?.cwd?.(), projectDir);
  return rel ?? normalizePath(projectDir);
}

function mainDataDirFor(projectDir: string): string | undefined {
  const root = findGitRoot(projectDir);
  if (!root) {
    return undefined;
  }
  const main = mainRootOf(root);
  const rel = relativeInside(root, projectDir);
  if (!main || rel === undefined) {
    return undefined;
  }
  return `${rel === '.' ? main : `${main}/${rel}`}/src/data/`;
}

function dataFetchHint(projectDir: string | undefined): string {
  const arg = projectDir ? projectArgFor(projectDir) : '<project>';
  const main = projectDir ? mainDataDirFor(projectDir) : undefined;
  const mainNote = main ? ` (main checkout: ${main})` : '';
  return `Run: bun run data:fetch ${arg} — or copy it from another worktree; caches are gitignored per worktree${mainNote}.`;
}

function dataError(error: unknown): (Error & { code: string }) | undefined {
  if (!(error instanceof Error) || error.name !== 'DatasetError') {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && DATA_ERROR_CODES.has(code)
    ? (error as Error & { code: string })
    : undefined;
}

function loaderError(
  name: string | undefined,
  key: string,
  context: string | undefined,
  error: unknown,
): Error {
  const where = context ? ` (${context})` : '';
  const data = dataError(error);
  if (data && (data.code === 'missing-cache' || data.code === 'offline-miss')) {
    const hint = dataFetchHint(projectDirFromContext(context));
    return new Error(`Missing cached data for "${key}"${where}. ${hint}`, { cause: error });
  }
  const message = error instanceof Error ? error.message : String(error);
  return new Error(
    `Failed to load scene data "${key}" for "${name ?? 'scene'}"${where}: ${message}`,
    { cause: error },
  );
}

async function resolveData<D extends Record<string, unknown>>(
  definition: SceneDefinition<D>,
  options?: ResolveSceneOptions<D>,
): Promise<D> {
  const loaders = (definition.data ?? {}) as Record<string, SceneDataLoader<unknown>>;
  const keys = Object.keys(loaders);
  const overrides = options?.data as Record<string, unknown> | undefined;
  const values = await Promise.all(
    keys.map(async (key) => {
      if (overrides !== undefined && Object.hasOwn(overrides, key)) {
        return overrides[key];
      }
      try {
        return await loaders[key]!();
      } catch (error) {
        throw loaderError(definition.name, key, options?.context, error);
      }
    }),
  );
  return Object.fromEntries(keys.map((key, index) => [key, values[index]])) as D;
}

async function buildDefinition<D extends Record<string, unknown>>(
  definition: SceneDefinition<D>,
  options?: ResolveSceneOptions<D>,
): Promise<VideoSpec> {
  const data = await resolveData(definition, options);
  const { value, diagnostics } = collectDiagnostics(() => definition.build(data));
  const video = assertVideoSpec(value, options?.context);
  if (diagnostics.length > 0) {
    attachBuildDiagnostics(video, diagnostics);
  }
  return video;
}

function hasOverrides<D extends Record<string, unknown>>(
  options?: ResolveSceneOptions<D>,
): boolean {
  return options?.data !== undefined && Object.keys(options.data).length > 0;
}

function resolveDefinition<D extends Record<string, unknown>>(
  definition: SceneDefinition<D>,
  options?: ResolveSceneOptions<D>,
): Promise<VideoSpec> {
  if (hasOverrides(options)) {
    return buildDefinition(definition, options);
  }
  const cached = sceneMemo.get(definition);
  if (cached !== undefined) {
    return cached;
  }
  const promise = buildDefinition(definition, options).catch((error: unknown) => {
    sceneMemo.delete(definition);
    throw error;
  });
  sceneMemo.set(definition, promise);
  return promise;
}

export function resolveScene<D extends Record<string, unknown>>(
  source: SceneDefinition<D>,
  options?: ResolveSceneOptions<D>,
): Promise<VideoSpec>;
export function resolveScene(
  source: SceneValue | SceneModule,
  options?: ResolveSceneOptions,
): Promise<VideoSpec>;
export async function resolveScene<D extends Record<string, unknown>>(
  source: SceneValue | SceneModule | SceneDefinition<D>,
  options?: ResolveSceneOptions<D>,
): Promise<VideoSpec> {
  const value = unwrapScene(source);
  if (!isSceneDefinition(value)) {
    return assertVideoSpec(value, options?.context);
  }
  return resolveDefinition(value as SceneDefinition<Record<string, unknown>>, options);
}
