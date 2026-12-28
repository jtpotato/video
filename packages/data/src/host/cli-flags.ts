/** @layout CLI flag metadata for the data fetch CLI, shared with the API reference */

/** A CLI flag documented in the API reference. */
export interface CliFlag {
  /** Flag name including leading dashes, e.g. `--out`. */
  flag: string;
  /** Placeholder for the flag's value, e.g. `path`; omit for boolean flags. */
  value?: string;
  /** What the flag does, including defaults. */
  description: string;
}

/** Flags accepted by `@video/data`'s `video-data osm ...` command. */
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
];
