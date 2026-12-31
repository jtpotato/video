<!-- @layout Authoring checklist, errors, and helper reference -->

# Authoring a scene

A checklist from a blank project folder to a verified video using the current
authoring model. For a complete worked example, follow
[walkthrough-map-scene.md](walkthrough-map-scene.md). For signatures and option
defaults see the generated [API reference](../docs/reference/api.md), the
[examples](../examples/), and the [CLI reference](../docs/reference/cli.md).

## 1. Create the project

```bash
bun run new <name> [--port 5175]
bun install
bun run dev <name>
```

`bun run new` writes `videos/<name>/` with a `package.json` (dev port auto-picked
when `--port` is omitted), `scenes.json`, and a starter `src/video.ts`, then adds the
project to `videos.json` → `active`. Projects grow into this shape:

```text
videos/<name>/
├── package.json          # @video/<name>, dev/build/render/still/verify scripts
├── scenes.json           # { "default": "video", "scenes": { "video": "src/video.ts" } }
├── assets/               # gitignored: avatar images and narration audio
└── src/
    ├── video.ts          # one scene: export default defineScene(...) or video(...)
    ├── map.ts            # pure layer builders (basemap, tracks, shared stops)
    ├── theme.ts          # static palette and print map kit
    └── data/             # lazy loaders + gitignored fetched JSON caches
```

Each file listed in `scenes.json` is an independent video and default-exports either
a `defineScene()` definition (when it loads data) or a plain `video()` spec
(data-free). `videos/*/src/data/*.json` and `assets/` are gitignored; commit the
loader modules, not the fetched data.

### The demos project

The nine marketing demos are scenes of one `@video/demos` project (`demos/package.json`
plus `demos/scenes.json`), not separate projects. Each demo keeps its code, data cache,
and assets in `demos/<name>/src/` (or `demos/<name>/assets/`), while the project
directory for output, preview, and rendering is `demos/`:

```bash
bun run demo:dev [scene]     # one preview server, all nine scenes in the switcher
bun run demo:still hello     # demos/output/still-*.png
bun run demo:verify [scene]  # checks + contact sheets under demos/output/
bun run demo:cache [demo]    # copy gitignored caches from the main checkout
```

Scene names match their `scenes.json` keys; the CLI accepts those names directly
(`bun packages/renderer/src/host/cli.ts quake-film --still 6` from `demos/`). The browser
host serves each scene's `/src/` and `/assets/` from its own demo folder, so
`datasets(import.meta.url)` caches, `loadOptionalImage`, and
`new URL('../assets/...', import.meta.url)` keep working under the shared project root.

## 2. Minimal scene

A data-free scene is a plain `video()` spec:

```ts
import { timeline, video } from '@video/renderer';

const cues = timeline({ arrive: 1.2, outro: 6 });

export default video({
  name: 'my-scene',
  duration: cues.end(0.8), // outro (6s) + 0.8s tail
  markers: cues,
  render: [
    (f) => {
      f.clear();
      f.text('Hello', 960, 540, 64);
    },
  ],
});
```

`duration` accepts seconds, a marker name, `[name, tail]`, or `cues.end(tail)`; when
omitted it defaults to `markers.end()` for a `timeline()` result, else the latest
marker. It must resolve to a positive finite number. Declare every cue with
`timeline()` and pass it as `markers`; timing helpers, scene windows, camera keys,
journeys, and geology stories accept seconds, marker names, or `[name, offset]`
references. `video()` validates markers, camera keys, scene windows, and timed layers
at construction and throws an actionable error for unknown names or out-of-range
times. `camera` takes keyframes or a `(f) => Camera` function for follow-cameras.

When a scene loads data, use a **scene definition** instead so importing the module
never fetches or awaits anything (see §4).

## 3. Recommended authoring path

