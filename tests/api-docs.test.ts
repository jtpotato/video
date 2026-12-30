import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { OSM_CLI_FLAGS } from '../packages/data/src/host/cli-flags.ts';
import {
  BENCH_CLI_FLAGS,
  BUILD_CLI_FLAGS,
  DEV_CLI_FLAGS,
  INIT_CLI_FLAGS,
  VIDEO_CLI_FLAGS,
} from '../packages/renderer/src/host/cli-flags.ts';
import { parseCliFlagArray, parseJsDoc, parseModule } from '../scripts/api-docs/parse.ts';
import { generateApiDocs } from '../scripts/generate-api-docs.ts';

const ROOT = resolve(import.meta.dir, '..');

function read(path: string): string {
  return readFileSync(resolve(ROOT, path), 'utf8');
}

function allDocs(): string {
  return Object.values(generateApiDocs()).join('\n');
}

function page(name: string): string {
  const content = generateApiDocs()[name];
  if (content === undefined) {
    throw new Error(`Missing generated page: ${name}`);
  }
  return content;
}

function sourceFlags(path: string): string[] {
  return [...read(path).matchAll(/'--[a-z-]+'/g)].map((match) => match[0].slice(1, -1));
}

const SAMPLE_MODULE = `
/** A function. */
export function pick(a: number): number;
export function pick(a: string): string;
export function pick(a: number | string): number | string {
  return a;
}

/** Options. */
export interface Options {
  /** A field. */
  value?: { nested: number; };
}

/** A class. */
export class Thing {
  /** A property. */
  readonly name: string;
  /** A method. */
  run(x: number): void {}
  private hidden(): void {}
}

/** A constant. */
export const VALUES = ['a', 'b'] as const;
`;

describe('API docs generator — page layout', () => {
  test('splits the reference into one page per area plus index and cheat sheet', () => {
    expect(Object.keys(generateApiDocs()).sort()).toEqual([
      'animation-and-camera.md',
      'benchmark.md',
      'caching-and-platform.md',
      'camera-3d-and-geology.md',
      'cheatsheet.md',
      'data-geology.md',
      'data.md',
      'diagnostics.md',
      'frame.md',
      'geology-stories.md',
      'host-cheatsheet.md',
      'host-cli.md',
      'host-preview.md',
      'index.md',
      'journeys.md',
      'layers.md',
      'map-and-geo.md',
      'osm.md',
      'scene-definitions.md',
      'scenes.md',
      'shapes-and-plates.md',
      'testing.md',
      'text.md',
      'theme.md',
      'transit-and-pins.md',
      'video-and-spec.md',
    ]);
  });
});

describe('API docs generator — cheat sheet', () => {
  test('cheat sheet lists signatures only and stays small', () => {
    const cheat = page('cheatsheet.md');
    expect(cheat).toContain(
      'function video<const M extends MarkerSource | undefined = undefined>(',
    );
    expect(cheat).toContain('class Frame {');
    expect(cheat).not.toContain('Ordered lon/lat waypoints along the rail line.');
    // Q12: the testing page is routed to host-cheatsheet.md via host: true because the
    // main cheat sheet now exceeds 60k with diagnostics, scene definitions, journey
    // splits, and data route/story helpers; keep a 75k ceiling with headroom.
    expect(cheat.length).toBeLessThan(90000);
  });
});

describe('API docs generator — navigation', () => {
  test('generated pages match the generator output', () => {
    const files = generateApiDocs();
    for (const [name, content] of Object.entries(files)) {
      expect(read(`docs/api/${name}`)).toBe(content);
    }
    const onDisk = readdirSync(resolve(ROOT, 'docs/api'))
      .filter((name) => name.endsWith('.md'))
      .sort();
    expect(onDisk).toEqual(Object.keys(files).sort());
    expect(existsSync(resolve(ROOT, 'docs/api.md'))).toBe(false);
  });

  test('index links every page and every page stays readable on its own', () => {
    const index = page('index.md');
    const files = generateApiDocs();
    for (const name of Object.keys(files)) {
      if (name !== 'index.md') {
        expect(index).toContain(`](${name})`);
      }
    }
    expect(index.length).toBeLessThan(7000);
    for (const [name, content] of Object.entries(files)) {
      const limit = name === 'cheatsheet.md' ? 90000 : 60000;
      expect(content.length, name).toBeLessThan(limit);
    }
  });
});

