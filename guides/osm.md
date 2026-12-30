<!-- @layout OSM basemaps, routes, caching, and layer reference -->

# OSM basemaps and routes

Drawing stays in `@video/renderer` (fixed OSM layer taxonomy and built-in dark/light
styles); network fetching and caching live in `@video/data`. A new map video is two
imports and one line to draw. Fetched data is cached as JSON under
`videos/<name>/src/data/` and gitignored; a fresh clone fetches it automatically on
first run.

## Package split

- **`@video/renderer`** draws: `f.osm`, `basemapLayer`, `worldLayer`, `f.points`,
  `OSM_LAYERS`, `OSM_STYLES`, `asGeoJSON`, and the map layers. It never imports
  `@video/data`.
- **`@video/data`** fetches and prepares data in renderer-compatible shapes (GeoJSON
  FeatureCollection, lon/lat paths, world-atlas maps). It depends on `@video/renderer`
  only for shared types and the OSM layer taxonomy.
- New data sources (geology/DEM, flight tracks) live in `packages/data/src/` with the
  same cached loader in `packages/data/src/cache.ts`, a fetch/prepare function
  returning renderer-compatible values, and the same disk/HTTP cache semantics.
- Every cached loader returns its data with an `attribution` list (`Attribution` =
  `{ text, url?, licence? }`) crediting the upstream source. Data drawn through
  `basemapLayer()`, `worldLayer()`, `transitLine()`, `journeyLayer()`,
  `createBakedBasemap()`, `f.osm()`, `f.geo()`, and `f.points()` is credited
  automatically; see [geology-terrain.md](geology-terrain.md) for the geology and
  terrain loaders.

## Auto-fetching cached data (recommended)

Use loader modules under `src/data/` that export lazy functions, then resolve them
through `defineScene()`. Importing the scene module must never fetch or await data.

`src/data/basemap.ts`:

```ts
import {
  type BBox,
  dataFile,
  type GeoJSONFeatureCollection,
  loadOsmBasemap,
  type OsmLayer,
  type WithAttribution,
} from '@video/data';

const BBOX: BBox = [127.05, 37.64, 127.14, 37.71];
const LAYERS: readonly OsmLayer[] = [
  'ocean',
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
];

export type BasemapData = WithAttribution<GeoJSONFeatureCollection>;

export const loadBasemap = (): Promise<BasemapData> =>
  loadOsmBasemap(BBOX, {
    cache: dataFile('basemap.json', import.meta.url),
    layers: LAYERS,
    simplify: true,
  });
```

`src/data/line.ts`:

```ts
import { dataDir, dataFile, loadOsmRoute, loadOsmRoutes, routeSegment } from '@video/data';

export const loadLine4 = () =>
  loadOsmRoute(2718884, { cache: dataFile('route-2718884.json', import.meta.url) });

// Batch loader: reuses src/data/route-<id>.json for every named relation.
export const loadLine4Pair = () =>
  loadOsmRoutes(
    { jinjeopToSadang: 13938877, buramsanToOido: 2718884 },
    { dir: dataDir(import.meta.url) },
  );
```

Use it in a scene definition:

```ts
import { basemapLayer, defineScene, timeline, video } from '@video/renderer';

import { loadBasemap } from './data/basemap.ts';

const cues = timeline({ arrive: 6.4 });

export default defineScene({
  name: 'arrival',
  data: { basemap: loadBasemap },
  build: ({ basemap }) =>
    video({
      name: 'arrival',
      duration: cues.end(0.8),
      markers: cues,
      render: [basemapLayer(basemap)],
    }),
});
```

- **Cache paths**: `dataFile(name, import.meta.url)` resolves `src/data/<name>` from
  any module under the project's `src/` tree; `dataDir(import.meta.url)` returns the
  `src/data/` URL for batch loaders (`loadOsmBasemaps`, `loadOsmRoutes`). `loadOsmRoute`
  with `dir` defaults to `route-<relationId>.json`. `url` is only needed for a custom
  browser location; caches under `src/data/` are served at `/src/data/<file>`.
