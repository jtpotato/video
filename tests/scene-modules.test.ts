import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  clearLayerCache,
  isSceneDefinition,
  resetCanvasPlatform,
  validateVideo,
} from '@video/renderer';
import { captureFrame, describeScene, resolveScene } from '@video/renderer/testing';

import { loadSceneRegistry } from '../packages/renderer/src/host/scenes.ts';
import { loadActiveVideos, loadVideoProjects } from '../scripts/run-videos.ts';
import { mapStarterFixtures } from './fixtures/map-starter.ts';
import { singaporeFixtures } from './fixtures/singapore.ts';
import { southKoreaFixtures } from './fixtures/south-korea.ts';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const projects = loadVideoProjects(REPO_ROOT);
const activeProjects = loadActiveVideos(REPO_ROOT, projects);
const smokeProjects = [...new Set([...activeProjects, 'map-starter'])];

const fixturesByProject: Record<string, Record<string, Record<string, unknown>>> = {
  'map-starter': { default: mapStarterFixtures },
  'south-korea': southKoreaFixtures as Record<string, Record<string, unknown>>,
  singapore: singaporeFixtures as Record<string, Record<string, unknown>>,
};

async function importSceneEntry(project: string, entry: string): Promise<Record<string, unknown>> {
  const url = pathToFileURL(join(REPO_ROOT, 'videos', project, entry)).href;
  return (await import(url)) as Record<string, unknown>;
}

function isVideoSpec(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'render' in value;
}

describe('active scene modules import without data caches', () => {
  for (const project of smokeProjects) {
    test(`${project}: every registered scene exports a VideoSpec or SceneDefinition`, async () => {
      const registry = loadSceneRegistry(join(REPO_ROOT, 'videos', project));
      expect(registry.scenes.length).toBeGreaterThan(0);
      for (const scene of registry.scenes) {
        const module = await importSceneEntry(project, scene.entry);
        const value = module.default;
        expect(isSceneDefinition(value) || isVideoSpec(value)).toBe(true);
      }
    });
  }
});

describe('scene fixtures resolve, validate, and render deterministically', () => {
  for (const project of Object.keys(fixturesByProject)) {
    const registry = loadSceneRegistry(join(REPO_ROOT, 'videos', project));
    for (const scene of registry.scenes) {
      test(`${project}/${scene.name}: data keys match fixture and captures are deterministic`, async () => {
        const fixtures = fixturesByProject[project]!;
        const fixture = fixtures[scene.name];
        expect(fixture).toBeDefined();
        const module = await importSceneEntry(project, scene.entry);
        const description = describeScene(module as { default: never });
        expect(description.lazy).toBe(true);
        expect([...description.dataKeys].sort()).toEqual(Object.keys(fixture!).sort());
        const video = await resolveScene(module as { default: never }, {
          data: fixture as Record<string, unknown>,
        });
        const errors = validateVideo(video).filter((diagnostic) => diagnostic.severity === 'error');
        expect(errors).toEqual([]);
        resetCanvasPlatform();
        clearLayerCache();
        for (const time of [0, video.duration - 0.2]) {
          const first = captureFrame(video, time);
          const second = captureFrame(video, time);
          expect(second.calls).toEqual(first.calls);
          expect(second.writes).toEqual(first.writes);
          expect(second.texts).toEqual(first.texts);
        }
      });
    }
  }
});