| I want to…                            | Current path (use this)                                                                                                                                                                                                                                                   | Low-level / legacy (avoid in new scenes)                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Declare a scene that loads data       | `defineScene({ name, data, build })` (host registry type is `SceneEntry`); data modules export `load*` thunks                                                                                                                                                             | top-level `await load…()` in scene/data modules                                                                |
| OSM basemap                           | `basemapLayer(data)` — the print theme's `mapVariant`/`mapStyles` drive the palette; `printMapKit().basemapOptions` for frame-less/baked APIs                                                                                                                             | calling `f.osm()` inside a hand-written layer (valid for custom per-frame drawing)                             |
| World map                             | `worldLayer(world, options)`                                                                                                                                                                                                                                              | hand-drawing `f.geo(countries)` + `f.geo(borders)` (only for custom looks like `map-starter`)                  |
| Transit line with station badges      | `transitLine({ points, color, stations })` (stations are `StationSpec & { at, label }` with no `name`/`style` bags; labels via unified `drawLabel`)                                                                                                                       | `f.track()` + a `f.station()` loop                                                                             |
| Train/plane/bus arriving at a station | `arrivalLeg({ ..., marker: { pin }, stop: stationStop({ code, label }) })` inside `journeyLayer(...)` (default ease `MOTION_EASE`; badge defaults to `printStationStyle`)                                                                                                 | `drawArrival()` / `f.arrival()` (legacy imperative one-call)                                                   |
| Multi-leg trip with via stops         | `const trip: JourneySpec = { legs, origin }`; `journeyLayer(trip)` + `journeyCamera(trip, options)`; state via `.stateAt(time, markers)` / `.state(frame)`                                                                                                                | hand-written `f.journey()` wrapper or manual `f.track`/`f.train`/`f.station`                                   |
| Follow camera                         | `journeyCamera(trip, { span, lookAhead, markers })` with `.at(time, viewport, markers?)` / `.stateAt` / `.timing` / `.end`                                                                                                                                                | hand-written `(f) => camera` that re-derives timing                                                            |
| Baked city basemap                    | `createBakedBasemap(bbox, data, { ...basemapOptions, span, viewport, oversample })` — callable `Draw` with built-in live fallback and credits                                                                                                                             | `bakeOsmBasemap()` + hand-computed `width`/`targetZoom` math + `f.worldImage()`                                |
| Multi-scale baked basemap             | `multiScaleBasemap({ places: [{ key, scales: [{ bbox, data, span, fade?, underlay? }] }], select?, viewport?, basemap?, coverageFade? })` — lazy scales per place, span + coverage fades, underlay, credits; `.placeAt()`/`.scaleAlpha()` for companion layers            | hand-rolled scale fades, place switching, and alpha math around `createBakedBasemap()`                         |
| Geology story                         | `geologyVideo(geologyStory({ ...kigamStoryData(geology), targets, labels, legend }), { name, theme })`                                                                                                                                                                    | hand-assembling `f.geology` + `camera3d` keys + `groundLabels` + `geologyLegend`                               |
| Theme, station, and pin styles        | `printMapKit()` (theme + station + `basemapOptions`, no avatar); `loadPrintPinKit(asset, import.meta.url)` for a lazy project avatar (or `printPinKit({ avatar })` for a preloaded image); or `printTheme()` / `printStationStyle`                                        | copying palette hexes and rebuilding `StationStyle` objects                                                    |
| Credits                               | automatic from drawn data (`frame.credit` sink, `video.attribution` extras / `f.credit()`; `attribution: false` disables)                                                                                                                                                 | hand-listing every loaded object in `video.attribution`; `f.attribution()` only for immediate custom placement |
| Walk/road route solve                 | top-level `walkPath()` (throws unless `require: false`)                                                                                                                                                                                                                   | — (`f.walkPath()` removed)                                                                                     |
| Projection                            | `f.screen(lonLat)` geographic, `f.worldToScreen(worldPoint)` world                                                                                                                                                                                                        | — (`f.toScreen()` removed)                                                                                     |
| Test a scene                          | `resolveScene` / `captureScene` / `captureFrame` / `frameAt` / `sceneCameraAt` from `@video/renderer/testing`, plus `validateVideo`; `journeyLayer.stateAt` / `journeyCamera.at`; `cameraAt(video, time, { viewport?, frame?, markers? })` for arbitrary camera functions | exporting loaded data/layers/helpers from scene modules for tests                                              |
| Check a scene                         | `bun run verify` (cheap gates + fast render smoke for changed scenes), `bun run smoke <project>` and the preview diagnostics panel; `--audit` runs the legacy probe/sweep rules + contact sheet                                                                           | only eyeballing stills                                                                                         |

**Legacy policy:** the legacy primitives (`drawArrival`/`f.arrival`,
`f.track`/`f.station`/`f.train`/`f.bus`/`f.busStop`, `f.peakMarker`, `f.journey`,
`bakeOsmBasemap`) stay exported and tested as
imperative/low-level primitives; use them for custom per-frame drawing or library
tests. Only `f.walkPath` and `f.toScreen` were removed (replaced by top-level
`walkPath()` and `f.worldToScreen()`); no other legacy export was deleted.

## 4. Scene definitions and lazy data

A **scene definition** is a lazy module wrapper. `defineScene({ name?, data?, build })`
declares named data loaders plus a synchronous `build(data) => VideoSpec`:

```ts
import { dataFile, loadOsmBasemap } from '@video/data';
import { basemapLayer, defineScene, timeline, video } from '@video/renderer';

const cues = timeline({ arrive: 6.4 });
const bbox = [127.05, 37.64, 127.14, 37.71] as const;

export default defineScene({
  name: 'arrival',
  data: {
    basemap: () => loadOsmBasemap(bbox, { cache: dataFile('basemap.json', import.meta.url) }),
  },
  build: ({ basemap }) =>
    video({
      name: 'arrival',
      duration: cues.end(0.8),
      markers: cues,
      render: [basemapLayer(basemap)],
    }),
});
```

- **`build` is synchronous and pure.** All I/O — including image loading — lives in
  `data` loader thunks. Importing a scene module never fetches or awaits data.
- **`resolveScene(source, { data?, context? })`** runs the loaders in parallel,
  skips loaders whose key is provided in `data` (fixture overrides), wraps loader
  errors with key/name/context, collects build-time diagnostics, validates the built
  spec, and memoizes per definition in a `WeakMap`. Failed promises are evicted;
  overrides always bypass the memo. `clearSceneMemo()` resets the memo.
  `describeScene(source)` reports `{ name?, lazy, dataKeys }` without running
  loaders; `isSceneDefinition(value)` checks the shape.
- **Data modules export `load*` thunks** (`loadBasemap`, `loadLine4`, `loadLines`,
  `loadKtxSceneData`, `loadPrintPinKit('avatar.jpg', import.meta.url)`). Use `dataFile(name, import.meta.url)` and
  `dataDir(import.meta.url)` from `@video/data` to resolve `src/data/` caches.
  Never use top-level `await` in scene or data modules.
- **Grouped data keys** (`map`, `pins`, `world`, `ktx`, `geology`, `lines`,
  `basemap`) keep fixture overrides small and stable; `describeScene(module).dataKeys`
  should match the keys in the scene's fixture.
- **Hosts resolve definitions for you**: `host/scenes.ts` uses `SceneEntry` /
  `ResolvedSceneEntry` for `scenes.json` rows (distinct from the root
  `SceneDefinition` type); `importSceneEntry(entryPath, { context? })` imports and
  resolves an entry; `prefetchScenes(root, { diagnostics? })` resolves every scene
  (default scene first) and logs static diagnostics; the CLI, dev server, static
  build, and preview all accept plain `video()` specs and `defineScene()` definitions.

**Data flow:** `@video/data` loaders fetch/cache/validate and return
`WithAttribution<T>`; scene `data` loaders call them lazily; `build` turns loaded data
into a `VideoSpec`; layers draw from that data; credits come automatically from drawn
data plus explicit `video.attribution` for non-data extras; `verify` renders sampled
frames and runs diagnostics.

## 5. Composition windows and time vocabulary

