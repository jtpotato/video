# OSM basemaps and routes

Drawing stays in `@video/renderer` (fixed OSM layer taxonomy and built-in dark/light styles);
network fetching and caching live in `@video/data`, so a new map video is two imports and
one line to draw. Fetched data is cached as JSON under `videos/<name>/src/data/` and
gitignored; a fresh clone fetches it automatically on first run.

## Package split

- **`@video/renderer`** draws: `f.osm`, `f.points`, `OSM_LAYERS`, `OSM_STYLES`,
  `asGeoJSON`. It never imports `@video/data`.
- **`@video/data`** fetches and prepares data in renderer-compatible shapes (GeoJSON
  FeatureCollection, lon/lat paths, world-atlas maps). It depends on `@video/renderer`
  only for shared types and the OSM layer taxonomy.
- New data sources (geology/DEM, flight tracks) live in `packages/data/src/` with the same
  cached loader in `packages/data/src/cache.ts`, a fetch/prepare function returning
  renderer-compatible values, and the same disk/HTTP cache semantics.
- Every cached loader returns its data with an `attribution` list (`Attribution` = `{ text,
url?, licence? }`) crediting the upstream source; see
  [docs/geology-terrain.md](geology-terrain.md) for the geology and terrain loaders.

## Auto-fetching cached data (recommended)

Use `loadOsmBasemap()` and `loadOsmRoute()` from `@video/data` (also available from
`@video/data/osm`). They read the local cache file when present; when it is missing
they fetch from Overpass, write the cache, and continue — no manual setup step.

```ts
import { loadOsmBasemap, loadOsmRoute } from '@video/data';

const basemap = await loadOsmBasemap([127.05, 37.64, 127.14, 37.71], {
  cache: new URL('./data/basemap.json', import.meta.url), // Bun cache file
  url: '/src/data/basemap.json', // browser preview URL
  layers: ['green', 'water', 'building', 'road_major', 'road_minor', 'road_path'],
  simplify: true, // drop sub-pixel detail for drawing (keep off when solving paths)
});

const route = await loadOsmRoute(2718884, {
  cache: new URL('./data/route-2718884.json', import.meta.url),
  url: '/src/data/route-2718884.json',
});

basemap.attribution; // [{ text: '© OpenStreetMap contributors', url, licence: 'ODbL 1.0' }]
route.attribution; // OSM_ATTRIBUTION
```

- **Simplifying**: `simplify: true` runs `simplifyBasemap()` (Douglas–Peucker with small
  building polygons dropped) on the loaded data, without changing the cached JSON. Use it
  for basemaps that are only drawn; leave it off when `walkPath` solves routes over the
  same data, since heavy simplification can disconnect paths.
- **Bun hosts** (CLI, tests, `dev`, `build`): the cache path is a file path or `file:` URL.
  Missing caches are fetched from Overpass with retries and written as compact JSON.
  Cached basemaps store an `osmSpec` fingerprint of the requested layers and query
  definitions; when the taxonomy or queries change, the stale cache is refetched
  automatically. `refresh: true` refetches even when a cache exists; delete the file to refetch.
- **Browser preview**: the dev server and static build import every scene entry first, so
  the Bun host fetches missing caches before bundling; the browser loader then fetches the
  cached JSON from `url` (the dev server serves project files, and `build` copies
  `src/data/*.json` into `dist/src/data/`). A cached file that fails its loader's
  `validate` check (e.g. a pre-ocean basemap without the current `osmSpec`) makes the
  browser POST the same URL; the dev server re-runs the scene loaders in a fresh Bun
  process, refetches the stale cache, and returns the regenerated JSON, so stale caches
  heal without deleting files or restarting. Static hosts without the POST endpoint fall
  back to the stale cache with a warning.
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
bun packages/data/src/host/cli.ts osm \
  --bbox 127.05,37.64,127.14,37.71 \
  --out videos/<name>/src/data/basemap.json
