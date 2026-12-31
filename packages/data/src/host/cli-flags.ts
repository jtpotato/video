/** @layout CLI command and flag metadata for the data fetch CLI, shared with --help and generated docs */

export interface CliFlag {
  flag: string;
  value?: string;
  description: string;
}

export interface CliCommand {
  command: string;
  args?: string;
  description: string;
}

export const DATA_CLI_COMMANDS: readonly CliCommand[] = [
  {
    command: 'fetch',
    args: '<project> [scene]',
    description: 'Download and adapt declared datasets into src/data/',
  },
  {
    command: 'adapt',
    args: '<project> [scene]',
    description: 'Re-run adapters for every dataset and rewrite caches',
  },
  {
    command: 'status',
    args: '<project> [scene]',
    description: 'Show cache state, worktree/store hits, size, source, and attribution',
  },
  {
    command: 'clean',
    args: '<project> [--store]',
    description: 'Remove gitignored cache files under src/data/ (or clear the shared store)',
  },
  {
    command: 'cache',
    args: '[--from <checkout>]',
    description: 'Seed the shared data cache store from a checkout (default: current worktree)',
  },
  {
    command: 'osm',
    args: '--bbox ... --out ...',
    description: 'Fetch a raw OSM basemap or route',
  },
];

export const OSM_CLI_FLAGS: readonly CliFlag[] = [
  {
    flag: '--bbox',
    value: 'w,s,e,n',
    description: 'Basemap bounding box in degrees: west,south,east,north.',
  },
  {
    flag: '--route',
    value: 'relationId',
    description: 'Fetch a transit route relation instead of a basemap.',
  },
  {
    flag: '--out',
    value: 'path',
    description: 'Output JSON path (required).',
  },
  {
    flag: '--layers',
    value: 'a,b,c',
    description: 'Only fetch these layers (default all `OSM_LAYERS`).',
  },
  {
    flag: '--endpoint',
    value: 'url',
    description: 'Override the Overpass interpreter endpoint.',
  },
  {
    flag: '--retries',
    value: 'n',
    description: 'Retries for transient Overpass failures (default 2).',
  },
  {
    flag: '--help',
    description: 'Print usage and exit.',
  },
];

export const DATA_CLI_FLAGS: readonly CliFlag[] = [
  {
    flag: '--refresh',
    description: 'Refetch every dataset even when a valid cache exists.',
  },
  {
    flag: '--offline',
    description: 'Use existing caches only; fail on missing or stale datasets.',
  },
  {
    flag: '--wait',
    description: 'Wait and retry through rate limits (default).',
  },
  {
    flag: '--no-wait',
    description: 'Fail fast on rate limits instead of waiting.',
  },
  {
    flag: '--adapt',
    description: 'Re-run adapters over existing caches and rewrite them.',
  },
  {
    flag: '--concurrency',
    value: 'n',
    description: 'Parallel dataset fetches (default 4).',
  },
  {
    flag: '--timeout',
    value: 'ms',
    description: 'Per-request timeout in milliseconds.',
  },
  {
    flag: '--json',
    description: 'Emit one machine-readable JSON event per line.',
  },
  {
    flag: '--store',
    description: 'With clean: clear the shared data cache store instead of the worktree.',
  },
  {
    flag: '--from',
    value: 'checkout',
    description: 'With cache: checkout to seed the shared store from (default: current worktree).',
  },
];

function pad(text: string, width: number): string {
  return text.length < width ? `${text}${' '.repeat(width - text.length)}` : text;
}

function commandLines(commands: readonly CliCommand[]): string[] {
  const rows = commands.map((entry) => `${entry.command} ${entry.args ?? ''}`.trim());
  const width = Math.max(...rows.map((row) => row.length)) + 3;
  return commands.map((entry, index) => `  ${pad(rows[index]!, width)}${entry.description}`);
}

function flagLines(flags: readonly CliFlag[]): string[] {
  const rows = flags.map((flag) => `${flag.flag}${flag.value ? ` <${flag.value}>` : ''}`);
  const width = Math.max(...rows.map((row) => row.length)) + 3;
  return flags.map((flag, index) => `  ${pad(rows[index]!, width)}${flag.description}`);
}

export const OSM_CLI_USAGE = [
  'Usage: bun packages/data/src/host/cli.ts osm --bbox w,s,e,n --out src/data/basemap.json [--layers green,water,...] [--endpoint url] [--retries n]',
  '       bun packages/data/src/host/cli.ts osm --route <relationId> --out src/data/line4.json [--endpoint url] [--retries n]',
].join('\n');

export const DATA_CLI_USAGE = [
  'Usage: video-data <command> [project] [scene] [options]',
  '',
  'Commands:',
  ...commandLines(DATA_CLI_COMMANDS),
  '',
  'Options:',
  ...flagLines(DATA_CLI_FLAGS),
].join('\n');
