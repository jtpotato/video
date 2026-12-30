/** @layout Load a video project's scene registry (scenes.json) for preview and CLI hosts */

import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { formatDiagnostic, validateVideo } from '../core/diagnostics.ts';
import { resolveScene, type SceneModule } from '../core/scene-definition.ts';
import type { VideoSpec } from '../core/video.ts';

/** One scene entry in a project's `scenes.json` registry. */
export interface SceneEntry {
  /** Scene name used in the preview switcher, URLs, and output filenames. */
  name: string;
  /** Video entry path relative to the project root. */
  entry: string;
}

/** A project's scene registry loaded from `scenes.json` (or the `src/video.ts` fallback). */
export interface SceneRegistry {
  /** Scene selected first when the preview opens without a `?scene=` parameter. */
  defaultScene: string;
  /** Scenes in registry order. */
  scenes: SceneEntry[];
}

/** A scene definition with its absolute entry path resolved. */
export interface ResolvedSceneEntry extends SceneEntry {
  /** Absolute path to the video entry file. */
  path: string;
}

/** Default output paths for a scene's still, contact sheet, and MP4. */
export interface SceneOutputPaths {
  /** Still PNG path relative to the project root. */
  still: string;
  /** Contact sheet PNG path relative to the project root. */
  sheet: string;
  /** MP4 output path relative to the project root. */
  render: string;
}

const REGISTRY_FILE = 'scenes.json';
const DEFAULT_ENTRY = 'src/video.ts';
const SCENE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

function readRegistryJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to read ${path}: ${message}`, { cause: error });
  }
}

function validateSceneName(name: string, path: string): void {
  if (!SCENE_NAME.test(name)) {
    throw new Error(`Invalid scene name "${name}" in ${path} (use letters, digits, "-" and "_")`);
  }
}

function parseScenes(value: unknown, path: string): SceneEntry[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${path} must contain a "scenes" object mapping names to entry files`);
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) {
    throw new Error(`${path} must define at least one scene`);
  }
  return entries.map(([name, entry]) => {
    validateSceneName(name, path);
    if (typeof entry !== 'string' || entry.length === 0) {
      throw new Error(`Scene "${name}" in ${path} must map to an entry file path`);
    }
    return { name, entry };
  });
}

function parseDefault(value: unknown, scenes: SceneEntry[], path: string): string {
  if (value === undefined) {
    return scenes[0]!.name;
  }
  if (typeof value !== 'string' || !scenes.some((scene) => scene.name === value)) {
    const available = scenes.map((scene) => scene.name).join(', ');
    throw new Error(
      `Unknown default scene "${String(value)}" in ${path} (available: ${available})`,
    );
  }
  return value;
}

function assertEntryExists(root: string, scene: SceneEntry, source: string): void {
  if (!existsSync(resolve(root, scene.entry))) {
    throw new Error(`Missing video entry "${scene.entry}" for scene "${scene.name}" in ${source}`);
  }
}

/**
 * Load a project's scene registry, falling back to `src/video.ts` when `scenes.json` is absent.
 *
 * @param root Video project directory.
 */