**Times** (`TimeRef` / `DurationRef`): a number of seconds, a marker name, or a
`[name, offset]` tuple. A `MarkerSource` is a `timeline()` result or a plain
`Record<string, number>`. `timeline({ name: seconds | [name, offset] })` resolves
relative chains and throws on cycles, non-finite values, and the reserved names
`end`/`last`; its result is typed by marker key and exposes `last` and `end(tail)`.
Marker names are checked at compile time in `video()` keys/windows and at construction
(unknown names throw) for camera keys, `camera3d`, scene windows (including inside
`sequence()`), journey `start`/`end`, and timed layers. Raw/manual specs not built
through `video()` are covered by `validateVideo()` diagnostics instead. A marker on
the final frame triggers the advisory `marker-at-end` warning.

**Scene windows** in `render` (draw order, auto-faded, skipped at 0 opacity):

- `(f) => ...` — always on
- `[in, draw]` — 0.5s fade-in at `in`
- `[in, out, draw]` — 0.5s fade-in, 0.5s fade-out starting at `out`
- `[in, out, draw, [fadeIn, fadeOut]]` — explicit fades
- `scene(in, out?, draw)` or `scene({ name?, in?, out?, fadeIn?, fadeOut?, ease? }, draw)`
- `sequence(...layers)` and `reveal(frame, options, draw)`

Fades default to `FADE_EASE` (`easeOutCubic`) and 0.5s. `scene()` is the window
helper; `defineScene()` is the lazy scene definition — the names do not overlap.
`walkSceneTree()` / `sceneTimeRefs()` walk the render tree (including `sequence()`)
for validation; `validateSceneTimes()` is the throwing constructor helper used by
`video()`.

`f` time helpers: `f.at(ref)`, `f.tween(start, duration, ease?)`,
`f.stagger(i, start, step, duration, ease?)` or `f.stagger({ start, step, duration, ease? })`,
`f.fade(in, out?, duration?)` or `f.fade({ in, out, fadeIn, fadeOut, ease })`,
`f.pulse(period, offset?)`, `f.enter(at, options?)`. Each resolves against
`frame.markers`; when recording, each records one `TimeRefUse` (an `f.at` call records
one `'at'` use). `f.enter(at, { out? })` combines fade-and-rise text helpers;
`fromCenter`, `mixPoint`, `mixColor`, and `keyframesPoint` cover common motion without
inline lerps. `MOTION_EASE` (`easeInOutCubic`) and `FADE_EASE` (`easeOutCubic`) are
the shared defaults.

## 6. Stops, labels, and styles

**Vocabulary:** a **place label** is a frosted plate (`PlaceLabel = { primary;
secondary? }`); a **ground label** is a 3D map label (`GroundLabel`); a **station
label** is a string or plate on a station badge; a **marker label** is text next to a
marker or pin. `StopLabel = string | PlaceLabel` is accepted in all label slots.

**Journey stops** (`stationStop`, `JourneyStop`, `JourneyVia` in `map/stop.ts`):

```ts
const stop = stationStop({
  code: '408',
  label: { primary: '별내별가람', secondary: 'Byeollae Byeolgaram' },
  labelReveal: -0.35,
  labelFade: 0.6,
});
```

- `stationStop()` hoists `alpha`, `label`, placement/style options, and label timing
  onto the stop, and puts the station badge style (minus `alpha`) and `code` under
  `stop.station`. Badge fields default to `printStationStyle` (white fill, ink dot,
  radius 14, ring 4, print code pill) and any passed field overrides them, so no
  `stationStyle` spread is needed. `JourneyStop` fields: `symbol?` (`'station' | 'peak' | 'bus' |
'none'`, inferred from `station`/`peak`/`bus`), `station?`, `peak?`, `bus?`,
  `alpha?`, `pulse?` (period seconds or `false`; arrival stops default 1.8 for
  station/bus), `showBeforeArrival?` (default true), `label?`, `labelOffset?`,
  `labelSpace?`, `labelStyle?`, `labelOptions?`, `labelReveal?` (default `-0.35`),
  `labelFade?` (default 0.6). `JourneyVia` adds `fraction` (0..1), `lead?`,
  `fadeAfter?`, and `fade?`.
- `arrivalLeg(options)` is a thin `JourneyLeg` wrapper: `start`, `end`/`duration`,
  `from`, `mode` (default `'rail'`), `ease` (default `MOTION_EASE`), `path` (default
  `false`), `marker` (default `'pin'`), `stop` (default `{ station: {} }`), and `via`.
  There are no top-level stop fields or `pin` shorthand — pass
  `marker: { pin }` and `stop: stationStop(...)`.

**Transit lines** (`transitLine({ points, color, stations, ... })`):

- Stations are `TransitLineStation = StationSpec & { at, pulse? }`: rely on the
  default `printStationStyle` (white fill, ink dot, radius 14, ring 4, print code
  pill), set `code`, and pass `label` (string or `{ primary, secondary }` plate).
  Override fields directly; there are no `name`/`style` bags.
- Per-line defaults: `stationStyle`, `labelStyle`, `labelOffset`, `labelSpace`,
  `labelOptions`; station fields override line fields. `pulse` is a period in seconds
  (`false`/0/undefined off); casing defaults to white at `width + 6`; color
  precedence is station → stationStyle → line → `theme.accent`.
- Labels use the unified `drawLabel()`: omitted `labelOffset` auto-places above the
  symbol (`LABEL_GAP = 12` screen pixels); explicit offsets are screen pixels by
  default. `LabelSpace = 'screen' | 'map'`; `labelSpace` applies to `labelOffset`,
  while `offsetSpace` applies to `PlaceLabelOptions.offset` (`LabelOffsetSpace` is a
  deprecated alias of `LabelSpace`). Both default to `'screen'`. `'map'` multiplies
  the offset by the map scale; use it only to keep old map-scaled spacing.
- `MarkerOptions.size` aliases `radius`; `MarkerOptions.fill` aliases `color` (the
  canonical `color` wins). `StationOptions.size` was removed — use `radius`.

