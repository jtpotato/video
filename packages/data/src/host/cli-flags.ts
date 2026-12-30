/** @layout CLI flag metadata for the data fetch CLI, shared with the API reference */

export interface CliFlag {
  flag: string;
  value?: string;
  description: string;
}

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
];