export function loadSceneRegistry(root: string): SceneRegistry {
  const registryPath = resolve(root, REGISTRY_FILE);
  if (!existsSync(registryPath)) {
    const fallback: SceneEntry = { name: 'default', entry: DEFAULT_ENTRY };
    assertEntryExists(root, fallback, `${root} (no ${REGISTRY_FILE} found)`);
    return { defaultScene: fallback.name, scenes: [fallback] };
  }
  const raw = readRegistryJson(registryPath);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${registryPath} must be a JSON object with a "scenes" map`);
  }
  const record = raw as { scenes?: unknown; default?: unknown };
  const scenes = parseScenes(record.scenes, registryPath);
  const defaultScene = parseDefault(record.default, scenes, registryPath);
  for (const scene of scenes) {
    assertEntryExists(root, scene, registryPath);
  }
  return { defaultScene, scenes };
}

function entrySceneName(entry: string): string {
  return basename(entry, extname(entry));
}

/** Order the default scene first so previews start painting before the others finish loading. */
function defaultSceneFirst(registry: SceneRegistry): SceneEntry[] {
  const first = registry.scenes.find((scene) => scene.name === registry.defaultScene);
  return first ? [first, ...registry.scenes.filter((scene) => scene !== first)] : registry.scenes;
}

/** Options for `prefetchScenes()`. */
export interface PrefetchScenesOptions {
  /** Log static `validateVideo()` diagnostics for each scene (default true). */
  diagnostics?: boolean;
}

/**
 * Import a scene entry module and resolve its default export to a `VideoSpec`
 * (plain `video()` specs and lazy `defineScene()` definitions are both accepted).
 *
 * @param entryPath Absolute or relative path to the scene entry file.
 * @param options Context label included in error messages (defaults to `entryPath`).
 */
export async function importSceneEntry(
  entryPath: string,
  options?: { context?: string },
): Promise<VideoSpec> {
  const module = (await import(pathToFileURL(entryPath).href)) as SceneModule;
  try {
    return await resolveScene(module, { context: options?.context ?? entryPath });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith('Expected a VideoSpec or defineScene() definition')) {
      throw new Error(
        `${entryPath} must export a default VideoSpec or defineScene(...) definition`,
        { cause: error },
      );
    }
    throw error;
  }
}

function logSceneDiagnostics(sceneName: string, video: VideoSpec): void {
  for (const diagnostic of validateVideo(video)) {
    console.warn(formatDiagnostic(diagnostic, { prefix: `[${sceneName}] ` }));
  }
}

/**
 * Resolve every registered scene entry so lazy data loaders fetch and cache their data,
 * logging static authoring diagnostics for each scene.
 *
 * The default scene resolves first so the preview can paint without waiting on the other
 * scenes; the rest follow sequentially because their data loaders share modules.
 *
 * @param root Video project directory.
 * @param options Set `diagnostics: false` to skip diagnostic logging.
 */
export async function prefetchScenes(
  root: string,
  options: PrefetchScenesOptions = {},
): Promise<void> {
  const registryPath = resolve(root, REGISTRY_FILE);
  const fallbackEntry = resolve(root, DEFAULT_ENTRY);
  if (!existsSync(registryPath) && !existsSync(fallbackEntry)) {
    return;
  }
  const registry = loadSceneRegistry(root);
  for (const scene of defaultSceneFirst(registry)) {
    const entryPath = resolve(root, scene.entry);
    const video = await importSceneEntry(entryPath, { context: entryPath });
    if (options.diagnostics !== false) {
      logSceneDiagnostics(scene.name, video);
    }
  }
}

/**
 * Resolve CLI entries (or the project's registry when no entries are given) to scenes.
 *
 * @param root Video project directory.
 * @param entries Explicit entry paths; empty uses the project's scene registry.
 */
export function resolveCliScenes(root: string, entries: string[]): ResolvedSceneEntry[] {
  if (entries.length === 0) {
    const registry = loadSceneRegistry(root);
    return registry.scenes.map((scene) => ({ ...scene, path: resolve(root, scene.entry) }));
  }
  return entries.map((entry) => {
    const path = resolve(root, entry);
    if (!existsSync(path)) {
      throw new Error(`Missing video entry: ${path}`);
    }
    return { name: entrySceneName(entry), entry, path };
  });
}

/**
 * Default output paths for a scene; multi-scene projects include the scene name.
 *
 * @param sceneName Scene name used in multi-scene filenames.
 * @param multiScene Whether the project has more than one scene.
 * @param videoName Video name used for the single-scene MP4 filename.
 * @param stillTime Still time in seconds used in the still filename.
 */
export function sceneOutputPaths(
  sceneName: string,
  multiScene: boolean,
  videoName: string,
  stillTime: number,
): SceneOutputPaths {
  if (!multiScene) {
    return {
      still: `output/still-${stillTime}.png`,
      sheet: 'output/contact-sheet.png',
      render: `output/${videoName}.mp4`,
    };
  }
  return {
    still: `output/still-${sceneName}-${stillTime}.png`,
    sheet: `output/contact-sheet-${sceneName}.png`,
    render: `output/${sceneName}.mp4`,
  };
}
