# OSM basemaps and routes

`@video/renderer` ships a fixed OSM layer taxonomy, built-in dark/light styles, and an
auto-fetching Overpass loader, so a new map video is one import and one line to draw it.
Fetched data is cached as JSON under `videos/<name>/src/data/` and gitignored; a fresh
clone fetches it automatically on first run.

## Auto-fetching cached data (recommended)

Use `loadOsmBasemap()` and `loadOsmRoute()` from `@video/renderer` (also re-exported from
`@video/renderer/osm`). They read the local cache file when present; when it is missing
they fetch from Overpass, write the cache, and continue — no manual setup step.

```ts
import { loadOsmBasemap, loadOsmRoute } from '@video/renderer';

const basemap = await loadOsmBasemap([127.05, 37.64, 127.14, 37.71], {
  cache: new URL('./data/basemap.json', import.meta.url), // Bun cache file
  url: '/src/data/basemap.json', // browser preview URL
  layers: ['green', 'water', 'building', 'road_major', 'road_minor', 'road_path'],
});

const route = await loadOsmRoute(2718884, {
  cache: new URL('./data/route-2718884.json', import.meta.url),
  url: '/src/data/route-2718884.json',
});
```

- **Bun hosts** (CLI, tests, `dev`, `build`): the cache path is a file path or `file:` URL.
  Missing caches are fetched from Overpass with retries and written as compact JSON.
  `refresh: true` refetches even when a cache exists; delete the file to refetch.
- **Browser preview**: the dev server and static build import every scene entry first, so
  the Bun host fetches missing caches before bundling; the browser loader then fetches the
  cached JSON from `url` (the dev server serves project files, and `build` copies
  `src/data/*.json` into `dist/src/data/`).
- **Offline / fetch failure**: throws a clear error naming the cache path and suggesting a
  network retry; an invalid cached JSON file reports the parse error and asks you to delete
  it.
- **Git**: `videos/*/src/data/*.json` is ignored. Commit the small loader/derivation
  modules (e.g. `basemap.ts`, `line4.ts`, `cache.ts`), not the fetched JSON.
- **CI**: CI fetches on demand (Overpass retries are built in) and caches
  `videos/*/src/data/*.json` in GitHub Actions keyed by the data spec files. If Overpass is
  unavailable on a cold cache, CI fails with the loader's clear error; this tradeoff keeps
  large generated data out of git.

## Fetch a basemap manually

From the repository root (or any directory, with the path adjusted):

```bash
bun packages/renderer/src/host/cli.ts osm \
  --bbox 127.05,37.64,127.14,37.71 \
  --out videos/<name>/src/data/basemap.json
```

`--bbox` is `west,south,east,north` in degrees. The command writes a compact GeoJSON
`FeatureCollection` whose features carry `properties.layer`; coordinates are rounded to
5 decimals. Options:

- `--layers green,water,building,road_major,road_minor,road_path,rail` — fetch only some
  layers.
- `--endpoint <url>` — use another Overpass interpreter (default
  `https://overpass-api.de/api/interpreter`).
- `--route <relationId>` — fetch a transit route instead of a basemap (see below).
- `--retries <n>` — retry transient Overpass failures (HTTP 429/502/503/504 and network
  errors) with exponential backoff (default 2 retries, 1s initial delay).

Overpass rate limits (HTTP 429) and timeouts (HTTP 502/503/504) are retried automatically;
when retries are exhausted, or for query errors, the command reports a clear message.
Pass `--endpoint <url>` to use another Overpass server.

### Layers

| Layer        | OSM tags                                                                                                      | Dark default                       | Light default (warm paper print)        |
| ------------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------- | --------------------------------------- |
| `green`      | `leisure=park/garden/nature_reserve`, `landuse=forest/grass/recreation_ground/meadow`, `natural=wood/scrub`   | fill `#13352d`                     | fill `#dbe7d5`                          |
| `water`      | `natural=water`, `waterway=riverbank`, `landuse=reservoir`, waterway lines (`river/stream/canal/drain/ditch`) | stroke `#2276a6`, 2.5px, alpha 0.9 | fill `#d8e4ec`, stroke `#a9c6d8`, 2.2px |
| `building`   | `building=*`                                                                                                  | fill `#1a3048`, alpha 0.8          | fill `#e6e3dc`                          |
| `road_major` | `highway=motorway/trunk/primary/secondary/tertiary` (+ `_link`)                                               | stroke `#5c7ea3`, 4.5px, alpha 0.9 | stroke `#ffffff`, 5px                   |
| `road_minor` | `highway=residential/unclassified/service/living_street`                                                      | stroke `#355170`, 2.2px, alpha 0.8 | stroke `#ffffff`, 2.2px, alpha 0.9      |
| `road_path`  | `highway=footway/path/cycleway/steps/track`                                                                   | stroke `#2a425c`, 1.2px, alpha 0.6 | stroke `#d8d3c8`, 1.2px, alpha 0.9      |
| `rail`       | `railway=rail/subway/light_rail/tram`                                                                         | stroke `#3f5f82`, 1.6px, alpha 0.7 | stroke `#b0aa9f`, 1.6px, alpha 0.9      |

Closed ways become `Polygon`, open ways become `LineString`, and multipolygon relations
become `Polygon`/`MultiPolygon` with holes.

## Draw a basemap

