/** @layout New-project scaffolder: package, scene registry, starter scene, videos.json */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** Options for `initVideoProject()`. */
export interface InitProjectOptions {
  /** Project folder name under `videos/` (lowercase letters, digits, hyphens). */
  name: string;
  /** Repository root containing `videos/` and `videos.json` (default `process.cwd()`). */
  root?: string;
  /** Dev server port (default: next free port from 5175). */
  port?: number;
}

/** Result of `initVideoProject()`. */
export interface InitProjectResult {
  /** Project folder name. */
  name: string;
  /** Absolute project directory. */
  dir: string;
  /** Dev server port written into the project `package.json`. */
  port: number;
  /** Files created, relative to the repository root. */
  files: string[];
}

const PROJECT_NAME = /^[a-z0-9][a-z0-9-]*$/;
const FIRST_PORT = 5175;

function starterTitle(name: string): string {
  return name
    .split('-')
    .filter((part) => part.length > 0)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(' ');
}

function starterScene(name: string): string {
  const title = starterTitle(name);
  return `/** @layout Starter scene for the ${name} project */

import { easeOutCubic, timeline, video } from '@video/renderer';

// For scenes that load data lazily, use defineScene({ name, data, build }) from '@video/renderer'.
const cues = timeline({
  title: 0.2,
  settle: 1.4,
});

export default video({
  name: '${name}',
  duration: cues.settle + 2,
  markers: cues,
  render: [
    (f) => {
      f.clear();
      const rise = f.tween('title', cues.settle - cues.title, easeOutCubic);
      f.rect([f.width / 2 - 120, f.height / 2 + 64, 240, 6], { fill: f.theme.accent });
      f.text('${title}', f.width / 2, f.height / 2 - rise * 36, {
        fontSize: 72,
        weight: 700,
        align: 'center',
        baseline: 'middle',
        alpha: f.fade('title', undefined, 0.6),
      });
    },
  ],
});
`;
}

function projectFiles(name: string, port: number): Record<string, string> {
  const pkg = {
    name: `@video/${name}`,
    version: '0.1.0',
    private: true,
    type: 'module',
    scripts: {
      dev: `bun ../../packages/renderer/src/host/dev.ts --port ${port}`,
      build: 'bun ../../packages/renderer/src/host/build.ts',
      render: 'bun ../../packages/renderer/src/host/cli.ts',
      still: 'bun ../../packages/renderer/src/host/cli.ts --still 6',
      verify: 'bun ../../packages/renderer/src/host/cli.ts --check --sheet',
    },
    dependencies: { '@video/renderer': 'workspace:*' },
  };
  const scenes = { default: 'video', scenes: { video: 'src/video.ts' } };
  return {
    'package.json': `${JSON.stringify(pkg, null, 2)}\n`,
    'scenes.json': `${JSON.stringify(scenes, null, 2)}\n`,
    'src/video.ts': starterScene(name),
  };
}

function usedPorts(root: string): Set<number> {
  const ports = new Set<number>();
  for (const entry of readdirSync(join(root, 'videos'), { withFileTypes: true })) {
    const pkgPath = join(root, 'videos', entry.name, 'package.json');
    if (!entry.isDirectory() || !existsSync(pkgPath)) {
      continue;
    }
    for (const match of readFileSync(pkgPath, 'utf8').matchAll(/--port\s+(\d+)/g)) {
      ports.add(Number(match[1]));
    }
  }
  return ports;
}

function resolvePort(root: string, requested: number | undefined): number {
  if (requested !== undefined) {
    if (!Number.isInteger(requested) || requested <= 0 || requested > 65535) {
      throw new Error(`--port must be an integer between 1 and 65535, got "${requested}"`);
    }
    return requested;
  }
  const ports = usedPorts(root);
  let port = FIRST_PORT;
  while (ports.has(port)) {
    port++;
  }
  return port;
}

function registerActive(root: string, name: string): void {
  const path = join(root, 'videos.json');
  const data = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as object) : {};
  const active = Array.isArray((data as { active?: unknown }).active)
    ? [...(data as { active: string[] }).active]
    : [];
  if (!active.includes(name)) {
    active.push(name);
  }
  writeFileSync(path, `${JSON.stringify({ ...data, active }, null, 2)}\n`);
}

/**
 * Create a new video project folder with a package, scene registry, and starter scene,
 * and register it in the repository's `videos.json`.
 *
 * @param options Project name, repository root, and optional dev port.
 */
export function initVideoProject(options: InitProjectOptions): InitProjectResult {
  if (!PROJECT_NAME.test(options.name)) {
    throw new Error(
      `Invalid project name "${options.name}" (use lowercase letters, digits, and hyphens, e.g. "my-video")`,
    );
  }
  const root = resolve(options.root ?? process.cwd());
  if (!existsSync(join(root, 'videos'))) {
    throw new Error(`Not a video repository (missing videos/ directory): ${root}`);
  }
  const dir = join(root, 'videos', options.name);
  if (existsSync(dir)) {
    throw new Error(`Project already exists: ${dir}`);
  }
  const port = resolvePort(root, options.port);
  const files = projectFiles(options.name, port);
  for (const [relative, content] of Object.entries(files)) {
    const target = join(dir, relative);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  registerActive(root, options.name);
  return {
    name: options.name,
    dir,
    port,
    files: [...Object.keys(files).map((file) => `videos/${options.name}/${file}`), 'videos.json'],
  };
}

const INIT_USAGE =
  'Usage: bun packages/renderer/src/host/cli.ts init <name> [--port n]\n' +
  '       Creates videos/<name>/ with a package, scene registry, and starter scene, and adds it to videos.json.';

interface InitArgs {
  name?: string;
  port?: number;
  help: boolean;
}

function parseInitArgs(argv: string[]): InitArgs {
  const result: InitArgs = { help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (arg === '--port') {
      result.port = Number(argv[++i]);
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown init flag: ${arg}\n${INIT_USAGE}`);
    } else {
      result.name = arg;
    }
  }
  return result;
}

/**
 * Run the `init <name> [--port n]` CLI subcommand.
 *
 * @param argv Arguments after `init`.
 */
export function runInitCommand(argv: string[]): void {
  const args = parseInitArgs(argv);
  if (args.help || !args.name) {
    console.log(INIT_USAGE);
    if (!args.help) {
      process.exitCode = 1;
    }
    return;
  }
  const result = initVideoProject({ name: args.name, port: args.port });
  console.log(`Created videos/${result.name} (dev port ${result.port})`);
  for (const file of result.files) {
    console.log(`  ${file}`);
  }
  console.log(`Next: bun install && bun run dev ${result.name}`);
}