```

After `bun install`, the CLI is also available as `video-data osm ...` (or
`bunx video-data osm ...`).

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
| `ocean`      | `natural=coastline` ways assembled into ocean polygons (see below)                                            | fill `#10263a`                     | fill `#d8e4ec`                          |
| `green`      | `leisure=park/garden/nature_reserve`, `landuse=forest/grass/recreation_ground/meadow`, `natural=wood/scrub`   | fill `#13352d`                     | fill `#dbe7d5`                          |
| `water`      | `natural=water`, `waterway=riverbank`, `landuse=reservoir`, waterway lines (`river/stream/canal/drain/ditch`) | stroke `#2276a6`, 2.5px, alpha 0.9 | fill `#d8e4ec`, stroke `#a9c6d8`, 2.2px |
| `building`   | `building=*`                                                                                                  | fill `#1a3048`, alpha 0.8          | fill `#e6e3dc`                          |
| `road_major` | `highway=motorway/trunk/primary/secondary/tertiary` (+ `_link`)                                               | stroke `#5c7ea3`, 4.5px, alpha 0.9 | stroke `#ffffff`, 5px                   |
| `road_minor` | `highway=residential/unclassified/service/living_street`                                                      | stroke `#355170`, 2.2px, alpha 0.8 | stroke `#ffffff`, 2.2px, alpha 0.9      |
| `road_path`  | `highway=footway/path/cycleway/steps/track`                                                                   | stroke `#2a425c`, 1.2px, alpha 0.6 | stroke `#d8d3c8`, 1.2px, alpha 0.9      |
| `rail`       | `railway=rail/subway/light_rail/tram`                                                                         | stroke `#3f5f82`, 1.6px, alpha 0.7 | stroke `#b0aa9f`, 1.6px, alpha 0.9      |

Closed ways become `Polygon`, open ways become `LineString`, and multipolygon relations
become `Polygon`/`MultiPolygon` with holes.

The sea is not mapped as polygons in OSM, so the `ocean` layer fetches `natural=coastline`
ways (with a 25% bbox margin so runs reach past the edges), stitches them into chains by
shared endpoints, clips them to the bbox, and closes each chain along the bbox boundary on
the sea side (OSM coastlines keep land on the left, water on the right). Closed coastline
rings become island holes in the enclosing ocean polygon. The resulting single `ocean`
feature is the first feature in the collection, so it draws under land, buildings, and
roads. `assembleOceanGeometry(ways, bbox)` exposes the pure assembly step.

## Draw a basemap

```ts
import { loadOsmBasemap } from '@video/data';
import { video } from '@video/renderer';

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

For the common case, pass the basemap to `basemapLayer()` instead of clearing and drawing
by hand — it clears to `theme.background` (or a custom `clear` color, or `false` to keep
what is already drawn) and takes a per-frame `alpha` or function for fades:

```ts
import { basemapLayer, video } from '@video/renderer';