- **No top-level `await`**: keep loaders as functions. `resolveScene()` (and host
  `importSceneEntry()`/`prefetchScenes()`) runs them at resolve time; tests can
  override `data` with fixtures.
- **Simplifying**: `simplify: true` (or `{ tolerance, minBuildingSize }`) runs
  `simplifyBasemap()` (Douglas–Peucker with small building polygons dropped) on the
  loaded data. By default this happens in memory and does not change the cached JSON;
  pass `persistSimplify: true` to write simplified geometry into the cache. Cache
  metadata records persisted simplification so a later unsimplified request refetches
  the raw data. Use it for basemaps that are only drawn; leave it off when
  `walkPath()` solves routes over the same data, since heavy simplification can
  disconnect paths. `precision` (0–10, default 5, 0 disables) rounds coordinates
  written to new caches.
- **Cache metadata**: new cache files wrap their payload in
  `{ cache: { format: 'video-data-cache', version: 1, kind, params }, data }` where
  `params` identify the request — basemap bbox, layers, spec, precision, and persisted
  simplify; route `relationId` and parser spec; geology bbox, simplify tolerance,
  endpoint, and spec; terrain bbox, zoom, size, tile URL, and explicit cols/rows. A
  mismatch triggers a refetch in Bun (or a stale refresh in the browser) and the
  warning names the changed parameter. Legacy files without metadata are accepted
  after structural validation with a one-time warning, so existing local caches keep
  working (legacy basemaps still require their `osmSpec` fingerprint to match).
  Resolved loads are memoized per kind, cache location, URL, and params; `refresh:
true` bypasses the memo, refetches, and rewrites the cache, and `clearCacheMemo()`
  clears the memo and one-time legacy warnings.
- **Bun hosts** (CLI, tests, `dev`, `build`): the cache path is a file path or `file:`
  URL. Missing caches are fetched from Overpass with retries and written as compact
  JSON. `refresh: true` refetches even when a cache exists; delete the file to refetch.
- **Browser preview**: the dev server and static build resolve scene entries through
  `defineScene()` in Bun, so missing caches are fetched before bundling; the browser
  loader then fetches the cached JSON from the `/src/data/` URL (the dev server serves
  project files, and `build` copies `src/data/*.json` into `dist/src/data/`). A cached
  file that fails metadata or structural validation makes the browser POST the same
  URL; the dev server re-runs the scene loaders in a fresh Bun process, refetches the
  stale cache, and returns the regenerated JSON, so stale caches heal without deleting
  files or restarting. Static hosts without the POST endpoint fall back to the stale
  cache with a warning.
- **Offline / fetch failure**: throws a clear error naming the cache path and
  suggesting a network retry; an invalid cached JSON file reports the parse error and
  asks you to delete it. When a stale cache exists, a failed refetch warns (naming the
  mismatch if any) and falls back to the cached data.
- **Git**: `videos/*/src/data/*.json` is ignored. Commit the small loader/derivation
  modules (e.g. `basemap.ts`, `line4.ts`, `cache.ts`), not the fetched JSON.
- **CI**: the GitHub tier (`ci:github`) runs scene fixture tests without caches or
  network; data-backed integration tests skip cleanly when caches are absent
  (`hasVideoCaches()`). Fetch caches locally with `bun run verify <project>` or the
  CLI.

## Fetch a basemap manually

From the repository root (or any directory, with the path adjusted):

```bash
bun packages/data/src/host/cli.ts osm \
  --bbox 127.05,37.64,127.14,37.71 \
  --out videos/<name>/src/data/basemap.json
```

After `bun install`, the CLI is also available as `video-data osm ...` (or
`bunx video-data osm ...`).

`--bbox` is `west,south,east,north` in degrees (a `BBox`/`GeoBounds` tuple or object
is also accepted by the loaders). The command writes a compact GeoJSON
`FeatureCollection` whose features carry `properties.layer`; coordinates are rounded
to 5 decimals. CLI output is the legacy raw format (no metadata envelope), which the
cached loaders accept with a one-time warning; wrap output with
`createCacheEnvelope(kind, params, data)` when writing metadata-aware caches directly.
Options:

