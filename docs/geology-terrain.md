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

## Declarative geology scenes

A geology scene is a list of declarations: categories (palette + classifier), targets
(a category or predicate to highlight at a timeline marker), labels, and legend options.
`geologyStory()` derives the rest: each target's bounds and center from the matching
polygons, 3D camera keys via `fitCamera3DBounds`, highlight fade windows, automatic
bokeh focus on the active target's projected depth, and the highlighted legend entry.

```ts
import { kigamCategories, kigamCategory, loadGeology } from '@video/data';
import { geologyStory, type GroundLabel, timeline, video } from '@video/renderer';

const geology = await loadGeology([126.6, 37.35, 127.35, 37.85], {
  cache: new URL('./data/geology.json', import.meta.url),
  url: '/src/data/geology.json',
});
const cues = timeline({ granite: 2, gneiss: 6 });

const labels: GroundLabel[] = [
  { at: [126.978, 37.566], name: '서울', detail: 'Seoul' },
  {
    at: [126.988, 37.658],
    name: '북한산',
    detail: 'Bukhansan · 836 m',
    kind: 'peak',
    group: 'granite',
    primary: true,
  },
];

const story = geologyStory({
  data: geology.lithology,
  categories: kigamCategories,
  classify: kigamCategory,
  markers: cues,
  duration: 10,
  targets: [
    {
      key: 'granite',
      at: 'granite',
      select: 'Jbgr',
      around: '북한산',
      radiusKm: 11,
      pitch: 55,
      heading: -44,
    },
    { key: 'gneiss', at: 'gneiss', select: 'gneiss', pitch: 50, heading: 0 },
  ],
  labels,
  legend: { title: 'Bedrock geology' },
});

export default video({
  duration: 10,
  markers: cues,
  camera3d: story.camera3d,
  render: [story.drawMap, story.drawLabels, story.drawLegend],
});
```

How it fits together:

- `geologyBounds` / `geologyRegion` measure bounds from the FeatureCollection by selector;
  `around` + `radiusKm` pick one pluton of a unit that crops out in several places.
- `f.bokeh({ focus: bounds })` focuses at the bounds center depth and sets the sharp band
  to the projected ground-depth span of the bounds corners — no metre bands to pick.
- `f.groundLabels(labels, { active })` projects towns and peaks through `camera3d`, scales
  with depth, and emphasizes the active label group.
- `kigamCategories` / `kigamCategory` / `isGraniteFeature` are built-in `@video/data`
  defaults for KIGAM 1:50,000 lithology. See `videos/south-korea/src/geology.ts` for the
  full scene (five highlighted regions, towns and summits, framed legend).
