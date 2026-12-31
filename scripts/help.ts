/** @layout Repo tooling help: root scripts, workflow commands, CLI --help paths, references */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SCRIPT_DOCS } from './command-docs.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

interface WorkflowEntry {
  scripts: readonly string[];
  usage: string;
}

const WORKFLOW: readonly WorkflowEntry[] = [
  { scripts: ['demo:dev', 'dev'], usage: 'bun run demo:dev <name>  |  bun run dev <project>' },
  {
    scripts: ['demo:still', 'still'],
    usage: 'bun run demo:still <name> -- --still 8  |  bun run still <project> -- --still 8',
  },
  {
    scripts: ['smoke'],
    usage:
      'bun run smoke <project|entry.ts>  |  bun run smoke --changed [base]  |  bun run smoke --all',
  },
  { scripts: ['verify'], usage: 'bun run verify [same args as smoke]' },
  {
    scripts: ['demo:smoke', 'demo:verify'],
    usage: 'bun run demo:smoke <name...>  |  bun run demo:verify <name...> [--audit]',
  },
  {
    scripts: ['demo:qa'],
    usage: 'bun run demo:qa <name...> [--from s] [--to s] [--full]',
  },
  {
    scripts: ['bench:suite', 'bench'],
    usage:
      'bun run bench:suite  |  bun run bench -- --video demos/<name>/src/video.ts --min-fps 60',
  },
  { scripts: ['demo:cache'], usage: 'bun run demo:cache <name>' },
  {
    scripts: ['data:fetch', 'data:status', 'data:cache'],
    usage:
      'bun run data:fetch <project>  |  bun run data:status <project>  |  bun run data:cache --from <checkout>',
  },
];

const FLAGS_HELP: readonly string[] = [
  'bun packages/renderer/src/host/cli.ts --help   (still, render, check, sheet)',
  'bun run smoke --help                          (smoke, verify, demo:smoke, demo:verify)',
  'bun run bench --help                          (bench, bench:suite)',
  'bun run demo:qa --help                        (pixel QA)',
  'bun run data:fetch --help                     (data CLI)',
];

const REFERENCES: readonly string[] = [
  'docs/reference/commands.md   every root script and its description',
  'docs/reference/cli.md        CLI usage and flag tables',
  'docs/reference/api.md        exported API signatures',
  'docs/reference/osm.md        OSM layers and styles',
  'docs/examples/index.md       runnable examples',
  'guides/authoring.md          authoring and verification workflow',
];

function readScripts(): Record<string, string> {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  return pkg.scripts ?? {};
}

function descriptionMap(): Map<string, string> {
  return new Map(SCRIPT_DOCS.map((doc) => [doc.name, doc.description]));
}

function scriptLines(scripts: Record<string, string>, descriptions: Map<string, string>): string[] {
  return Object.keys(scripts).map((name) => {
    const description = descriptions.get(name);
    if (!description) {
      throw new Error(`scripts/command-docs.ts: missing description for script "${name}"`);
    }
    return `  ${`bun run ${name}`.padEnd(28)} ${description}`;
  });
}

function workflowLines(
  scripts: Record<string, string>,
  descriptions: Map<string, string>,
): string[] {
  const lines: string[] = [];
  for (const entry of WORKFLOW) {
    for (const name of entry.scripts) {
      if (!(name in scripts)) {
        throw new Error(`scripts/help.ts: workflow references missing script "${name}"`);
      }
    }
    const description = descriptions.get(entry.scripts[0]!) ?? '';
    lines.push(`  ${entry.usage}`);
    lines.push(`      ${description}`);
  }
  return lines;
}

function printHelp(): void {
  const scripts = readScripts();
  const descriptions = descriptionMap();
  console.log('video — repo tooling\n');
  console.log('Root scripts (from package.json + scripts/command-docs.ts):');
  console.log(scriptLines(scripts, descriptions).join('\n'));
  console.log('\nDemo / video workflow (smoke and bench need Chrome/GPU, local only):');
  console.log(workflowLines(scripts, descriptions).join('\n'));
  console.log('\nFlags and --help:');
  console.log(FLAGS_HELP.map((line) => `  ${line}`).join('\n'));
  console.log('\nGenerated reference:');
  console.log(REFERENCES.map((line) => `  ${line}`).join('\n'));
}

printHelp();