- `--layers green,water,building,road_major,road_minor,road_path,rail` — fetch only
  some layers.
- `--endpoint <url>` — use another Overpass interpreter (default
  `https://overpass-api.de/api/interpreter`).
- `--route <relationId>` — fetch a transit route instead of a basemap (see below).
- `--retries <n>` — retry transient Overpass failures (HTTP 429/502/503/504 and
  network errors) with exponential backoff (default 2 retries, 1s initial delay).

Overpass rate limits (HTTP 429) and timeouts (HTTP 502/503/504) are retried
automatically; when retries are exhausted, or for query errors, the command reports a
clear message. Pass `--endpoint <url>` to use another Overpass server.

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

Closed ways become `Polygon`, open ways become `LineString`, and multipolygon
relations become `Polygon`/`MultiPolygon` with holes.

The sea is not mapped as polygons in OSM, so the `ocean` layer fetches
`natural=coastline` ways (with a 25% bbox margin so runs reach past the edges),
stitches them into chains by shared endpoints, clips them to the bbox, and closes each
chain along the bbox boundary on the sea side (OSM coastlines keep land on the left,
water on the right). Closed coastline rings become island holes in the enclosing ocean
polygon. The resulting single `ocean` feature is the first feature in the collection,
so it draws under land, buildings, and roads. `assembleOceanGeometry(ways, bbox)`
exposes the pure assembly step.

## Draw a basemap

For the common case, pass the basemap to `basemapLayer()`. It **never clears the
canvas**: `renderFrame()` clears to `theme.background` once per frame. Add an explicit
clear layer when you want a water/paper backdrop behind the map:

```ts
import { basemapLayer, video } from '@video/renderer';

export default video({
  duration: 10,
  camera: [[0, [127.072, 37.662, 127.125, 37.683, 0.05]]],
  render: [
    (f) => f.clear(f.theme.water), // optional backdrop; basemapLayer does not clear
    basemapLayer(basemap),
  ],
});
```

`basemapLayer(data, options?)` accepts a FeatureCollection or a per-frame resolver
`(frame) => FeatureCollection | undefined`, an `alpha` number or function, an
`attribution` extra, and the OSM drawing options below. It credits attributed data
automatically and exposes `.sources` for diagnostics. The palette is theme-driven:
with no explicit `variant`, `basemapLayer()`/`f.osm()` use `frame.theme.mapVariant`
and merge `frame.theme.mapStyles` under `options.styles`. `printMapKit().theme` and
`printMapKit().basemapOptions` provide the light print palette; pass
`basemapLayer(basemap)` with that theme rather than repeating `variant: 'light'`.

`f.osm(data, options?)` is the low-level draw primitive for custom per-frame drawing
(it validates GeoJSON and throws a clear error on bad data, so no
`as unknown as GeoJSON` cast is needed). Options:

- `variant: 'dark' | 'light'` — built-in palette; omit to use the theme palette
  (`theme.mapVariant` + `theme.mapStyles`). Passing an explicit variant opts out of
  theme map styles.
- `layers: ['green', 'water', ...]` — draw only these layers.
- `styles: { road_major: { stroke: '#fff', lineWidth: 6 } }` — per-layer overrides
  merged over theme styles/palette.
- `camera` — optional camera override; `alpha` — opacity multiplier; `cull`,
  `cullMargin`, and `lod` — viewport culling and zoom-aware LOD controls.

`f.geo` remains the low-level escape hatch for arbitrary GeoJSON; `asGeoJSON(data)`
validates imported JSON when you need a typed `GeoJSON` value. GeoJSON `Point`
features use the `radius` style option in screen pixels (`f.geo(points, { radius: 8 })`).

## Bake a basemap to a raster

For scenes that pan or zoom a dense basemap every frame, bake it once into an
offscreen canvas and draw the raster in world space. The recommended path is the
callable `createBakedBasemap()` with built-in live fallback and credits:

