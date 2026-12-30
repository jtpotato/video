<!-- @layout Geology and terrain data loaders and rendering -->

# Geology and terrain data

`@video/data` fetches, simplifies, and caches the Seoul geologic map and an elevation
grid, returning both with the upstream credits attached. Fetch caches with the data CLI
(`bun run data:fetch <project>`; `bun run data:status <project>` shows cache state and
credits), or use `datasets(import.meta.url)` descriptors as on the [OSM guide](osm.md).
The legacy loaders below still auto-fetch on a cache miss: keep them as functions in a
`src/data/` module and resolve them through `defineScene()` so no scene module fetches
or awaits at import time.

`src/data/geology.ts`:

```ts
import { type BBox, dataFile, loadGeology } from '@video/data';

export const SEOUL_BBOX: BBox = [126.6, 37.35, 127.35, 37.85];

export const loadSeoulGeology = () =>
  loadGeology(SEOUL_BBOX, { cache: dataFile('geology.json', import.meta.url) });
```

`src/data/terrain.ts`:

```ts
import { type BBox, dataFile, loadTerrain } from '@video/data';

const BBOX: BBox = [126.6, 37.35, 127.35, 37.85];

export const loadSeoulTerrain = () =>
  loadTerrain(BBOX, { cache: dataFile('terrain.json', import.meta.url) });
```

```ts
import { defineScene } from '@video/renderer';

import { loadSeoulGeology } from './data/geology.ts';

export default defineScene({
  name: 'geology',
  data: { geology: loadSeoulGeology },
  build: ({ geology }) => createGeologyStory(geology),
});
```

`dataFile(name, import.meta.url)` resolves `src/data/<name>` from any module under the
project's `src/` tree; the browser preview serves it at `/src/data/<name>`, and the dev
server and static build resolve `defineScene()` entries in Bun so missing caches are
fetched before bundling. `refresh: true` refetches even when a cache exists. Cache files
carry a metadata envelope recording request parameters (geology: bbox, simplify
tolerance, endpoint, spec; terrain: bbox, zoom, size, tile URL, explicit cols/rows); a
mismatch refetches (or refreshes in the browser), legacy files load with a one-time
warning, and resolved loads are memoized (`clearCacheMemo()` resets).

Loaded values carry `attribution`:

```ts
geology.attribution; // [{ text: 'Geology: KIGAM 1:50,000 digital geologic map…', licence: 'CC BY-NC' }]
terrain.attribution; // [{ text: 'Terrain: Mapzen Terrain Tiles on AWS Open Data…' }]
```

## Geology (KIGAM 1:50,000)

- **Source**: KIGAM Geo Big Data Open Platform GeoServer WFS
  (`geoOpen:l_50k_geology_litho_latest`, `geoOpen:l_50k_geology_fault_latest`). The WAF
  requires browser-like `User-Agent` and `Referer: https://data.kigam.re.kr/` headers,
  which the loader sends automatically.
- **Licence**: CC BY-NC — credit KIGAM and do not publish monetised without checking the
  non-commercial caveat.
- **Shape**: `GeologyData` = `{ lithology, faults }`. `lithology` holds unit polygons
  with compact properties `{ code, era, lithology, rock, sheet, sheetId, symnum }`;
  `faults` holds lines `{ kind, dip, note, sheet }`. Geometry is simplified with
  Douglas–Peucker at 33 m by default (`simplifyMetres`, `0` disables).
- **Granite set**: `GRANITE_UNIT_CODES` (`Jbgr`, `Jsgr`, `Jgbgr`, `Jdgr`, `pgr`, `Jpbgr`,
  `Jpgr`, `Jdi`, `migr`) and `isGraniteCode(code)` identify the Jurassic plutons;
  `isGraniteFeature(feature)` classifies a polygon by its `code`. (`isGraniteUnit` is a
  deprecated alias of `isGraniteCode`.)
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
- **Rendering**: `terrainLayer(grid, { alpha })` (or `createHillshade(grid, options)`)
  rasterises a paper-style hillshade from the grid, places it in world space, credits
  attributed grids automatically, and accepts a number or per-frame function for alpha.
  Defaults match the print look (north-west light, exaggeration 4, four smoothing passes,
  sea-level cutoff 2 m, `oversample: 1`); pass `undefined` to `terrainLayer()` to skip.

## Declarative geology scenes

A geology scene is a list of declarations: categories (palette + classifier), targets
(a category or predicate to highlight at a timeline marker), labels, and legend options.
`geologyStory()` derives the rest: each target's bounds and center from the matching
polygons, 3D camera keys via `fitCamera3DBounds`, highlight fade windows, automatic
bokeh focus on the active target's projected depth, and the highlighted legend entry.
It also stores the resolved `duration`, `markers`, `viewport`, and `attribution` on the
story so `geologyVideo()` can inherit them.

`kigamStoryData(geology)` builds the spreadable preset for KIGAM geology: `data`
(lithology polygons with credits attached), `categories`, `classify`, and `attribution`.
Spread it into `geologyStory()` so scenes do not repeat the classifier or credits:

