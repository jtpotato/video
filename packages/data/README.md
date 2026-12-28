# @video/data

Data fetching and preparation for [`@video/renderer`](../renderer): it owns network
access, disk/browser caching, and conversion into renderer-compatible shapes (GeoJSON
FeatureCollections, lon/lat paths, world-atlas maps). The renderer stays pure drawing and
never imports this package.

- **OSM** — `loadOsmBasemap()` / `loadOsmRoute()` fetch from Overpass on a cache miss,
  write the JSON cache, and reuse it (browser previews fetch the served JSON URL).
  `fetchOsm`, `overpassToGeoJSON`, `routeSegment`, and the `video-data osm` CLI cover
  manual fetches. See [docs/osm.md](../../docs/osm.md).
- **World map** — `loadWorldMap()` decodes the bundled `world-atlas` TopoJSON into
  `{ countries, borders, land }` ready for `f.geo()`.
- **Attribution** — every loader attaches an `attribution: Attribution[]` array to its
  returned data (OSM ODbL, Natural Earth, and future sources), so a video just calls
  `f.attribution(...data.attribution)` to draw the credit line.
- **Future sources** (geology/DEM, flight tracks) reuse `src/cache.ts`'s
  `loadCachedJson()` and return the same renderer-compatible shapes with
  `withAttribution()`.

Generated API reference: [docs/api/data.md](../../docs/api/data.md).