**Ground labels** for 3D geology: `f.groundLabels(labels, { active })` accepts
`GroundLabel[]` or compact `{ places, peaks }` rows built with `placeLabels()` /
`peakLabels()`. Object rows are named `GroundPlaceSpec` / `PeakLabelSpec`
(`GroundPlaceRow` / `PeakLabelRow` are tuple shorthands; the older `PlaceLabelSpec`
names are deprecated aliases). Every label `group` must match a target `key`.

## 7. Layers, theme, and attribution

**Basemap and world layers** never clear the canvas: `renderFrame()` clears to
`theme.background` once per frame. If a scene wants a water or paper backdrop behind
a transparent basemap, add an explicit earlier layer:

```ts
render: [(f) => f.clear(f.theme.water), basemapLayer(basemap), worldLayer(world)];
```

- `basemapLayer(data, options?)` draws OSM data in world space; `data` may be a
  FeatureCollection or `(frame) => FeatureCollection | undefined`; `alpha` may be a
  number or a per-frame function; `attribution` adds extra credits; `.sources`
  exposes attributed data for diagnostics.
- `worldLayer(world, options?)` draws the graticule (default `{ step: 10,
alpha: 0.55, labels: true }`; `grid: { labels: false }` hides the coordinate labels
  while keeping the grid lines, and `grid: false` skips the grid), fills
  `world.land` when present (otherwise fills `countries`), strokes shared
  `borders` once, and accepts `land`/`countries`/`borders` as style objects,
  per-frame style functions, or `false` to skip. Partial `grid` options merge over
  the world defaults.
- Both use theme-driven basemap styling: when `options.variant` is omitted,
  `f.osm()`/`basemapLayer()` use `frame.theme.mapVariant` and merge
  `frame.theme.mapStyles` under `options.styles`. Passing an explicit `variant` opts
  out of theme map styles.

**Theme and print kit.** `Theme` carries `background`, `foreground`, `muted`,
`accent`, `water`, `land`, `border`, `grid`, `plate`, `plateBorder`, `fontSans`
(Noto Sans + Noto Sans KR), `fontMono` (Noto Sans Mono), `fontSize: { title,
heading, body, label }`, `mapVariant` (default `'dark'`), and `mapStyles` (default
`{}`). `createTheme(overrides)` merges partial overrides. Presets and kits:

```ts
import {
  lightPrintPalette,
  loadPrintPinKit,
  printMapKit,
  printPinKit,
  printTheme,
} from '@video/renderer';

export const { theme, stationStyle, basemapOptions } = printMapKit();
// Lazy project avatar -> pins: loadPrintPinKit('avatar.jpg', import.meta.url)
// Pins only (avatar optional): printPinKit({ avatar }) -> { pinStyle, flightPinStyle }
// Theme only: printTheme(overrides)
```

`printMapKit({ avatar?, pinMetres?, theme?, pin?, basemap? })` returns `{ theme,
stationStyle, pinStyle, flightPinStyle, basemapOptions }`. `basemapOptions` carries
`{ variant, styles }` for frame-less/baked APIs such as `createBakedBasemap()`.
`printTheme()` returns the light print theme overrides (including
`mapVariant: 'light'` and `printBasemapStyles`); `printStationStyle`,
`printPinStyle`, `printCodeStyle`, `lightPrintTheme`, `lightPrintPalette`, and
`printBasemapStyles` are exported individually.

**Baked basemaps.** `createBakedBasemap(bbox, data, options)` returns a callable
`Draw` (`render: [city]` or `city(f)`) with `get()`, `draw(frame, camera?)`, and
`baked`. It sizes the raster from `viewport` + `span` (or explicit `width`/
`targetZoom`), uses the same options for raster and live fallback, credits `data` +
`options.attribution`, and exposes `.sources`. `fallback` defaults to `true` (draws
live with `f.osm()` when no offscreen canvas exists); `missingPlatform` is
`'warn'` (default), `'silent'`, or `'throw'`. `bakeOsmBasemap()` remains the
low-level pure export behind it and returns `undefined` without an offscreen canvas.
`f.worldImage(image, at, size, camera?)` draws world rasters; `f.worldRect(bounds,
style?)` draws geographic bounds; `f.worldToScreen(worldPoint, camera?)` projects
world pixels; `f.screen(lonLat)` projects geographic coordinates.

**Multi-scale basemaps.** `multiScaleBasemap({ places, select?, viewport?,
basemap?, coverageFade? })` composes places (each an ordered list of scales with
`bbox`, `data`, `span`, optional `layers`/`oversample`/`fade`/`underlay`) into a
callable `Draw`. Scales bake lazily with `createBakedBasemap()` and draw bottom to
top at a per-frame alpha: the visible-lon-span `fade` (`from` opaque, `to`
transparent) times a viewport-coverage fade (`coverageFade` start fraction,
default 0.35, or `false`). `select(frame)` picks the active place (default:
nearest first-scale bbox center to the camera); `.placeAt(frame)` and
`.scaleAlpha(frame, scaleIndex?)` expose that choice for companion layers, and
`.sources` + automatic credits cover every scale's data and shared `attribution`.
`underlay` (color, per-frame function, or `false`) bakes the fill under
transparent raster pixels, defaulting to shared `background` or `frame.theme.land`.

**Attribution and credits.** Public options stay named `attribution`; the drawn line
and collected entries are **credits**.

- Data drawn through auto-crediting primitives credits itself: `basemapLayer`,
  `worldLayer`, `createBakedBasemap`, `multiScaleBasemap`, `transitLine`,
  `journeyLayer`, `f.osm`,
  `f.geo`, `f.geology`, `f.route`, and `f.points` call `frame.credit(...)` for
  attributed data/points. `frame.credits` is collected on every frame (even without
  `record`).
- `video.attribution` adds non-data extras (an entry, a list, or loaded sources) or
  `false` to disable all credits. When credits are enabled, `renderFrame()` draws
  `[...frame.credits, ...manual]` once after render layers and reserves the 60px
  `ATTRIBUTION_STRIP` safe bottom; `attribution: false` disables auto + manual
  credits and leaves the 40px safe bottom. A trailing `AttributionOptions` object
  applies to auto-collected credits too (e.g. `attribution: { position: 'top-left' }`).