export default video({
  duration: 10,
  render: [basemapLayer(basemap, { variant: 'light', alpha: 1 })],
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
import { loadOsmRoute } from '@video/data';

const line4 = await loadOsmRoute(2718884, {
  cache: new URL('./data/route-2718884.json', import.meta.url),
});
```

Or fetch manually with the CLI:

```bash
bun packages/data/src/host/cli.ts osm \
  --route 2718884 \
  --out videos/<name>/src/data/line4.json
```

### Finding a route relation

When you don't know the relation id yet, search live Overpass by name, ref, or operator
within a bbox:

```ts
import { loadOsmRoute, searchOsmRoutes } from '@video/data';

const matches = await searchOsmRoutes({
  bbox: [126.9, 35.0, 129.1, 37.6],
  query: '경부선',
});

const ktx = await loadOsmRoute(matches[0]!.id, {
  cache: new URL('./data/ktx-route.json', import.meta.url),
});
```

Matches look like `{ id, name?, ref?, route, operator?, colour? }`, sorted by name (up to
`limit`, default 10). The search checks `train`, `subway`, `light_rail`, `tram`, and
`bus` by default; narrow it with `routes`. The search itself is a live Overpass query
(no cache); once you have the id, the cached `loadOsmRoute()` keeps the scene working
offline.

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
import { routeSegment } from '@video/data';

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

Look up station locations and snap named stops onto the route path:

```ts
import { routeStation } from '@video/data';
import { routeStops } from '@video/renderer';

const origin = routeStation(line4, '409'); // by station name or code
const stops = routeStops(segment.path, {
  start: { at: origin },
  end: { at: routeStation(line4, '408') },
});
stops.end.location; // the snapped [lon, lat] on the path
stops.end.fraction; // 0..1 distance along the path, ready for `via` and camera framing
```

`routeStation(route, name)` throws `Station "<name>" not found on route "<route>"` when
the name/code doesn't match a station.

Pass `track: false` to `f.arrival` to draw only the station and train, e.g. when the whole
line is highlighted separately with `f.track(fullRoute.path, { color, width: 14 })`.

For a flat print-style transit map, pass `casing: true` (or `{ color, width }`) to
`f.track` to draw a wider underlay stroke beneath the line, and use the station/pin style
options instead of glows: `f.station(location, label, { fill, dotColor, ringWidth,
codeStyle })` and `f.pin(location, { color, ring, ringWidth, glow: false, shadow })`.
`f.osm(data, { variant: 'light' })` pairs with a warm paper `theme.background` such as
`#f4f2ec`.

## World maps

`@video/data` also decodes the bundled `world-atlas` Natural Earth TopoJSON into
renderer-compatible GeoJSON (no network access):

```ts
import { loadWorldMap } from '@video/data';
import { video } from '@video/renderer';

const { countries, borders, land } = await loadWorldMap({ resolution: '110m' });

export default video({
  duration: 8,
  render: (f) => {
    f.clear(f.theme.water);
    f.geo(land, { fill: f.theme.land });
    f.geo(countries, { fill: f.theme.land, stroke: f.theme.border, width: 1.2 });
    f.geo(borders, { stroke: f.theme.border, width: 1.4, alpha: 0.8 });
  },
});
```

`countries` feature ids are ISO numeric codes; `resolution` accepts `'110m'` (default) or
`'50m'`.

## Programmatic API

Browser-safe data helpers exported from `@video/data` (and `@video/data/osm`):

- `loadOsmBasemap(bbox, { cache, url?, layers?, simplify?, refresh?, endpoint?, timeoutMs?,
retries?, retryDelayMs?, fetchImpl?, sleepImpl? })` → cached `FeatureCollection` +
  `attribution` (`simplify: true` applies `simplifyBasemap()` to the returned data)
- `loadOsmRoute(relationId, { cache, url?, refresh?, ...overpass })` → cached `OsmRoute` +
  `attribution`
- `loadGeology(bbox, { cache, url?, refresh?, simplifyMetres?, endpoint?, fetchImpl? })` →
  cached `{ lithology, faults }` + KIGAM `attribution`; `summarizeUnits(lithology)` →
  legend, `GRANITE_UNIT_CODES` / `isGraniteUnit(code)`
- `loadTerrain(bbox, { cache, url?, refresh?, zoom?, size?, cols?, rows?, tileUrl?,
fetchImpl? })` → cached `TerrainGrid` + terrain `attribution`; `sampleTerrain(grid, lon,
lat)` → metres
- `fetchOsm(bbox, { endpoint?, layers?, timeoutMs?, retries?, retryDelayMs? })` →
  `FeatureCollection`
- `fetchOsmRoute(relationId, { endpoint?, timeoutMs?, retries?, retryDelayMs? })` → `OsmRoute`
- `routeSegment(route, from, to)` → `{ path, stations }` sliced between two stations (codes
  or names), inclusive, always running from `from` to `to`
- `routeStation(route, name)` → `[lon, lat]` of a station matched by name or code (throws
  when missing)
- `overpassToGeoJSON(response, { layers?, bbox? })`, `assembleOceanGeometry(ways, bbox)`,
  `osmBasemapSpec(layers?)`, `parseOsmRoute(response, relationId?)`, `classifyOsmTags(tags)`,
  `buildOsmQuery(bbox, layers?)`, `buildRouteQuery(id)`, `parseBbox(value)` — pure
  functions used by the CLI and unit tests (no network)
- `loadWorldMap({ resolution? })` → `{ countries, borders, land }` + Natural Earth
  `attribution`
- `OSM_ATTRIBUTION`, `NATURAL_EARTH_ATTRIBUTION`, `KIGAM_ATTRIBUTION`, `TERRAIN_ATTRIBUTION`
  — shared credit constants; `Attribution` / `WithAttribution<T>` types
- `loadCachedJson(kind, options, fetchFresh)` — shared JSON cache for new data sources.

Drawing helpers exported from `@video/renderer`:

- `OSM_LAYERS`, `OSM_STYLES`, `asGeoJSON`, `drawOsm`, `drawPoints`, `simplifyBasemap`.
- Scene layers: `basemapLayer` (clear + draw a basemap, optional `alpha`), `worldLayer`
  (world backdrop), `transitLine` (track + station badges), `routeStops`
  (snap named stops onto a path), `cameraForSpan` / `visibleLonSpan`.
