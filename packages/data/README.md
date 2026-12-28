# @video/data

Data fetching and preparation for [`@video/renderer`](../renderer): it owns network
access, disk/browser caching, and conversion into renderer-compatible shapes (GeoJSON
FeatureCollections, lon/lat paths, world-atlas maps, elevation grids). The renderer stays
pure drawing and never imports this package.

Every cached loader returns its data with an `attribution: Attribution[]` list
(`{ text, url?, licence? }`) describing the upstream sources, so scenes render credits
straight from the loaded data.

- **OSM** — `loadOsmBasemap()` / `loadOsmRoute()` fetch from Overpass on a cache miss,
  write the JSON cache, and reuse it (browser previews fetch the served JSON URL).
  `fetchOsm`, `overpassToGeoJSON`, `routeSegment`, and the `video-data osm` CLI cover
  manual fetches. Credited to © OpenStreetMap contributors (ODbL 1.0). See
  [docs/osm.md](../../docs/osm.md).
- **Geology** — `loadGeology()` fetches the KIGAM 1:50,000 digital geologic map
  (lithology polygons + fault lines) from the Geo Big Data Open Platform WFS, compacts the
  Korean attributes, simplifies geometry, and caches the result. `GRANITE_UNIT_CODES` /
  `isGraniteUnit()` mark Seoul's granite plutons and `summarizeUnits()` builds a legend
  with areas. Credited to KIGAM (CC BY-NC — non-commercial).
- **Terrain** — `loadTerrain()` samples Mapzen/AWS terrarium tiles into a north-first
  elevation grid in metres; `sampleTerrain()` bilinearly samples it. Credited to Mapzen
  Terrain Tiles on AWS Open Data (SRTM / ETOPO1, public domain).
- **World map** — `loadWorldMap()` decodes the bundled `world-atlas` TopoJSON into
  `{ countries, borders, land }` ready for `f.geo()`. Credited to Natural Earth (public
  domain).
- **Attribution** — every loader attaches an `attribution: Attribution[]` array to its
  returned data (OSM ODbL, Natural Earth, KIGAM CC BY-NC, terrain tiles), so a video just
  calls `f.attribution(...data.attribution)` to draw the credit line.
- **Future sources** (flight tracks) reuse `src/cache.ts`'s `loadCachedJson()` and return
  the same renderer-compatible shapes with `withAttribution()`.

See [docs/geology-terrain.md](../../docs/geology-terrain.md) for the geology and terrain
workflow. Generated API reference: [docs/api/data.md](../../docs/api/data.md).