```ts
import { createBakedBasemap, printMapKit, video } from '@video/renderer';

const { theme, basemapOptions } = printMapKit();

const city = createBakedBasemap([127.05, 37.64, 127.14, 37.71], basemap, {
  ...basemapOptions, // { variant: 'light', styles } matching the theme
  span: 0.32, // visible longitude span, or [lonSpan, latSpan]
  viewport: { width: 1920, height: 1080 },
  oversample: 2, // raster pixels per screen pixel at targetZoom (default 2)
});

export default video({
  duration: 10,
  theme,
  render: [city], // callable Draw: city(f) or city.draw(f)
});
```

- `createBakedBasemap()` bakes on the first `get()`/`draw()`/call and memoizes the
  raster. `fallback` defaults to `true`: when the host has no offscreen canvas it
  draws live with `f.osm()` using the same resolved palette/styles/options, so the
  same code works in mock-context tests. `missingPlatform` controls the warning:
  `'warn'` (default), `'silent'`, or `'throw'`.
- It credits `data` + `options.attribution` on draw and exposes `.sources`; no manual
  attribution list is needed.
- `bakeOsmBasemap(bbox, data, options)` is the low-level pure export behind it and
  returns `undefined` when the host cannot create an offscreen canvas
  (`registerCanvasPlatform()` in headless hosts). `span` derives `targetZoom` and,
  when `width` is omitted, the raster width; explicit `width`/`targetZoom` still
  work. `f.worldImage(baked.image, baked.at, baked.size)` draws the raster;
  `f.worldRect(bounds, style?)` draws geographic bounds (e.g. a paper underlay).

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

`f.points(locations, options?)` draws `[lon, lat]` points as screen-constant circles
and returns their screen positions. Options: `radius`/`size`, `color`/`fill`,
`stroke`, `lineWidth`/`width`, `alpha`, `labels`, `labelOffset` (screen pixels,
default `[0, -(radius + 14)]`), `labelStyle`, `camera`. Tagged `locations` arrays
credit automatically.

## Fetch a transit route

```ts
import { dataFile, loadOsmRoute } from '@video/data';

export const loadLine4 = () =>
  loadOsmRoute(2718884, {
    cache: dataFile('route-2718884.json', import.meta.url),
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
import { dataFile, loadOsmRoute, searchOsmRoutes } from '@video/data';

export async function findKtxRoute() {
  const matches = await searchOsmRoutes({
    bbox: [126.9, 35.0, 129.1, 37.6],
    query: '경부선',
  });
  return loadOsmRoute(matches[0]!.id, {
    cache: dataFile('ktx-route.json', import.meta.url),
  });
}
```

Matches look like `{ id, name?, ref?, route, operator?, colour? }`, sorted by name (up
to `limit`, default 10). The search checks `train`, `subway`, `light_rail`, `tram`, and
`bus` by default; narrow it with `routes`. The search itself is a live Overpass query
(no cache); once you have the id, the cached `loadOsmRoute()` keeps the scene working
offline.

## Route helpers

Route relations have a direction: 2718884 runs Buramsan → Oido, while 4744311 runs
Oido → Buramsan. The route JSON has the shape:

```ts
interface OsmRoute {
  name: string;
  ref: string;
  colour?: string; // OSM colour tag, e.g. "#009BCE" (may differ from official branding)
  path: [lon: number, lat: number][]; // ordered along the relation's ways
  stations: { name: string; location: [lon, lat]; code?: string }[];
}
```

OSM's `colour` tag is community-maintained and may differ from official branding (Line
4: OSM `#009BCE` vs official `#00A4E3`), so treat it as a starting point and verify
hero lines against official sources.

Station names come from the first non-empty tag among `name`, `name:ko`, `name:en`,
`official_name`, `local_name`, `short_name`, `alt_name`, ref tags (`ref`, `local_ref`,
`int_ref`, `nat_ref`, `reg_ref`), other localized name tags, and member tags (node
tags preferred), so empty `name` values fall through to localized names or refs.
Legacy cached route JSON keeps its old names until refetched or refreshed.

`routeSegment(route, from, to)` slices a route between two stations (codes or names,
inclusive, always running from `from` to `to`) and returns `{ path, stations }`; its
`path` carries the route's attribution non-enumerably. `joinRoutes(segments,
{ toleranceDeg? })` concatenates route segments (default gap tolerance `1e-4` ≈ 11 m)
and preserves the joined path's credits. Draw the result with `transitLine()`:

```ts
import { routeSegment, routeStation, routeStops } from '@video/data';
import { transitLine } from '@video/renderer';