- `f.credit(...items)` registers credits for end-of-frame drawing; `f.attribution(...)`
  draws immediately for custom placement; `f.drawCredits(options?)` draws collected
  credits now.
- `withAttribution` is array-safe and `attachAttribution(value, credits)` tags any
  object non-enumerably. `joinRoutes()` results, `route.path`,
  `routeSegment(...).path`, `world.countries/borders/land`, and
  `geology.lithology/faults` are tagged so drawing them credits the source.
- `basemapLayer`, `worldLayer`, `createBakedBasemap`, `multiScaleBasemap`,
  `transitLine`, and `journeyLayer` expose `.sources`. Verify warns `attribution-missing` only when a
  layer exposes `.sources` whose credit is absent from `frame.credits` + manual
  credits; custom layers without `.sources` are not flagged.

## 8. Journeys

One journey definition (`JourneySpec`) is shared by the draw layer, follow-camera,
state queries, and duration validation:

```ts
import { journeyCamera, journeyLayer, type JourneySpec, stationStop } from '@video/renderer';

const trip: JourneySpec = {
  legs: [
    {
      mode: 'rail',
      points: route,
      start: 'depart',
      end: 'arrive',
      path: { color, width: 8, casing: { color: '#ffffff', width: 14 }, underlay: 0.2 },
      marker: { kind: 'train', train: { color, cars: 4 } },
      stop: stationStop({ label: { primary: 'Busan', secondary: 'KTX' } }),
      via: [{ fraction: 0.42, ...stationStop({ label: 'Daejeon' }) }],
    },
  ],
  origin: stationStop({ label: 'Seoul' }),
};

const journey = journeyLayer(trip);
const camera = journeyCamera(trip, {
  span: ({ progress }) => 0.08 + 2.4 * progress,
  lookAhead: 0.1,
});
```

- `JourneyLeg`: `mode` (`'rail' | 'walk' | 'flight' | 'bus'`), `points`, `duration?`,
  `end?`, `start?`, `pause?`, `ease?` (default `MOTION_EASE`), `from?` (0..1),
  `path?` (`false` hides the path; `underlay` dims the full path beneath the reveal),
  `marker?` (`'pin' | 'train' | 'bus' | false | { kind?, pin?, train?, bus? }`),
  `stop?`, `via?`. `JourneySpec` adds `start?`, `origin?`, and `progress?` (scrub/test
  override). `arrivalLeg()` is the arrival-default wrapper (§6).
- `journeyLayer(input, options?)` returns a callable `Draw` whose call returns
  `JourneyResult { state, at, stops }`; it also exposes `.spec`, `.state(frame)`,
  `.stateAt(time, markers?)`, `.timing(markers?)`, `.end(markers?)`, `.audit`, and
  `.sources`. Use `.state(frame)` inside draw callbacks and `.stateAt(time, markers)`
  outside frames (e.g. overlays derived from progress).
- `journeyCamera(input, options?)` returns a callable camera with `.at(time, viewport?,
markers?)`, `.stateAt`, `.timing`, `.end`, and `.spec`. Options: `span` (number,
  per-leg tuple list, or callback `({ progress, ... })`), `fitPadding` (default
  0.15), `lookAhead` (path fraction ahead of the traveller), `lead` (weight 0..1,
  default 0.6 when `lookAhead` is set), and `markers`. Without `span`, it fits the
  active leg's path bounds.
- `JourneyLegTiming.leg` carries the leg spec; `journeyLayer` and `journeyCamera`
  expose `LAYER_TIMING` metadata so `video()` and `validateVideo()` catch layers or
  cameras ending after the video duration. The journey audit reports
  `journey-empty-path` (leg with `< 2` points), `journey-via-out-of-range`,
  `journey-out-of-range`, `journey-stop-label-out-of-range`, and unknown markers.
- `walkPath(data, from, to, { layers?, tolerance?, snapDistance?, require? })` solves
  a walking route over GeoJSON line features (graph cached per GeoJSON object).
  `require` defaults to `true` and throws `No connected route from […] to […] over
layers …`; pass `require: false` for intentionally optional routes and get
  `{ connected: false, points: [] }` (the journey audit then flags the empty leg).

## 9. Load data and credit it

`@video/data` owns fetching, caching, validation, and conversion; the renderer never
imports it. Declare lazy `datasets(import.meta.url)` descriptors and populate the
gitignored caches under `videos/<name>/src/data/` with the data CLI; writes also go to
the shared machine store at `~/.cache/video/data` (`VIDEO_DATA_CACHE` overrides), so
every worktree sees them:

```bash
bun run data:fetch <project>   # download + adapt declared datasets
bun run data:status <project>  # cache state, size, source, attribution
```

Loaders return data with an `attribution: Attribution[]` array (tagged non-enumerably
on arrays too). The older `loadOsmBasemap` / `loadOsmRoute` helpers still auto-fetch
missing caches on demand and remain supported for existing videos; flags for the CLI
and the API surface for the loaders are in the generated reference.

```ts
import { dataDir, dataFile, loadOsmBasemap, loadOsmRoutes } from '@video/data';

export async function loadMapData() {
  const basemap = await loadOsmBasemap([127.05, 37.64, 127.14, 37.71], {
    cache: dataFile('basemap.json', import.meta.url),
    layers: ['ocean', 'green', 'water', 'building', 'road_major', 'road_minor', 'road_path'],
    simplify: true,
  });
  const routes = await loadOsmRoutes(
    { jinjeopToSadang: 13938877, buramsanToOido: 2718884 },
    { dir: dataDir(import.meta.url) },
  );
  return { basemap, routes };
}
```

Keep loaders as functions (no top-level `await`) and resolve them through
`defineScene({ data: { map: loadMapData }, build })`.

- Loaders: `loadOsmBasemap`, `loadOsmRoute`, `loadOsmBasemaps`, `loadOsmRoutes`,
  `loadGeology`, `loadTerrain`, `loadWorldMap`; search Overpass routes with
  `searchOsmRoutes({ bbox, query })`.
