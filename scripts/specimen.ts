/** @layout Specimen CLI: render single design-system components to PNG through the browser host */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { openBrowserFrames } from '../packages/renderer/src/host/browser-frames.ts';
import { SPECIMEN_CLI_USAGE } from '../packages/renderer/src/host/cli-flags.ts';
import {
  findSpecimenComponent,
  SPECIMEN_COMPONENTS,
  SPECIMEN_SIZE,
} from './specimen-components.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RENDERER_ENTRY = resolve(ROOT, 'packages/renderer/src/index.ts');
const COMPONENTS_MODULE = resolve(ROOT, 'scripts/specimen-components.ts');
const DEFAULT_OUT = 'demos/output/specimens';

interface SpecimenArgs {
  components: string[];
  design?: string;
  out: string;
  scale: number;
  list: boolean;
  help: boolean;
}

interface ResolvedDesign {
  name: string;
  modulePath?: string;
}

function positiveNumber(flag: string, value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${flag} expects a positive number, got "${value}"`);
  }
  return parsed;
}

function applyValueFlag(args: SpecimenArgs, flag: string, value: string): void {
  if (flag === '--design') {
    args.design = value;
    return;
  }
  if (flag === '--out') {
    args.out = value;
    return;
  }
  args.scale = positiveNumber(flag, value);
}

const VALUE_FLAGS = new Set(['--design', '--out', '--scale']);
const BOOLEAN_FLAGS: Readonly<Record<string, 'list' | 'help'>> = {
  '--list': 'list',
  '--help': 'help',
  '-h': 'help',
};

function parseArgs(argv: string[]): SpecimenArgs {
  const args: SpecimenArgs = {
    components: [],
    out: DEFAULT_OUT,
    scale: 1,
    list: false,
    help: false,
  };
  let index = 0;
  while (index < argv.length) {
    const token = argv[index]!;
    const booleanKey = BOOLEAN_FLAGS[token];
    if (booleanKey !== undefined) {
      args[booleanKey] = true;
      index += 1;
      continue;
    }
    if (VALUE_FLAGS.has(token)) {
      const value = argv[index + 1];
      if (value === undefined) {
        throw new Error(`${token} needs a value\n${SPECIMEN_CLI_USAGE}`);
      }
      applyValueFlag(args, token, value);
      index += 2;
      continue;
    }
    if (token.startsWith('--')) {
      throw new Error(`Unknown flag: ${token}\n${SPECIMEN_CLI_USAGE}`);
    }
    args.components.push(token);
    index += 1;
  }
  return args;
}

function projectDesignNames(): string[] {
  const videoDir = resolve(ROOT, 'videos');
  return readdirSync(videoDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(resolve(videoDir, name, 'src/design.ts')));
}

function libraryDesignNames(): string[] {
  const skip = new Set(['define', 'index', 'types']);
  return readdirSync(resolve(ROOT, 'packages/renderer/src/design'))
    .filter((entry) => entry.endsWith('.ts'))
    .map((entry) => basename(entry, '.ts'))
    .filter((name) => !skip.has(name));
}

function designNames(): string[] {
  return [
    ...new Set(['default', 'print', ...projectDesignNames(), ...libraryDesignNames()]),
  ].sort();
}

function resolveDesign(name: string | undefined): ResolvedDesign {
  const selected = name ?? 'default';
  if (selected === 'default') {
    return { name: 'default' };
  }
  const projectPath = resolve(ROOT, 'videos', selected, 'src/design.ts');
  if (existsSync(projectPath)) {
    return { name: selected, modulePath: projectPath };
  }
  const libraryPath = resolve(ROOT, 'packages/renderer/src/design', `${selected}.ts`);
  if (existsSync(libraryPath)) {
    return { name: selected, modulePath: libraryPath };
  }
  throw new Error(`Unknown design "${selected}" (available: ${designNames().join(', ')})`);
}

interface EntryParams {
  components: string[];
  design: ResolvedDesign;
  scale: number;
  width: number;
  height: number;
}

function entrySource(params: EntryParams): string {
  const hasDesign = params.design.modulePath !== undefined;
  const designImport = hasDesign
    ? `import * as designModule from ${JSON.stringify(params.design.modulePath)};\nconst design = designModule.design ?? designModule.printDesign;\n`
    : '';
  const designProp = hasDesign ? '  design,\n' : '';
  const options = `${hasDesign ? 'design, ' : ''}scale: ${params.scale}`;
  return [
    `import { video } from ${JSON.stringify(RENDERER_ENTRY)};`,
    `import { drawSpecimen } from ${JSON.stringify(COMPONENTS_MODULE)};`,
    designImport.trimEnd(),
    `const components = ${JSON.stringify(params.components)};`,
    'export default video({',
    "  name: 'specimen',",
    `  width: ${params.width},`,
    `  height: ${params.height},`,
    '  fps: 1,',
    '  duration: components.length,',
    designProp.trimEnd(),
    `  render: (frame) => drawSpecimen(frame, components[Math.min(components.length - 1, Math.round(frame.time))], { ${options} }),`,
    '});',
    '',
  ]
    .filter((line) => line.length > 0)
    .join('\n');
}

function writeEntry(params: EntryParams): string {
  const source = entrySource(params);
  const hash = createHash('sha256').update(source).digest('hex').slice(0, 16);
  const dir = resolve(ROOT, 'node_modules/.cache/@video/renderer/specimen');
  mkdirSync(dir, { recursive: true });
  const entryPath = resolve(dir, `entry-${hash}.ts`);
  writeFileSync(entryPath, source);
  return entryPath;
}

function resolveComponents(names: string[]): string[] {
  if (names.length === 0) {
    throw new Error(`No components named\n${SPECIMEN_CLI_USAGE}`);
  }
  return names.map((name) => findSpecimenComponent(name).name);
}

function printList(): void {
  console.log('Components:');
  for (const component of SPECIMEN_COMPONENTS) {
    const labels = component.variants.map((variant) => variant.label).join(', ');
    console.log(`  ${component.name}  (${labels})`);
  }
  console.log('\nDesigns:');
  for (const name of designNames()) {
    console.log(`  ${name}`);
  }
}

async function renderSpecimens(args: SpecimenArgs): Promise<void> {
  const components = resolveComponents(args.components);
  const design = resolveDesign(args.design);
  const width = Math.round(SPECIMEN_SIZE.width * args.scale);
  const height = Math.round(SPECIMEN_SIZE.height * args.scale);
  const entryPath = writeEntry({ components, design, scale: args.scale, width, height });
  const outDir = resolve(ROOT, args.out);
  mkdirSync(outDir, { recursive: true });
  const host = await openBrowserFrames(entryPath, ROOT);
  try {
    for (const [index, component] of components.entries()) {
      const png = await host.still(index);
      const outPath = resolve(outDir, `${design.name}-${component}.png`);
      writeFileSync(outPath, png);
      console.log(`Wrote ${outPath}`);
    }
  } finally {
    await host.close();
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(SPECIMEN_CLI_USAGE);
    return;
  }
  if (args.list) {
    printList();
    return;
  }
  await renderSpecimens(args);
}

await main();
