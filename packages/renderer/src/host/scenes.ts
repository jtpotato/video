/** @layout Load a video project's scene registry (scenes.json) for preview and CLI hosts */

import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { formatDiagnostic, validateVideo } from '../core/diagnostics.ts';
import { resolveScene, type SceneModule } from '../core/scene-definition.ts';
import type { VideoSpec } from '../core/video.ts';
import { registerHeadlessImages } from './image.ts';

registerHeadlessImages();

export interface SceneEntry {
  name: string;
  entry: string;
}

export interface SceneRegistry {
  defaultScene: string;
  scenes: SceneEntry[];
}

export interface ResolvedSceneEntry extends SceneEntry {
  path: string;
}

export interface SceneOutputPaths {
  still: string;
  sheet: string;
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

function defaultSceneFirst(registry: SceneRegistry): SceneEntry[] {
  const first = registry.scenes.find((scene) => scene.name === registry.defaultScene);
  return first ? [first, ...registry.scenes.filter((scene) => scene !== first)] : registry.scenes;
}

export interface PrefetchScenesOptions {
  diagnostics?: boolean;
}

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

function optionalRegistry(root: string): SceneRegistry | undefined {
  return existsSync(resolve(root, REGISTRY_FILE)) ? loadSceneRegistry(root) : undefined;
}

function resolveRegistryScene(
  root: string,
  registry: SceneRegistry | undefined,
  requested: string,
): ResolvedSceneEntry | undefined {
  const byName = registry?.scenes.find((scene) => scene.name === requested);
  if (byName) {
    return { ...byName, path: resolve(root, byName.entry) };
  }
  const path = resolve(root, requested);
  const byEntry = registry?.scenes.find((scene) => resolve(root, scene.entry) === path);
  return byEntry ? { ...byEntry, path } : undefined;
}

export function resolveCliScenes(root: string, entries: string[]): ResolvedSceneEntry[] {
  if (entries.length === 0) {
    const registry = loadSceneRegistry(root);
    return registry.scenes.map((scene) => ({ ...scene, path: resolve(root, scene.entry) }));
  }
  const registry = optionalRegistry(root);
  return entries.map((entry) => {
    const resolved = resolveRegistryScene(root, registry, entry);
    if (resolved) {
      return resolved;
    }
    const path = resolve(root, entry);
    if (!existsSync(path)) {
      throw new Error(`Missing video entry: ${path}`);
    }
    return { name: entrySceneName(entry), entry, path };
  });
}

export function sceneOutputPaths(
  sceneName: string,
  multiScene: boolean,
  videoName: string,
  stillTime: number,
): SceneOutputPaths {
  if (!multiScene) {
    return {
      still: `output/still-${sceneName}-${stillTime}.png`,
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