- `dataFile(name, metaUrl)` / `dataDir(metaUrl)` resolve `src/data/` paths from any
  module under `src/`; `loadOsmRoute(id, { dir })` defaults to
  `route-<id>.json`. `dataFile` throws for absolute paths, `..` escapes, or modules
  outside `src/`.
- Cache files carry a metadata envelope (`{ cache: { format, version, kind, params },
data }`); a changed bbox, layer set, relation id, simplify tolerance, or precision
  triggers a refetch in Bun (or a stale refresh in the browser). Legacy files without
  metadata load after structural validation with a one-time warning. Resolved loads
  are memoized per kind/location/URL/params (`clearCacheMemo()` resets; `refresh:
true` bypasses the memo and rewrites the cache). When a stale refetch fails offline,
  the loader warns and falls back to the cached data.
- `simplify: true` (or `{ tolerance, minBuildingSize }`) runs `simplifyBasemap()`;
  `persistSimplify: true` writes simplified geometry into the cache and records it so
  a later unsimplified request refetches. `precision` (0–10, default 5, 0 disables)
  rounds coordinates written to new caches. Use `simplify` only for basemaps that are
  drawn, not for data that `walkPath()` solves over.
- Caches under `src/data/` are served at `/src/data/<file>` in the browser preview,
  falling back to the shared store (`~/.cache/video/data`). Populate them with
  `bun run data:fetch <project>`; Bun hosts still fetch a missing cache on demand, and
  the dev server can refresh stale caches via a POST.
- Route helpers in `@video/data`: `routeStation(route, nameOrCode)`,
  `routeSegment(route, from, to)` → `{ path, stations }` with a tagged `path`,
  `joinRoutes(segments, { toleranceDeg? })` (default `1e-4`), and route-aware
  `routeStops(routeOrPath, specs)` which snaps named stops and preserves extra fields
  (`label`, `korean`, `latin`, `fallback`, ...) alongside `at`/`location`/`fraction`.
  The renderer still exports a path-only `routeStops(path, stops)` for renderer-only
  consumers/tests; scene data modules should import the route-aware version from
  `@video/data`.
- Bounds: `BBox` is `readonly [west, south, east, north, padding?]`; `GeoBounds` is
  `BBox | (LonLatBounds & { padding?: number })`; both are canonical in
  `map/projection.ts` and re-exported from `@video/data`. Loaders ignore `padding`.
- Geology: `loadGeology()` returns `{ lithology, faults }`; `kigamStoryData(geology)`
  spreads `{ data, categories, classify, attribution }` into `geologyStory()`;
  `kigamCategories` / `kigamCategory` / `isGraniteFeature` / `isGraniteCode` are
  built-in helpers (`isGraniteUnit` is a deprecated alias). See
  [geology-terrain.md](geology-terrain.md).
- Credits: you normally do nothing — drawn data credits itself. Pass
  `attribution: geology` (or `video.attribution`) only for data that is not drawn
  through an auto-crediting primitive, and `f.attribution(...)` only when you want
  immediate custom placement.

## 10. Testing scenes

`@video/renderer/testing` is a browser-safe entry (no Node imports, no test
framework) that mirrors the host render path through a recording mock Canvas2D
context:

```ts
import { validateVideo } from '@video/renderer';
import {
  captureFrame,
  captureScene,
  frameAt,
  resolveScene,
  sceneCameraAt,
} from '@video/renderer/testing';

import arrivalScene from '../videos/south-korea/src/video.ts';
import { southKoreaFixtures } from './fixtures/south-korea.ts';

const video = await resolveScene(arrivalScene, { data: southKoreaFixtures.arrival });
expect(validateVideo(video).filter((d) => d.severity === 'error')).toEqual([]);
const start = captureFrame(video, 0);
expect(start.text).toContain('불암산');
const end = await captureScene(arrivalScene, video.duration - 0.2, {
  data: southKoreaFixtures.arrival,
});
expect(end.text).toContain('별내별가람');
expect(sceneCameraAt(video, 1)).toBeDefined();
expect(frameAt(video, 1).camera.zoom).toBeGreaterThan(0);
```

Helpers: `resolveScene`, `describeScene`, `isSceneDefinition`, `captureFrame(video,
time, { record? })`, `captureScene(source, time, { data?, context?, record? })`,
`createMockContext()`, `frameAt(video, time, ctx?)`, `sceneCameraAt(video, time,
viewport?)`, `drawnTexts(calls)`, and `pinTip(calls)`. `captureFrame(...)` returns
`{ calls, writes, frame, texts, text }`; `record: true` populates `frame.timeUses`,
`frame.labels`, and `frame.credits` for diagnostics-style assertions.
`tests/helpers/mock-ctx.ts` re-exports `createMockContext` as `createMockCtx`.

Testing rules:

- **Do not export loaded data, layers, or test-only helpers from scene modules.**
  Resolve the definition with fixture data instead; pure builders such as
  `createGeologyStory()` or `createMapLayers()` are exported only when genuinely
  reusable.
- **Fixtures are synthetic test data** in `tests/fixtures/<project>.ts`, typed against
  the data modules' loader return interfaces (`BasemapData`, `Line4Data`, `KtxData`,
  `KtxSceneData`, `SingaporeLines`, `PrintPinStyles`, `GeologyData`). Keep them small and
  assert `describeScene(scene).dataKeys` matches the fixture keys so they cannot
  drift.
- **Fixture tests run in the GitHub tier (`ci:github`)** with no caches or network: `tests/scene-modules.test.ts`
  imports every active scene module (proving laziness), resolves active scenes with
  fixtures, checks `validateVideo` has no errors, and asserts deterministic
  `captureFrame` output. GitHub CI paths include `videos/south-korea/**`,
  `videos/singapore/**`, and `videos/map-starter/**` so scene-only changes run these
  checks.