const segment = routeSegment(line4, '409', '408');
const origin = routeStation(line4, '409'); // by station name or code

const lineLayer = transitLine({
  points: segment.path,
  color: line4.colour,
  stations: [
    { at: origin, label: 'Buramsan', code: '409' },
    { at: routeStation(line4, '408'), label: 'ByeollaeByeolgaram', code: '408' },
  ],
});
```

`routeStops(route, specs)` in `@video/data` is route-aware: each stop can name a
`station` on the route (with optional `fallback: 'first' | 'last'`) or give an explicit
`at`, and extra fields (`label`, `korean`, `latin`, ...) are preserved alongside
`at`, `location`, and `fraction`:

```ts
const stops = routeStops(line4, {
  start: { station: '409', label: 'Buramsan' },
  end: { station: '408', label: 'ByeollaeByeolgaram' },
});
stops.end.location; // nearest point on the route path, [lon, lat]
stops.end.fraction; // 0..1 distance along the path, for via stops and camera framing
```

`routeStops(path, stops)` also accepts a plain lon/lat path (same snapping behavior as
the renderer's path-only `routeStops()`). Stops snap perpendicularly onto the nearest
point of the path polyline in projected world space, not just vertices. The renderer
still exports its path-only `routeStops()` for renderer-only consumers and tests;
scene data modules should import the route-aware version from `@video/data`.

`routeStation(route, name)` throws `Station "<name>" not found on route "<route>"`
(with the available stations) when the name/code doesn't match a station.

For a flat print-style transit map, `transitLine()` draws the casing by default
(`casing: false` skips it; `{ color, width }` customizes it) and uses
`printStationStyle` by default; override with `stationStyle` or per-station fields.
`f.track()`/`f.station()` remain available as low-level primitives for custom drawing.
Use `f.osm(data, { variant: 'light' })` or the print theme with `basemapLayer()` for
the warm paper look.

## World maps

`@video/data` also decodes the bundled `world-atlas` Natural Earth TopoJSON into
renderer-compatible GeoJSON (no network access):

```ts
import { loadWorldMap } from '@video/data';
import { defineScene, video, worldLayer } from '@video/renderer';