```ts
import { loadOsmBasemap, video } from '@video/renderer';

const basemap = await loadOsmBasemap([127.05, 37.64, 127.14, 37.71], {
  cache: new URL('./data/basemap.json', import.meta.url),
  url: '/src/data/basemap.json',
});

export default video({
  duration: 10,
  camera: [[0, [127.072, 37.662, 127.125, 37.683, 0.05]]],
  render: [
    (f) => {
      f.clear('#071324');
      f.osm(basemap); // dark palette by default
    },
  ],
});
```

`f.osm(data, options?)` accepts imported JSON directly (it validates GeoJSON and throws
a clear error on bad data, so no `as unknown as GeoJSON` cast is needed). Options:

- `variant: 'dark' | 'light'` — built-in palette (default `'dark'`).
- `layers: ['green', 'water', ...]` — draw only these layers.
- `styles: { road_major: { stroke: '#fff', lineWidth: 6 } }` — per-layer overrides merged
  over the palette.
- `camera` — optional camera override.

`f.geo` remains the low-level escape hatch for arbitrary GeoJSON; `asGeoJSON(data)`
validates imported JSON when you need a typed `GeoJSON` value. GeoJSON `Point` features
use the `radius` style option in screen pixels (`f.geo(points, { radius: 8 })`).

## Draw points

```ts
const stations = [
  [127.07844, 37.66958],
  [127.11695, 37.66809],
];

f.points(stations, {
  radius: 6,
  color: '#00A4E3',
  stroke: '#eaf4ff',
  lineWidth: 2,
  alpha: 1,
  labels: ['Buramsan', 'ByeollaeByeolgaram'],
});
```

`f.points(locations, options?)` draws `[lon, lat]` points as screen-constant circles and
returns their screen positions. Options: `radius`/`size`, `color`/`fill`, `stroke`,
`lineWidth`/`width`, `alpha`, `labels`, `labelOffset`, `labelStyle`, `camera`.

## Fetch a transit route

```ts
import { loadOsmRoute } from '@video/renderer';

const line4 = await loadOsmRoute(2718884, {
  cache: new URL('./data/route-2718884.json', import.meta.url),
  url: '/src/data/route-2718884.json',
});
```

Or fetch manually with the CLI:

```bash
bun packages/renderer/src/host/cli.ts osm \
  --route 2718884 \
  --out videos/<name>/src/data/line4.json
```

Route relations have a direction: 2718884 runs Buramsan → Oido, while 4744311 runs Oido →
Buramsan. The route JSON has the shape:

```ts
interface OsmRoute {
  name: string;
  ref: string;
  colour?: string; // OSM colour tag, e.g. "#009BCE" (may differ from official branding)
  path: [lon: number, lat: number][]; // ordered along the relation's ways
  stations: { name: string; location: [lon, lat]; code?: string }[];
}
```

OSM's `colour` tag is community-maintained and may differ from official branding (Line 4:
OSM `#009BCE` vs official `#00A4E3`), so treat it as a starting point and verify hero lines
against official sources.

Use `routeSegment` to animate only part of a line, then draw it with the transit helpers:

```ts
import { routeSegment } from '@video/renderer/osm';

import line4 from './data/line4.json';

const segment = routeSegment(line4, '409', '408');

f.arrival(segment.path, {
  start: 'trainApproach',
  duration: 6,
  label: segment.stations[segment.stations.length - 1]!.name,
  track: { width: 14, color: line4.colour },
});
f.points(
  segment.stations.map((station) => station.location),
  { radius: 5, labels: segment.stations.map((station) => station.name) },
);
```

Pass `track: false` to `f.arrival` to draw only the station and train, e.g. when the whole
line is highlighted separately with `f.track(fullRoute.path, { color, width: 14 })`.

For a flat print-style transit map, pass `casing: true` (or `{ color, width }`) to
`f.track` to draw a wider underlay stroke beneath the line, and use the station/pin style
options instead of glows: `f.station(location, label, { fill, dotColor, ringWidth,
codeStyle })` and `f.pin(location, { color, ring, ringWidth, glow: false, shadow })`.
`f.osm(data, { variant: 'light' })` pairs with a warm paper `theme.background` such as
`#f4f2ec`.

## Programmatic API

Browser-safe helpers exported from `@video/renderer` (and `@video/renderer/osm`):

- `loadOsmBasemap(bbox, { cache, url?, layers?, refresh?, endpoint?, timeoutMs?, retries?,
retryDelayMs?, fetchImpl?, sleepImpl? })` → cached `FeatureCollection`
- `loadOsmRoute(relationId, { cache, url?, refresh?, ...overpass })` → cached `OsmRoute`
- `OSM_LAYERS`, `OSM_STYLES`, `asGeoJSON`, `drawOsm`, `drawPoints` — drawing helpers.

Host helpers from `@video/renderer/osm`:

- `fetchOsm(bbox, { endpoint?, layers?, timeoutMs?, retries?, retryDelayMs? })` →
  `FeatureCollection`
- `fetchOsmRoute(relationId, { endpoint?, timeoutMs?, retries?, retryDelayMs? })` → `OsmRoute`
- `routeSegment(route, from, to)` → `{ path, stations }` sliced between two stations (codes
  or names), inclusive, always running from `from` to `to`
- `overpassToGeoJSON(response, { layers? })`, `parseOsmRoute(response, relationId?)`,
  `classifyOsmTags(tags)`, `buildOsmQuery(bbox, layers?)`, `buildRouteQuery(id)`,
  `parseBbox(value)` — pure functions used by the CLI and unit tests (no network).
