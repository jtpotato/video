/** @layout Resolve video project scenes and declared dataset descriptors for the data CLI */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { isSceneDefinition } from '@video/renderer';

import { cacheToPath, projectCommandArg } from '../adapters/hints.ts';
import { stableStringify } from '../cache.ts';
import { type Dataset, type DatasetManifestEntry, describeDatasets } from '../dataset.ts';

export interface ProjectScene {
  name: string;
  entry: string;
  path: string;
}

export interface ResolvedProject {
  root: string;
  rel: string;
}

export interface DeclaredDataset {
  key: string;
  scenes: string[];
  dataset: Dataset<unknown>;
  entry: DatasetManifestEntry;
}

export interface ProjectDatasets {
  root: string;
  rel: string;
  scenes: ProjectScene[];
  datasets: DeclaredDataset[];
  skipped: string[];
}

interface SceneRegistryFile {
  default?: unknown;
  scenes?: unknown;
}

function isProjectDir(dir: string): boolean {
  return existsSync(resolve(dir, 'scenes.json')) || existsSync(resolve(dir, 'src/video.ts'));
}

function displayRel(cwd: string, root: string): string {
  const arg = projectCommandArg(root);
  return arg.startsWith('/') ? root : arg;
}

export function resolveProject(cwd: string, target?: string): ResolvedProject {
  if (!target) {
    if (isProjectDir(cwd)) {
      return { root: cwd, rel: displayRel(cwd, cwd) };
    }
    throw new Error('Provide a project path or name, e.g. bun run data:fetch demos/quake-pulse');
  }
  const candidates = [
    resolve(cwd, target),
    resolve(cwd, 'videos', target),
    resolve(cwd, 'demos', target),
  ];
  for (const candidate of candidates) {
    if (isProjectDir(candidate)) {
      return { root: candidate, rel: displayRel(cwd, candidate) };
    }
  }
  throw new Error(
    `Unknown project "${target}": no scenes.json or src/video.ts under ${candidates.join(', ')}`,
  );
}

export interface ProjectTarget {
  project: ResolvedProject;
  scene?: string;
}

export function resolveProjectTarget(cwd: string, target?: string, scene?: string): ProjectTarget {
  if (target && scene === undefined && isProjectDir(cwd)) {
    try {
      const scenes = readScenes(cwd);
      if (scenes.some((item) => item.name === target)) {
        return { project: { root: cwd, rel: displayRel(cwd, cwd) }, scene: target };
      }
    } catch {
      // Fall through to project resolution for clearer errors.
    }
  }
  return { project: resolveProject(cwd, target), scene };
}

function parseScenes(root: string, raw: SceneRegistryFile): ProjectScene[] {
  if (typeof raw.scenes !== 'object' || raw.scenes === null || Array.isArray(raw.scenes)) {
    throw new Error(`${resolve(root, 'scenes.json')} must contain a "scenes" object`);
  }
  const scenes = Object.entries(raw.scenes as Record<string, unknown>).map(([name, entry]) => {
    if (typeof entry !== 'string' || entry.length === 0) {
      throw new Error(`Scene "${name}" must map to an entry file path`);
    }
    const path = resolve(root, entry);
    if (!existsSync(path)) {
      throw new Error(`Missing scene entry "${entry}" for scene "${name}" in ${root}`);
    }
    return { name, entry, path };
  });
  if (scenes.length === 0) {
    throw new Error(`${resolve(root, 'scenes.json')} must define at least one scene`);
  }
  return scenes;
}

function readScenes(root: string): ProjectScene[] {
  const registryPath = resolve(root, 'scenes.json');
  if (!existsSync(registryPath)) {
    const path = resolve(root, 'src/video.ts');
    if (!existsSync(path)) {
      throw new Error(`Not a video project (no scenes.json or src/video.ts): ${root}`);
    }
    return [{ name: 'default', entry: 'src/video.ts', path }];
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(registryPath, 'utf8'));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to read ${registryPath}: ${message}`, { cause: error });
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${registryPath} must be a JSON object with a "scenes" map`);
  }
  return parseScenes(root, raw as SceneRegistryFile);
}

function filterScenes(scenes: ProjectScene[], sceneName: string | undefined, root: string) {
  if (sceneName === undefined) {
    return scenes;
  }
  const match = scenes.find((scene) => scene.name === sceneName);
  if (!match) {
    const available = scenes.map((scene) => scene.name).join(', ');
    throw new Error(`Unknown scene "${sceneName}" in ${root} (available: ${available})`);
  }
  return [match];
}

function isDataset(value: unknown): value is Dataset<unknown> {
  if (typeof value !== 'function') {
    return false;
  }
  const candidate = value as { kind?: unknown; meta?: unknown };
  return (
    candidate.kind === 'dataset' && typeof candidate.meta === 'object' && candidate.meta !== null
  );
}

interface SceneDatasets {
  descriptors: Record<string, Dataset<unknown>>;
  skipped: string[];
}

async function sceneDatasets(scene: ProjectScene): Promise<SceneDatasets> {
  const mod = (await import(pathToFileURL(scene.path).href)) as { default?: unknown };
  const value = mod.default ?? mod;
  if (!isSceneDefinition(value)) {
    return { descriptors: {}, skipped: [] };
  }
  const data = (value.data ?? {}) as Record<string, unknown>;
  const descriptors: Record<string, Dataset<unknown>> = {};
  const skipped: string[] = [];
  for (const [key, loader] of Object.entries(data)) {
    if (isDataset(loader)) {
      descriptors[key] = loader;
    } else {
      skipped.push(`${scene.name}:${key}`);
    }
  }
  return { descriptors, skipped };
}

function dedupeKey(entry: DatasetManifestEntry): string {
  const path = cacheToPath(entry.cache as string | URL | undefined);
  return path ?? `bundled:${entry.kind}:${stableStringify(entry.params)}`;
}

export async function loadProjectDatasets(
  root: string,
  sceneName?: string,
  cwd = process.cwd(),
): Promise<ProjectDatasets> {
  const allScenes = readScenes(root);
  const scenes = filterScenes(allScenes, sceneName, root);
  const datasets: DeclaredDataset[] = [];
  const seen = new Map<string, DeclaredDataset>();
  const skipped: string[] = [];
  for (const scene of scenes) {
    const { descriptors, skipped: sceneSkipped } = await sceneDatasets(scene);
    skipped.push(...sceneSkipped);
    const rows = describeDatasets(descriptors);
    for (const entry of rows) {
      const key = dedupeKey(entry);
      const existing = seen.get(key);
      if (existing) {
        existing.scenes.push(scene.name);
        continue;
      }
      const declared: DeclaredDataset = {
        key: entry.key,
        scenes: [scene.name],
        dataset: descriptors[entry.key]!,
        entry,
      };
      seen.set(key, declared);
      datasets.push(declared);
    }
  }
  return { root, rel: displayRel(cwd, root), scenes, datasets, skipped };
}
