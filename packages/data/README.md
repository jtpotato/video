# @video/data

Data fetching and preparation for [`@video/renderer`](../renderer): it owns network
access, disk/browser caching, and conversion into renderer-compatible shapes (GeoJSON
FeatureCollections, lon/lat paths, world-atlas maps, elevation grids). The renderer stays
pure drawing and never imports this package.

Fetching is a CLI step. Declare lazy `datasets(import.meta.url)` descriptors under a
project's `src/data/` and populate the gitignored caches with the data CLI:

```bash
bun run data:fetch <project>     # download + adapt declared datasets
bun run data:status <project>    # cache state, worktree/store hits, size, source, attribution
bun run data:cache --from <checkout>  # seed the shared store from a checkout
```

Dataset descriptors default to content-addressed cache filenames
(`<kind>-<paramsHash>.json`). Writes go to both the worktree's `src/data/<file>` and the
shared machine store at `~/.cache/video/data` (`VIDEO_DATA_CACHE` overrides), so every
worktree sees them; reads prefer the worktree override, then the store. Scene assets
live under `demos/<scene>/assets/` and `videos/<name>/assets/` (gitignored). The dev and
render hosts serve `/src/data/<file>` and `/assets/<file>` from the active scene's base
directory with store fallback for `/src/data/`.

The same commands ship as the `video-data` binary (`src/host/cli.ts`). Every flag and
command is listed in the generated [CLI reference](../../docs/reference/cli.md), and the
exported API is indexed in the generated [API reference](../../docs/reference/api.md).

Legacy loaders are lazy functions that auto-fetch on a cache miss: put them in a
project's `src/data/` module and resolve them through `defineScene()`, so importing a
scene never fetches or awaits anything:

```ts
import { type BBox, dataFile, loadOsmBasemap } from '@video/data';

const BBOX: BBox = [127.05, 37.64, 127.14, 37.71];

export const loadBasemap = () =>
  loadOsmBasemap(BBOX, {
    cache: dataFile('basemap.json', import.meta.url),
    layers: ['ocean', 'green', 'water', 'building', 'road_major', 'road_minor'],
  });
```

Every cached loader returns its data with an `attribution: Attribution[]` list
(`{ text, url?, licence? }`) describing the upstream sources. Drawing helpers in
`@video/renderer` (`basemapLayer`, `worldLayer`, `transitLine`, `geologyVideo`,
`createBakedBasemap`, `f.credit`) credit attributed data automatically, so scenes do not
hardcode a credits list.

- **OSM** — `loadOsmBasemap()` / `loadOsmBasemaps()` and `loadOsmRoute()` /
  `loadOsmRoutes()` fetch from Overpass on a cache miss, write the JSON cache, and reuse
  it (browser previews fetch the served JSON URL). `dataFile()` / `dataDir()` resolve
  `src/data/` cache paths; `fetchOsm`, `fetchOsmRoute`, `overpassToGeoJSON`,
  `searchOsmRoutes`, `routeSegment`, `joinRoutes`, `routeStops`, and the `video-data osm`
  CLI cover manual fetches and route derivation. Credited to © OpenStreetMap contributors
  (ODbL 1.0). Layer and style tables are in the generated
  [OSM reference](../../docs/reference/osm.md).
- **Geology** — `loadGeology()` fetches the KIGAM 1:50,000 digital geologic map
  (lithology polygons + fault lines) from the Geo Big Data Open Platform WFS, compacts the
  Korean attributes, simplifies geometry, and caches the result. `GRANITE_UNIT_CODES` /
  `isGraniteCode()` mark Seoul's granite plutons, `isGraniteFeature()` classifies a
  polygon, `summarizeUnits()` builds a legend with areas, and `kigamStoryData()` builds a
  spreadable preset (data, categories, classifier, credits) for `geologyStory()`. Credited
  to KIGAM (CC BY-NC — non-commercial).
- **Terrain** — `loadTerrain()` samples Mapzen/AWS terrarium tiles into a north-first
  elevation grid in metres; `sampleTerrain()` bilinearly samples it. Credited to Mapzen
  Terrain Tiles on AWS Open Data (SRTM / ETOPO1, public domain).
- **World map** — `loadWorldMap()` decodes the bundled `world-atlas` TopoJSON into
  `{ countries, borders, land }` ready for `worldLayer()` or `f.geo()`. Credited to
  Natural Earth (public domain).
- **Our World in Data** — `datasets(import.meta.url).owid({ chart, entities?, since?,
until? })` fetches a grapher CSV (e.g. `population`, `life-expectancy`) and caches
  `{ chart, columns, rows, citation? }` where rows are objects keyed by CSV column and
  numeric columns are parsed. `adaptOwid()`/`parseOwidCsv()` run the same parsing and
  filtering offline. Credited to Our World in Data (CC BY 4.0).
- **Cache** — all loaders share `src/cache.ts` (`loadCachedJson`, `createCacheEnvelope`,
  `clearCacheMemo`) with a metadata envelope recording request parameters: a mismatch
  refetches (or refreshes in the browser), legacy files load with a one-time warning, and
  resolved loads are memoized.
- **Bounds and attribution** — `BBox`, `GeoBounds`, `validateGeoBounds()`, `toBBoxTuple()`,
  `attachAttribution()`, `withAttribution()`, and the `OSM_ATTRIBUTION`,
  `NATURAL_EARTH_ATTRIBUTION`, `KIGAM_ATTRIBUTION`, `TERRAIN_ATTRIBUTION` constants.
- **Future sources** (flight tracks) reuse `loadCachedJson()` and return the same
  renderer-compatible shapes with `withAttribution()`.

Runnable data examples live in [examples/](../../examples).
