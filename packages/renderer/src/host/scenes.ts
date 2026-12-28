/** @layout Load a video project's scene registry (scenes.json) for preview and CLI hosts */

import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';

export interface SceneDefinition {
  /** Scene name used in the preview switcher, URLs, and output filenames. */
  name: string;
  /** Video entry path relative to the project root. */
  entry: string;
}

export interface SceneRegistry {
  /** Scene selected first when the preview opens without a `?scene=` parameter. */
  defaultScene: string;
  scenes: SceneDefinition[];
}

export interface ResolvedScene extends SceneDefinition {
  /** Absolute path to the video entry file. */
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

function parseScenes(value: unknown, path: string): SceneDefinition[] {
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

function parseDefault(value: unknown, scenes: SceneDefinition[], path: string): string {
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

function assertEntryExists(root: string, scene: SceneDefinition, source: string): void {
  if (!existsSync(resolve(root, scene.entry))) {
    throw new Error(`Missing video entry "${scene.entry}" for scene "${scene.name}" in ${source}`);
  }
}

/** Load a project's scene registry, falling back to `src/video.ts` when `scenes.json` is absent. */
export function loadSceneRegistry(root: string): SceneRegistry {
  const registryPath = resolve(root, REGISTRY_FILE);
  if (!existsSync(registryPath)) {
    const fallback: SceneDefinition = { name: 'default', entry: DEFAULT_ENTRY };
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

/** Resolve CLI entries (or the project's registry when no entries are given) to scenes. */
export function resolveCliScenes(root: string, entries: string[]): ResolvedScene[] {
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

/** Default output paths for a scene; multi-scene projects include the scene name. */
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
