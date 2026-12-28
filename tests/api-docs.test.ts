import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  BENCH_CLI_FLAGS,
  BUILD_CLI_FLAGS,
  DEV_CLI_FLAGS,
  OSM_CLI_FLAGS,
  VIDEO_CLI_FLAGS,
} from '../packages/renderer/src/host/cli-flags.ts';
import { parseCliFlagArray, parseJsDoc, parseModule } from '../scripts/api-docs/parse.ts';
import { generateApiDocs } from '../scripts/generate-api-docs.ts';

const ROOT = resolve(import.meta.dir, '..');

function read(path: string): string {
  return readFileSync(resolve(ROOT, path), 'utf8');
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

describe('API docs generator — core', () => {
  test('includes core sections and entries', () => {
    const doc = generateApiDocs();
    expect(doc).toContain('# API reference — `@video/renderer`');
    expect(doc).toContain('## Contents');
    expect(doc).toContain('## Quick start');
    expect(doc).toContain('## Package entry points');
    expect(doc).toContain('## Frame');
    expect(doc).toContain('#### `Frame.arrival`');
    expect(doc).toContain('### `VideoSpec`');
    expect(doc).toContain('### `video`');
    expect(doc).toContain('### `scene`');
    expect(doc).toContain('### `sequence`');
    expect(doc).toContain('### `cameraKeyframes`');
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
    const doc = generateApiDocs();
    expect(doc).toContain('Ordered lon/lat waypoints along the rail line.');
    expect(doc).toContain('Rail line width in screen pixels (default 12).');
    expect(doc).toContain('**Example**');
    expect(doc).toContain('f.arrival(line, {');
    expect(doc).toContain('export default video({');
  });
});

describe('API docs generator — host and CLI', () => {
  test('includes host helpers and CLI flags', () => {
    const doc = generateApiDocs();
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

  test('docs/api.md matches the generator output', () => {
    expect(read('docs/api.md')).toBe(generateApiDocs());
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

  test('parses const values', () => {
    const mod = parseModule(SAMPLE_MODULE);
    const constant = mod.exports.find((item) => item.kind === 'const');
    expect(constant?.kind).toBe('const');
    if (constant?.kind === 'const') {
      expect(constant.value).toBe("['a', 'b'] as const");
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
      expect(videoFlags.has(flag) || osmFlags.has(flag)).toBe(true);
    }
    for (const flag of sourceFlags('packages/renderer/src/host/osm.ts')) {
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
  });

  test('every documented flag has a description', () => {
    const all = [
      ...VIDEO_CLI_FLAGS,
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