```ts
import {
  type BBox,
  dataFile,
  type GeologyData,
  isGraniteFeature,
  type KigamCategory,
  kigamStoryData,
  loadGeology,
} from '@video/data';
import {
  defineScene,
  geologyStory,
  type GeologyTarget,
  geologyVideo,
  type GroundPlaceSpec,
  type PeakLabelSpec,
  timeline,
} from '@video/renderer';

const SEOUL_BBOX: BBox = [126.6, 37.35, 127.35, 37.85];
const cues = timeline({ granite: 2, gneiss: 6 });

const PLACES: readonly GroundPlaceSpec[] = [
  { at: [126.978, 37.566], name: '서울', detail: 'Seoul' },
];

const PEAKS: readonly PeakLabelSpec[] = [
  {
    at: [126.988, 37.658],
    name: '북한산',
    latin: 'Bukhansan',
    metres: 836,
    group: 'granite',
    primary: true,
  },
];

type TargetKey = 'granite' | 'gneiss';

const TARGETS: readonly GeologyTarget<KigamCategory, TargetKey>[] = [
  {
    key: 'granite',
    select: 'Jbgr',
    around: '북한산',
    radiusKm: 11,
    pitch: 55,
    heading: -44,
  },
  { key: 'gneiss', select: 'gneiss', pitch: 50, heading: 0 },
];

export function createStory(geology: GeologyData) {
  return geologyStory({
    ...kigamStoryData(geology),
    markers: cues,
    duration: cues.end(3.2),
    targets: TARGETS,
    labels: { places: PLACES, peaks: PEAKS },
    legend: { title: 'Bedrock geology', fade: { at: 0.2, duration: 0.6 } },
  });
}

export default defineScene({
  name: 'geology',
  data: {
    geology: () => loadGeology(SEOUL_BBOX, { cache: dataFile('geology.json', import.meta.url) }),
  },
  build: ({ geology }) => geologyVideo(createStory(geology), { name: 'geology' }),
});
```

How it fits together:

- `geologyBounds` / `geologyRegion` measure bounds from the FeatureCollection by selector;
  `around` + `radiusKm` pick one pluton of a unit that crops out in several places (an
  `around` string must name a label in `labels`).
- `f.bokeh({ focus: bounds })` focuses at the bounds center depth and sets the sharp band
  to the projected ground-depth span of the bounds corners — no metre bands to pick.
- `f.groundLabels(labels, { active })` projects towns and peaks through `camera3d`, scales
  with depth, and emphasizes the active label group.
- **Timing**: target `at` defaults to its `key` marker name; `duration` accepts seconds,
  a marker name, `[name, tail]`, or `cues.end(3.2)` (default last target start + 3.2 s).
  Highlight fade timing is `highlightFade: { in, out }` (defaults `0.55` s / `0.5` s),
  and the legend has a named `fade: { at, duration }` (default `0` / `0.5` s) or
  `legend: false` to skip it.
- **Composition**: `background` defaults to `false`, so the story draws over the frame
  background or layers underneath instead of clearing; pass `theme.background` for a
  self-contained backdrop. `geology` passes walls, extrusion, alpha, height, stroke,
  lineWidth, and fallbackColor through to the underlying geology draw.
- **Video options**: `geologyVideo(story, { name, theme, underlays, overlays, render,
audio, fps, width, height, duration, markers, attribution })` inherits `duration`,
  `markers`, `viewport` (as width/height), and `attribution` from the story; explicit
  options override them. The default render stack is `[...underlays, ...story.layers,
...overlays]` (or `story.layers`, a `[drawMap, drawLabels, drawLegend]` default);
  passing `render` replaces the whole stack. Width/height must match the story viewport
  (pass the same `viewport` to `geologyStory()` to render at another size).
- **Validation and defaults**: target `legend` keys must exist in `categories` (string and
  `{ category }` selectors default to their category; predicate selectors need an
  explicit `legend`, e.g. `isGraniteFeature` → `'granite'`). Every label `group` must
  match a target `key` (ungrouped labels are allowed). `overview.bounds` defaults to
  `extent`, then the first target's bounds. `camera` sets story-level defaults
  (`pitch`, `heading`, `orbit`, `endPitch`, `padding`) merged under each target.
- **Labels input**: `labels` accepts either `GroundLabel[]` or compact
  `{ places: GroundPlaceSpec[], peaks: PeakLabelSpec[] }` rows (object rows or the tuple
  shorthand `placeLabels()` / `peakLabels()` also accept). `GroundPlaceSpec` is
  `{ at, name, detail?, major?, offset? }`; `PeakLabelSpec` is `{ at, name, latin?,
metres?, detail?, group?, primary?, major?, offset? }`. (`PlaceLabelSpec` and friends
  are deprecated aliases of the `Ground*` names.)
- **Attribution**: spreading `kigamStoryData(geology)` passes the KIGAM credits to the
  story, so the video credits automatically; an explicit `attribution` on `geologyStory()`
  or `geologyVideo()` overrides them (`false` disables credits).
- `kigamCategories` / `kigamCategory` / `isGraniteFeature` are built-in `@video/data`
  defaults for KIGAM 1:50,000 lithology. See `videos/south-korea/src/geology.ts` for the
  full scene (four highlighted regions, towns and summits, framed legend).