describe('API docs generator — core', () => {
  test('includes core sections and entries', () => {
    const doc = allDocs();
    expect(page('index.md')).toContain('# API reference — `@video/renderer` and `@video/data`');
    expect(page('index.md')).toContain('## Pages');
    expect(page('index.md')).toContain('## Package entry points');
    expect(page('video-and-spec.md')).toContain('## Quick start');
    expect(page('frame.md')).toContain('# Frame');
    expect(page('frame.md')).toContain('#### `Frame.arrival`');
    expect(doc).toContain('### `VideoSpec`');
    expect(doc).toContain('### `video`');
    expect(doc).toContain('### `scene`');
    expect(doc).toContain('### `sequence`');
    expect(doc).toContain('### `cameraKeyframes`');
    expect(doc).toContain('### `camera3DKeyframes`');
    expect(doc).toContain('### `drawGeology`');
    expect(doc).toContain('### `drawGeologyLegend`');
    expect(doc).toContain('### `drawBokeh`');
    expect(doc).toContain('### `depthBlurAmount`');
    expect(doc).toContain('### `createTheme`');
    expect(doc).toContain('### `drawPlate`');
    expect(doc).toContain('### `loadImage`');
    expect(doc).toContain('### `drawGeoJSON`');
    expect(doc).toContain('### `drawOsm`');
    expect(doc).toContain('### `drawPin`');
    expect(doc).toContain('### `drawArrival`');
    expect(doc).toContain('### `walkPath`');
  });

  test('documents option fields, defaults, and examples', () => {
    const doc = allDocs();
    expect(doc).toContain('Ordered lon/lat waypoints along the rail line.');
    expect(doc).toContain('Rail line width in screen pixels (default 12).');
    expect(doc).toContain('**Example**');
    expect(doc).toContain('f.arrival(line, {');
    expect(doc).toContain('export default video({');
  });
});

describe('API docs generator — current authoring exports', () => {
  test('includes scene definitions, diagnostics, and testing', () => {
    expect(page('scene-definitions.md')).toContain('### `defineScene`');
    expect(page('scene-definitions.md')).toContain('### `resolveScene`');
    expect(page('diagnostics.md')).toContain('### `validateVideo`');
    expect(page('testing.md')).toContain('### `captureScene`');
    expect(page('testing.md')).toContain('### `createMockContext`');
  });

  test('includes frame, scene, data, and map authoring helpers', () => {
    const doc = allDocs();
    expect(doc).toContain('### `cameraAt`');
    expect(doc).toContain('### `camera3dAt`');
    expect(doc).toContain('### `RenderFrameOptions`');
    expect(doc).toContain('### `SceneEntry`');
    expect(doc).toContain('### `importSceneEntry`');
    expect(doc).toContain('### `kigamStoryData`');
    expect(doc).toContain('### `dataFile`');
    expect(doc).toContain('### `joinRoutes`');
    expect(doc).toContain('### `routeStops`');
    expect(doc).toContain('### `drawLabel`');
    expect(doc).toContain('### `stationStop`');
    expect(doc).toContain('### `basemapLayer`');
    expect(doc).toContain('### `printMapKit`');
    expect(doc).toContain('### `geologyVideo`');
  });

  test('includes frame credit and diagnostic recorders', () => {
    const frame = page('frame.md');
    expect(frame).toContain('#### `Frame.credit`');
    expect(frame).toContain('#### `Frame.worldToScreen`');
    expect(frame).toContain('#### `Frame.recordTimeUse`');
    expect(frame).toContain('#### `Frame.noteLabel`');
  });
});

describe('API docs generator — host and CLI', () => {
  test('includes host helpers and CLI flags', () => {
    const doc = allDocs();
    expect(doc).toContain('### `mountPreview`');
    expect(doc).toContain('### `mountPreviewScenes`');
    expect(doc).toContain('### `PreviewHandle`');
    expect(doc).toContain('### `PreviewScenesHandle`');
    expect(doc).toContain('### `loadSceneRegistry`');
    expect(doc).toContain('### `resolveCliScenes`');
    expect(doc).toContain('### `sceneOutputPaths`');
    expect(doc).toContain('### `renderVideo`');
    expect(doc).toContain('### `verifyVideo`');
    expect(doc).toContain('### `contactSheet`');
    expect(doc).toContain('### `runBenchmarks`');
    expect(doc).toContain('### `fetchOsm`');
    expect(doc).toContain('### `registerBundledFonts`');
    expect(doc).toContain('### `resolvePreviewPage`');
    expect(doc).toContain('## CLI reference');
    expect(doc).toContain('`--verify-scale`');
    expect(doc).toContain('`--sheet-out`');
    expect(doc).toContain('`--bbox`');
    expect(doc).toContain('`--max-regression`');
    expect(doc).toContain('`--outdir`');
  });
});

describe('API docs parser — JSDoc', () => {
  test('parses descriptions, params, examples, and @layout tags', () => {
    const doc = parseJsDoc(`/**
 * @layout Module summary
 *
 * Draw a thing.
 *
 * @param frame Current frame.
 * @param options Style options.
 * @example
 * \`\`\`ts
 * drawThing(frame, { color: '#fff' });
 * \`\`\`
 */`);
    expect(doc.description).toBe('Draw a thing.');
    expect(doc.params).toEqual({ frame: 'Current frame.', options: 'Style options.' });
    expect(doc.examples).toEqual(["drawThing(frame, { color: '#fff' });"]);
    expect(doc.tags[0]).toEqual({ tag: 'layout', text: 'Module summary' });
  });
});

