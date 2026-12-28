/**
 * @layout Host-side OSM CLI and re-exports of browser-safe Overpass fetch helpers
 *
 * The browser-safe fetch, parse, and auto-caching loader live in `src/osm/`; this
 * host entry adds the `cli.ts osm ...` command and re-exports the full API for
 * `@video/renderer/osm`.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import type { GeoJSONFeatureCollection } from '../map/geojson.ts';
import { OSM_LAYERS, type OsmLayer } from '../map/osm.ts';
import { fetchOsm, fetchOsmRoute, parseBbox, validateLayers } from '../osm/fetch.ts';

export * from '../osm/data.ts';
export * from '../osm/fetch.ts';

interface OsmCliArgs {
  bbox?: string;
  route?: string;
  out?: string;
  layers?: string;
  endpoint?: string;
  retries?: string;
}

const OSM_USAGE =
  'Usage: bun packages/renderer/src/host/cli.ts osm --bbox w,s,e,n --out src/data/basemap.json [--layers green,water,...] [--endpoint url] [--retries n]\n' +
  '       bun packages/renderer/src/host/cli.ts osm --route <relationId> --out src/data/line4.json [--endpoint url] [--retries n]';

const OSM_FLAGS: Record<string, keyof OsmCliArgs> = {
  '--bbox': 'bbox',
  '--route': 'route',
  '--out': 'out',
  '--layers': 'layers',
  '--endpoint': 'endpoint',
  '--retries': 'retries',
};

function parseOsmArgs(argv: string[]): OsmCliArgs {
  const args: OsmCliArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    const value = argv[++i];
    if (value === undefined) {
      throw new Error(`Missing value for ${flag}\n${OSM_USAGE}`);
    }
    const key = OSM_FLAGS[flag];
    if (!key) {
      throw new Error(`Unknown osm flag: ${flag}\n${OSM_USAGE}`);
    }
    args[key] = value;
  }
  return args;
}

function parseRetries(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const retries = Number(value);
  if (!Number.isInteger(retries) || retries < 0) {
    throw new Error(`Expected --retries to be a non-negative integer, got "${value}"`);
  }
  return retries;
}

function parseLayers(value: string | undefined): readonly OsmLayer[] {
  if (!value) {
    return OSM_LAYERS;
  }
  const layers = value
    .split(',')
    .map((layer) => layer.trim())
    .filter((layer) => layer.length > 0);
  validateLayers(layers as OsmLayer[]);
  return layers as OsmLayer[];
}

function writeJson(path: string, value: unknown): void {
  const target = resolve(process.cwd(), path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(value));
}

function formatCounts(data: GeoJSONFeatureCollection): string {
  const counts = new Map<string, number>();
  for (const feature of data.features) {
    const layer = String(feature.properties?.layer ?? 'unknown');
    counts.set(layer, (counts.get(layer) ?? 0) + 1);
  }
  return [...counts.entries()].map(([layer, count]) => `${layer} ${count}`).join(', ');
}

function requireOut(args: OsmCliArgs): string {
  if (!args.out) {
    throw new Error(`Missing --out path\n${OSM_USAGE}`);
  }
  return args.out;
}

async function runBasemapFetch(bboxValue: string, args: OsmCliArgs, out: string): Promise<void> {
  const bbox = parseBbox(bboxValue);
  const layers = parseLayers(args.layers);
  const retries = parseRetries(args.retries);
  const data = await fetchOsm(bbox, { layers, endpoint: args.endpoint, retries });
  writeJson(out, data);
  console.log(`Wrote ${out} (${data.features.length} features: ${formatCounts(data)})`);
}

async function runRouteFetch(routeValue: string, args: OsmCliArgs, out: string): Promise<void> {
  const relationId = Number(routeValue);
  if (!Number.isInteger(relationId) || relationId <= 0) {
    throw new Error(`Expected --route <relationId> to be a positive integer, got "${routeValue}"`);
  }
  const retries = parseRetries(args.retries);
  const route = await fetchOsmRoute(relationId, { endpoint: args.endpoint, retries });
  writeJson(out, route);
  console.log(`Wrote ${out} (${route.path.length} path points, ${route.stations.length} stations)`);
}

/**
 * CLI entry for `cli.ts osm ...`; prints clear errors and sets a non-zero exit code.
 *
 * @param argv Arguments after the `osm` subcommand.
 */
export async function runOsmCli(argv: string[]): Promise<void> {
  try {
    const args = parseOsmArgs(argv);
    const out = requireOut(args);
    if (args.route !== undefined) {
      await runRouteFetch(args.route, args, out);
      return;
    }
    if (args.bbox === undefined) {
      throw new Error(`Provide --bbox w,s,e,n or --route <relationId>\n${OSM_USAGE}`);
    }
    await runBasemapFetch(args.bbox, args, out);
  } catch (error) {
    console.error(`osm: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
