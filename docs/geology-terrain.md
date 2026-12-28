# Geology and terrain data

`@video/data` fetches, simplifies, and caches the Seoul geologic map and an elevation
grid, returning both with the upstream credits attached:

```ts
import { loadGeology, loadTerrain, sampleTerrain, summarizeUnits } from '@video/data';

const geology = await loadGeology([126.6, 37.35, 127.35, 37.85], {
  cache: new URL('./data/geology.json', import.meta.url),
  url: '/src/data/geology.json',
});
const terrain = await loadTerrain([126.6, 37.35, 127.35, 37.85], {
  cache: new URL('./data/terrain.json', import.meta.url),
  url: '/src/data/terrain.json',
});

geology.attribution; // [{ text: 'Geology: KIGAM 1:50,000 digital geologic map…', licence: 'CC BY-NC' }]
terrain.attribution; // [{ text: 'Terrain: Mapzen Terrain Tiles on AWS Open Data…' }]
```

Both loaders use the same cache semantics as the OSM loaders: Bun reads/writes the cache
file and fetches on a miss (`refresh: true` refetches); the browser preview reads the
served JSON URL.

## Geology (KIGAM 1:50,000)

- **Source**: KIGAM Geo Big Data Open Platform GeoServer WFS
  (`geoOpen:l_50k_geology_litho_latest`, `geoOpen:l_50k_geology_fault_latest`). The WAF
  requires browser-like `User-Agent` and `Referer: https://data.kigam.re.kr/` headers,
  which the loader sends automatically.
- **Licence**: CC BY-NC — credit KIGAM and do not publish monetised without checking the
  non-commercial caveat.
- **Shape**: `geology.lithology` holds unit polygons with compact properties `{ code, era,
lithology, rock, sheet, sheetId, symnum }`; `geology.faults` holds lines `{ kind, dip,
note, sheet }`. Geometry is simplified with Douglas–Peucker at 33 m by default
  (`simplifyMetres`, `0` disables).
- **Granite set**: `GRANITE_UNIT_CODES` (`Jbgr`, `Jsgr`, `Jgbgr`, `Jdgr`, `pgr`, `Jpbgr`,
  `Jpgr`, `Jdi`, `migr`) and `isGraniteUnit(code)` identify the Jurassic plutons.
- **Legend**: `summarizeUnits(geology.lithology)` returns one entry per unit code with
  era/lithology/rock, map sheets, total area in km², and a `granite` flag, sorted by area.

Seoul bbox `[126.6, 37.35, 127.35, 37.85]` yields 1,719 lithology polygons and 270 faults
(84 unit codes), ~2.2 MB simplified.

## Terrain

- **Source**: Mapzen Terrain Tiles on AWS Open Data (`elevation-tiles-prod`, terrarium
  encoding; SRTM on land, ETOPO1 bathymetry). Licence: public domain, attribution required.
- **Shape**: `TerrainGrid` = `{ bbox, cols, rows, heights, min, max }`. `heights` is
  row-major metres, north row first. Default zoom 11 (~40–75 m/px at Seoul) and grid size
  256 on the longest side (`size`, `cols`, `rows`, `zoom`, `tileUrl` override).
- **Sampling**: `sampleTerrain(grid, lon, lat)` bilinearly interpolates metres (clamped to
  the grid bounds).