- **Data-backed integration tests** (`tests/south-korea.test.ts`,
  `tests/singapore.test.ts`, `tests/pathfind.test.ts` real-basemap blocks) stay in
  the repo and are gated with `describe.skipIf(!hasVideoCaches(project, files))`
  from `tests/helpers/scene-data.ts`; they run locally when caches exist and skip
  cleanly offline. No network is attempted when caches are absent.
- **Camera functions**: `cameraAt(video, time, { viewport?, frame?, markers? })`
  resolves key arrays and `JourneyCamera.at`; an arbitrary `(frame) => Camera`
  function requires `options.frame` (verify reads the recorded `frame.camera`;
  `frameAt`/`sceneCameraAt` construct a mock-context frame). `journeyLayer.stateAt(time,
markers)` and `journeyCamera.at(time, viewport, markers)` query without a frame.

## 11. Verify and diagnostics

One diagnostic vocabulary (`core/diagnostics.ts`) is shared by `validateVideo()`,
verify, dev/preview, and tests.

- **`validateVideo(video, { includeBuildDiagnostics? })`** runs static checks without
  rendering and never throws for authoring mistakes: duration; markers (finite,
  non-negative, after duration, at end, unknown names); 2D and 3D camera keys
  (unknown markers, order, range, non-finite/invalid values); scene windows via
  `walkSceneTree()` / `sceneTimeRefs()` (unknown markers, order, range, non-finite or
  negative fades, fade overrun, including windows inside `sequence()`); timed layer
  and camera ends (`LAYER_TIMING`); layer/video audits (journey, geology); and
  build-time diagnostics captured by `resolveScene()`/`collectDiagnostics()`. Results
  are deduped and sorted errors before warnings by time.
- **`collectDiagnostics(fn)`** captures diagnostics emitted by build-time helpers
  (`reportDiagnostic()`); outside a collector, `reportDiagnostic()` warns once.
  `registerVideoAudit(video, audit)` attaches an audit callback to a composite video
  (used by `geologyVideo()` and custom wrappers). `formatDiagnostic(diagnostic, {
prefix? })` formats `[severity] kind (video, t=…s): message — hint`.
- **Fast default verification** (`bun run verify` / `bun run smoke`):
  - `bun run smoke [target...] [--changed [base]] [--all] [--demos] [--samples n]`
    renders 5 full-resolution sampled frames per scene through the browser host and
    asserts each renders without error, with finite dimensions and a non-blank image
    (exit code 1 on failure). With no target it resolves scenes from `git diff`
    against the base ref (`--changed [base]`, default upstream → `origin/main` →
    `main` → `HEAD~1`): a demo/video project file selects that project's scenes,
    library/config files (`packages/`, `scripts/`, root configs) select the
    representative demo scenes (`city-sun`, `earth-at-night`, `quake-film`,
    `map-styles`), and docs/tests/examples select none. `--list`
    prints resolved scene entries; `--list --projects` prints project names for
    `data:fetch`.
  - `bun run verify [args]` runs the cheap gates (`bun run check`: lint including
    `lint:docs`, typecheck, unit tests) then `bun run smoke` with the same args.
  - `bun run demo:smoke <name...>` and `bun run demo:verify <name...>` smoke named
    demos (no names = all active demos). `bun run bench:suite` benchmarks the
    representative heavy demos' browser export pipeline and enforces the 60 fps
    floor; run it before main moves. `bun run demo:qa` remains the separate
    pixel-domain QA command, and `.github/workflows/verify.yml` runs cheap gates
    only (no browser).
  - **Legacy audit** (`bun run smoke <target> -- --audit`, or
    `bun run demo:verify <name> -- --audit`) runs the legacy verify rules
    (`verifyWithSheet` / `verifyVideo`): `validateVideo()` once, sampled frames
    twice (determinism, non-finite numbers, render errors, blank frames), start
    motion, one recorded render pass for runtime checks (`tween-out-of-range`,
    camera finiteness, label placement/overlap, `attribution-missing`), and the
    temporal/contrast sweep, writing contact sheets. Warnings are advisory; errors
    fail `ok`. `VerifyIssue extends Diagnostic` with a required `time`. Options
    include `times`, `samples`, `includeMarkers`, `scale`, `startMotionWindow`
    (default 0.5s; 0 disables), `startMotionSamples`, `diagnostics` (default true),
    and `labels` (default true). `--json`, `--no-sweep`, and `--sweep-samples`
    remain on the legacy CLI (`packages/renderer/src/host/cli.ts`).
- **Preview/dev**: `bun run dev <project>` resolves lazy scene definitions and logs
  static diagnostics; the browser preview shows a diagnostics panel under the stage
  (static `validateVideo()` only — no sampled render). `PreviewOptions.diagnostics`
  (default true) hides the panel; `prefetchScenes(root, { diagnostics: false })`
  skips the dev/build log.
- **Diagnostic kinds** cover timing (`marker-*`, `unknown-marker`, `camera-*`,
  `scene-window-*`, `tween-out-of-range`, `layer-out-of-range`, `journey-*`,
  `geology-target-*`), labels (`label-offscreen`, `label-clipped`, `label-overlap`,
  `label-safe-area`), credits (`attribution-missing`), and verify runtime checks
  (`render-error`, `non-finite`, `nondeterministic`, `blank`, `no-motion-start`).
  Label checks record only labels actually drawn; overlap only flags `plate`/`station`
  pairs intersecting more than 25% of the smaller label (ground labels are excluded
  from overlap but included in offscreen/clipped/safe-area checks). `labels: false`
  disables label checks.

The preview control bar's **Render** button exports the active scene to
`output/<scene>.mp4` with live progress, a Cancel button, and playback/download
links; **Still** downloads the current frame as a PNG. **Open in VS Code** asks the
dev server's `/__preview/open` endpoint to open the active scene's entry file from
`scenes.json` in VS Code on the machine running `bun run dev`: it launches
`code -r <file>`, falls back to `open -a "Visual Studio Code" <file>` on macOS, and
disables itself with a tooltip when no launcher is available. Scene names are
resolved server-side against `scenes.json`, so the browser never supplies a path.

## 12. Error messages → fixes