export default defineScene({
  name: 'world',
  data: { world: () => loadWorldMap({ resolution: '110m' }) },
  build: ({ world }) =>
    video({
      duration: 8,
      render: [(f) => f.clear(f.theme.water), worldLayer(world)],
    }),
});
```

`worldLayer(world)` **never clears**; add `(f) => f.clear(color)` as an earlier layer
for a background. It draws the graticule (default `{ step: 10, alpha: 0.55, labels:
true }`; pass `grid: { labels: false }` to hide the coordinate labels while keeping
the grid lines, or `grid: false` to skip the grid), fills `world.land` when present
(skipping the default country fill so coastlines come from one source; otherwise fills
`countries`), and strokes shared `borders` once, so borders never double-stroke.
Override `land`, `countries`, or `borders` with a style object, a per-frame style
function, or `false` to skip; `alpha` is also configurable. Tagged `world` data
credits automatically and `.sources` is exposed.

`countries` feature ids are ISO numeric codes; `resolution` accepts `'110m'` (default)
or `'50m'`. For a custom look, use `f.geo` with the same single-stroke rule: fill
`land` (or `countries`) and stroke `borders` once instead of outlining every country.

## Programmatic API

Browser-safe data helpers exported from `@video/data` (and `@video/data/osm`):

- `dataFile(name, metaUrl)` / `dataDir(metaUrl)` — resolve `src/data/` cache paths
  from a module URL (throws for paths outside `src/data/`).
- `loadOsmBasemap(bbox, { cache?, dir?, url?, layers?, simplify?, persistSimplify?,
precision?, refresh?, params?, validate?, validateLegacy?, label?, endpoint?,
timeoutMs?, retries?, retryDelayMs?, fetchImpl?, sleepImpl? })` → cached
  `FeatureCollection` + `attribution`. `bbox` is a `BBox`/`GeoBounds`.
- `loadOsmBasemaps(requests, { dir, refresh?, ...overpass })` — sequential named
  basemap loads (`request.file` or `<name>.json` under `dir`).
- `loadOsmRoute(relationId, { cache?, dir?, url?, refresh?, ...overpass })` → cached
  `OsmRoute` + `attribution` (metadata stores `relationId` and parser spec; station
  names fall back through localized name/ref tags).
- `loadOsmRoutes(relations, { dir, refresh?, ...overpass })` — named route loads
  (`route-<id>.json` under `dir`).
- `searchOsmRoutes({ bbox, query, routes?, limit?, ...overpass })` → live Overpass
  route matches.
- `routeStation(route, name)`, `routeSegment(route, from, to)`,
  `joinRoutes(segments, { toleranceDeg? })`, `routeStops(routeOrPath, specs)` — route
  derivation and stop snapping; results carry attribution where applicable.
- `fetchOsm(bbox, options?)`, `fetchOsmRoute(relationId, options?)`,
  `overpassToGeoJSON(response, { layers?, bbox? })`, `assembleOceanGeometry(ways,
bbox)`, `osmBasemapSpec(layers?)`, `parseOsmRoute(response, relationId?)`,
  `classifyOsmTags(tags)`, `buildOsmQuery(bbox, layers?)`, `buildRouteQuery(id)`,
  `parseBbox(value)` — pure/fetch functions used by the CLI and unit tests.
- `loadWorldMap({ resolution? })` → `{ countries, borders, land }` + Natural Earth
  `attribution`.
- `OSM_ATTRIBUTION`, `NATURAL_EARTH_ATTRIBUTION`, `KIGAM_ATTRIBUTION`,
  `TERRAIN_ATTRIBUTION` — shared credit constants; `Attribution`,
  `WithAttribution<T>`, `attachAttribution()` — attribution helpers.
- `loadCachedJson(kind, options, fetchFresh)`, `createCacheEnvelope(kind, params,
data)`, `clearCacheMemo()`, `CACHE_FORMAT`, `CACHE_VERSION`, and `CacheOptions` /
  `CacheMetadata` / `CacheEnvelope` / `CacheParams` — shared metadata-validated,
  memoized JSON cache for data loaders and tools.
- `BBox`, `GeoBounds`, `LonLat`, `LonLatBounds`, `validateGeoBounds()`,
  `toBBoxTuple()`, `lonLatBounds()`, `cameraForBounds()`, `cameraForSpan()` — shared
  geographic bounds types/helpers (canonical in `@video/renderer`).
- Geology and terrain loaders live on the [geology and terrain](geology-terrain.md)
  page: `loadGeology()`, `loadTerrain()`, `sampleTerrain()`, `summarizeUnits()`,
  `kigamStoryData()`, `GRANITE_UNIT_CODES`, `isGraniteCode()`.

Drawing helpers exported from `@video/renderer`:

- `OSM_LAYERS`, `OSM_STYLES`, `asGeoJSON`, `drawOsm`, `drawPoints`, `simplifyBasemap`.
- Baking and world rasters: `createBakedBasemap()` (callable, fallback, credits),
  `bakeOsmBasemap()` (low-level pure export), `WORLD_SIZE`, `f.worldImage()`,
  `f.worldRect()`, `f.worldToScreen()`.
- Scene layers: `basemapLayer` (draw a basemap, never clears, optional `alpha` and
  `attribution`), `worldLayer` (world backdrop; land fill, single-stroked borders,
  graticule, alpha, never clears), `transitLine` (track + station badges; stations
  are `StationSpec & { at, label }`), `routeStops` (path-only snapping; route-aware
  version in `@video/data`), `cameraForSpan` / `visibleLonSpan`.
- `walkPath(data, from, to, options?)` — solve a walking route over GeoJSON line
  features; throws when disconnected by default (`require: false` returns
  `{ connected: false, points: [] }`). `f.walkPath` was removed; use the top-level
  function.