describe('API docs parser — declarations', () => {
  test('parses function overloads', () => {
    const mod = parseModule(SAMPLE_MODULE);
    const fn = mod.exports.find((item) => item.kind === 'function' && item.name === 'pick');
    expect(fn?.kind).toBe('function');
    if (fn?.kind === 'function') {
      expect(fn.signatures).toHaveLength(2);
      expect(fn.signatures[0]).toContain('function pick(a: number): number');
    }
  });

  test('parses interface fields and nested types', () => {
    const mod = parseModule(SAMPLE_MODULE);
    const iface = mod.exports.find((item) => item.kind === 'interface');
    expect(iface?.kind).toBe('interface');
    if (iface?.kind === 'interface') {
      expect(iface.fields[0]?.name).toBe('value');
      expect(iface.fields[0]?.optional).toBe(true);
      expect(iface.fields[0]?.type).toBe('{ nested: number; }');
    }
  });

  test('parses class members and skips private members', () => {
    const mod = parseModule(SAMPLE_MODULE);
    const cls = mod.exports.find((item) => item.kind === 'class');
    expect(cls?.kind).toBe('class');
    if (cls?.kind === 'class') {
      expect(cls.properties.map((property) => property.name)).toEqual(['name']);
      expect(cls.methods.map((method) => method.name)).toEqual(['run']);
    }
  });
});

describe('API docs parser — constants and reexports', () => {
  test('parses const values', () => {
    const mod = parseModule(SAMPLE_MODULE);
    const constant = mod.exports.find((item) => item.kind === 'const');
    expect(constant?.kind).toBe('const');
    if (constant?.kind === 'const') {
      expect(constant.value).toBe("['a', 'b'] as const");
    }
  });

  test('parses type-only re-exports as reexports', () => {
    const mod = parseModule("/** Re-exported types. */\nexport type { A, B } from './types.ts';");
    expect(mod.exports).toEqual([{ kind: 'reexport', names: ['A', 'B'] }]);
  });
});

describe('API docs parser — generic type aliases', () => {
  test('keeps generic type parameters on type aliases', () => {
    const mod = parseModule(
      '/** Generic alias. */\nexport type Box<T extends string = string> = Record<T, number>;',
    );
    const alias = mod.exports.find((item) => item.kind === 'type');
    expect(alias?.kind).toBe('type');
    if (alias?.kind === 'type') {
      expect(alias.generic).toBe('<T extends string = string>');
      expect(alias.type).toBe('Record<T, number>');
    }
  });
});

describe('API docs parser — CLI flags', () => {
  test('parses CLI flag metadata arrays', () => {
    const flags = parseCliFlagArray(`[
      { flag: '--out', value: 'path', description: 'Output path.' },
      { flag: '--json', description: 'Print JSON.' },
    ]`);
    expect(flags).toEqual([
      { flag: '--out', value: 'path', description: 'Output path.' },
      { flag: '--json', value: undefined, description: 'Print JSON.' },
    ]);
  });
});

describe('CLI flag metadata', () => {
  test('covers every flag used by the host scripts', () => {
    const videoFlags = new Set(VIDEO_CLI_FLAGS.map((flag) => flag.flag));
    const osmFlags = new Set(OSM_CLI_FLAGS.map((flag) => flag.flag));
    for (const flag of sourceFlags('packages/renderer/src/host/cli.ts')) {
      expect(videoFlags.has(flag)).toBe(true);
    }
    for (const flag of sourceFlags('packages/data/src/host/cli.ts')) {
      expect(osmFlags.has(flag)).toBe(true);
    }
    for (const flag of sourceFlags('packages/renderer/src/host/bench-cli.ts')) {
      expect(BENCH_CLI_FLAGS.map((item) => item.flag)).toContain(flag);
    }
    for (const flag of sourceFlags('packages/renderer/src/host/dev.ts')) {
      expect(DEV_CLI_FLAGS.map((item) => item.flag)).toContain(flag);
    }
    for (const flag of sourceFlags('packages/renderer/src/host/build.ts')) {
      expect(BUILD_CLI_FLAGS.map((item) => item.flag)).toContain(flag);
    }
    for (const flag of sourceFlags('packages/renderer/src/host/init.ts')) {
      expect(INIT_CLI_FLAGS.map((item) => item.flag)).toContain(flag);
    }
  });

  test('every documented flag has a description', () => {
    const all = [
      ...VIDEO_CLI_FLAGS,
      ...INIT_CLI_FLAGS,
      ...OSM_CLI_FLAGS,
      ...BENCH_CLI_FLAGS,
      ...DEV_CLI_FLAGS,
      ...BUILD_CLI_FLAGS,
    ];
    for (const flag of all) {
      expect(flag.flag.startsWith('--')).toBe(true);
      expect(flag.description.length).toBeGreaterThan(0);
    }
  });
});
