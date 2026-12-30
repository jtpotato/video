/** @layout Lazy scene definitions: defineScene(), resolveScene(), and scene module description */

import { attachBuildDiagnostics, collectDiagnostics } from './diagnostics.ts';
import type { VideoSpec } from './video.ts';

/** A lazy scene data loader: returns its data synchronously or asynchronously. */
export type SceneDataLoader<T> = () => T | Promise<T>;

/** Map of named lazy data loaders declared by a scene definition. */
export type SceneDataLoaders = Record<string, SceneDataLoader<unknown>>;

/** Resolved value of each loader in `L` (awaited). */
export type SceneData<L extends SceneDataLoaders> = {
  [K in keyof L]: Awaited<ReturnType<L[K]>>;
};

/** Options for `defineScene()`. `build` is synchronous; all I/O belongs in `data` loaders. */
export interface SceneDefinitionOptions<L extends SceneDataLoaders> {
  /** Optional scene name used in diagnostics and host error messages. */
  name?: string;
  /** Lazy data loaders keyed by name; run in parallel when the scene resolves. */
  data?: L;
  /** Build the video from resolved data (synchronous and pure). */
  build: (data: SceneData<L>) => VideoSpec;
}

type SceneDefinitionData<D extends Record<string, unknown>> = [D] extends [never]
  ? Record<string, SceneDataLoader<unknown>>
  : { [K in keyof D]: SceneDataLoader<D[K]> };

/** A scene module's default export when it declares lazy data. */
export interface SceneDefinition<D extends Record<string, unknown> = Record<string, never>> {
  /** Discriminant identifying a scene definition. */
  readonly kind: 'scene';
  /** Optional scene name for diagnostics and host messages. */
  readonly name?: string;
  /** Lazy data loaders keyed by data name. */
  readonly data?: SceneDefinitionData<D>;
  /** Build the video from resolved data (synchronous). */
  readonly build: (data: D) => VideoSpec;
}

/** Default export accepted from a scene entry module: plain spec or lazy definition. */
export type SceneValue = VideoSpec | SceneDefinition<never>;

/** Module namespace with a default scene export. */
export interface SceneModule {
  /** Default scene export. */
  default: SceneValue;
}

/** Options for `resolveScene()`. */
export interface ResolveSceneOptions<D extends Record<string, unknown> = Record<string, unknown>> {
  /** Data overrides keyed like `defineScene({ data })`; provided keys skip their loaders. */
  data?: Partial<D>;
  /** Context label (usually the scene entry path) included in error messages. */
  context?: string;
}

let sceneMemo = new WeakMap<object, Promise<VideoSpec>>();

/** Clear the `resolveScene()` memoization WeakMap (tests/hosts that need fresh resolution). */
export function clearSceneMemo(): void {
  sceneMemo = new WeakMap();
}

/** True when `value` was created by `defineScene()`. */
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

/**
 * Declare a scene whose data loads lazily when a host or test resolves it.
 *
 * `build` must be synchronous; all I/O (including image loading) belongs in `data`
 * loaders. Validates shape only and never runs loaders.
 *
 * @param options Scene name, lazy data loaders, and synchronous build function.
 */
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

/**
 * Describe a scene source synchronously without running any loaders.
 *
 * @param source Scene definition, plain `VideoSpec`, or module namespace with a default export.
 */
export function describeScene(source: SceneValue | SceneModule): {
  /** Definition or video name when known. */
  name?: string;
  /** True for `defineScene()` definitions, false for plain `VideoSpec`s. */
  lazy: boolean;
  /** Declared data keys in definition order (empty for plain specs). */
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

function loaderError(
  name: string | undefined,
  key: string,
  context: string | undefined,
  error: unknown,
): Error {
  const message = error instanceof Error ? error.message : String(error);
  const where = context ? ` (${context})` : '';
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

/** Resolve a scene definition to a `VideoSpec` (runs `data` loaders in parallel, then `build`). */
export function resolveScene<D extends Record<string, unknown>>(
  source: SceneDefinition<D>,
  options?: ResolveSceneOptions<D>,
): Promise<VideoSpec>;
/** Resolve any scene source (module namespace, definition, or plain `VideoSpec`). */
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