| Message / kind                                                                   | Fix                                                                                                |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `Timeline marker "x" is not defined (available: …)` / `unknown-marker`           | Typo in a marker name; use one of the listed names or declare it in `timeline()`.                  |
| `Marker "x" is at 12s, after the video duration (10s).` / `marker-out-of-range`  | Raise `duration` (e.g. `cues.end(tail)`) or move the marker earlier.                               |
| `Marker "x" is at the final frame…` / `marker-at-end`                            | Add a hold so the end state is visible.                                                            |
| `Camera key 2 at 3s comes before key 1 at 5s…` / `camera-key-order`              | Put keys in chronological order or swap values.                                                    |
| `Camera key 2 is at 13.2s, after the video duration…`                            | Raise `duration` or move the key earlier.                                                          |
| `Scene window "title" ends at 4s before it starts at 5s.` / `scene-window-order` | Swap `in`/`out` or fix marker times.                                                               |
| `Scene window "title" fades out starting at 12s…`                                | Raise `duration` or move `out` earlier.                                                            |
| `f.tween from "arriveBusan" ends at 13.9s…` / `tween-out-of-range`               | Shorten the duration or raise `duration`.                                                          |
| `Journey leg 0 (rail) ends at 11.9s…` / `journey-out-of-range`                   | Raise `duration` or end the leg earlier.                                                           |
| `Journey leg 0 (walk) has no path points…` / `journey-empty-path`                | Add connecting layers (e.g. `road_path`) or let `walkPath()` throw.                                |
| `Journey via stop "Daejeon" has fraction 1.2…` / `journey-via-out-of-range`      | Use the route fraction (`routeStops(...).fraction`, 0..1).                                         |
| `Journey stop label "Taipei" starts revealing at 12.1s…`                         | Use a negative `labelReveal` or raise `duration`.                                                  |
| `No connected route from […] to […] over layers …`                               | Add the missing road/path layer, check endpoints, or pass `require: false` for an optional route.  |
| `Geology target "granites" starts at 15.4s…` / `geology-target-out-of-range`     | Raise `duration` or move the marker earlier.                                                       |
| `Geology label "x" references unknown group "y"`                                 | Use a label `group` that matches a target `key` (or omit it).                                      |
| `Geology target "x" legend "y" is not a category`                                | Set `legend` to a key in `categories`.                                                             |
| `Label "Incheon" is off-screen…` / `label-offscreen`                             | Check `labelOffset` (screen pixels by default) or the camera framing.                              |
| `Label "Busan" is clipped by the right canvas edge…` / `label-clipped`           | Reduce `labelOffset` or adjust camera padding.                                                     |
| `Label "Busan" overlaps the bottom safe area / attribution strip (60px)…`        | Move the label above the strip or change attribution position.                                     |
| `Labels "Busan" and "Daejeon" overlap…` / `label-overlap`                        | Adjust `labelOffset`/`labelSpace` or label reveal/fade timing.                                     |
| `Data source "…" is drawn but not credited.` / `attribution-missing`             | Draw through an auto-crediting primitive, call `f.credit(data)`, or add it to `video.attribution`. |
| `video() duration must be a positive number…`                                    | Pass a finite `duration > 0`.                                                                      |
| `Station "x" not found on route "y"`                                             | Check the station name/code in `routeStation()`.                                                   |
| `Failed to fetch … and no cache exists at …`                                     | First run needs network access; retry once online.                                                 |
| `Expected a VideoSpec or defineScene() definition…`                              | The scene file needs `export default video(...)` or `export default defineScene(...)`.             |
| `Timeline marker "x" has a circular reference`                                   | Break the `[name, offset]` cycle in `timeline()`.                                                  |
| `geologyVideo() W×H does not match the story viewport`                           | Pass the same `viewport` to `geologyStory()` or omit width/height.                                 |

## 13. Legacy and low-level API

Kept exported and tested for advanced/custom drawing and library tests, but not the
starting point for new scenes:

| Legacy / low-level API                                            | Current replacement                                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `drawArrival()` / `f.arrival()`                                   | `arrivalLeg()` + `journeyLayer()`                                                           |
| `f.track()` + `f.station()` loops                                 | `transitLine()` (and `stationStop()` for journey stops)                                     |
| `f.train()`, `f.bus()`, `f.busStop()`                             | `journeyLayer()` leg `marker` (`{ kind: 'train'                                             | 'bus' }`) |
| `f.journey()` wrapper                                             | `journeyLayer(trip)` / `journeyCamera(trip, ...)` with a shared `JourneySpec`               |
| `f.peakMarker()`                                                  | `stationStop`/`JourneyStop` `peak` symbol or `f.peakMarker` for custom drawing              |
| `bakeOsmBasemap()` + `width`/`targetZoom` math + `f.worldImage()` | `createBakedBasemap()` (callable, fallback, credits, `.sources`)                            |
| `f.osm()` in a hand-written layer                                 | `basemapLayer()` (use `f.osm()` for custom per-frame drawing)                               |
| `f.geo(countries)` + `f.geo(borders)`                             | `worldLayer()` (custom looks like `map-starter` may still use `f.geo`)                      |
| `f.walkPath()`                                                    | top-level `walkPath()` (removed from `Frame`)                                               |
| `f.toScreen(lonLatToWorld(...))`                                  | `f.screen(lonLat)` or `f.worldToScreen(worldPoint)` (removed from `Frame`)                  |
| `f.attribution(...)` as the only credit path                      | automatic credits via `frame.credit`; keep `f.attribution()` for immediate custom placement |
| `StationOptions.size`                                             | `radius` (`MarkerOptions.size` remains an alias of `radius`)                                |

Removed APIs: `f.walkPath`, `f.toScreen`, and `StationOptions.size`. Everything else
in the legacy list stays exported as an imperative/low-level primitive.

## 14. Next steps

Follow [walkthrough-map-scene.md](walkthrough-map-scene.md) for the complete
scene-definition → layers → verify → test → render workflow, then browse the
[examples](../examples/) and [linting.md](linting.md) for checks and CI.
