<!-- @layout Agent guide: workflow, conventions, and compact API cheat sheet -->

# Agents Guide — `video`

Bun workspace monorepo for YouTube visualisations: a custom Canvas2D renderer
(`@video/renderer`), a data library (`@video/data`), and each video as its own project.
A video that needs a new capability changes the library in the same commit and uses it
immediately.

**Docs:** [docs/walkthrough-map-scene.md](docs/walkthrough-map-scene.md) (worked scene),
[docs/authoring.md](docs/authoring.md) (checklist, errors, helpers),
[docs/api/index.md](docs/api/index.md) (generated reference; `cheatsheet.md` is
signatures only), [docs/osm.md](docs/osm.md), [docs/geology-terrain.md](docs/geology-terrain.md).
This file is the working-agent prompt: workflow, conventions, compact API cheat sheet.

## Why this stack

- **One draw path, two hosts**: `Frame` wraps Canvas2D — `<canvas>` in the browser,
  `@napi-rs/canvas` (Skia) piped as RGBA into `ffmpeg`; video code is host-agnostic.
- **Pure function of time**: `render(frame)` draws from `frame.time` statelessly, so any
  frame renders in isolation (scrub, stills, deterministic export).
- **Lazy scene definitions**: `defineScene({ name, data, build })` keeps loaders lazy, so
  importing a scene or data module never fetches at top level.

## Repository layout

See [docs/repository-layout.md](docs/repository-layout.md) — auto-generated tree with
optional `@layout` notes; after adding/renaming files run `bun run docs:layout` (CI checks
with `bun run lint:layout`). Distribution is **clone and edit the source** —
`@video/renderer` is not on npm (consume a local checkout via `file:`); `"bun"`/
`"development"` exports map to `src/*.ts`, other conditions to `dist/*.js` + `.d.ts`.
`videos/genshin-visions` is archived.

## Fast toolchain

Bun (`.bun-version`) runs TS directly as runtime, linter (`bunfig.toml`), formatter
(`bun fmt`, ~30ms), test runner, and bundler; TypeScript 7 gives one root typecheck, and
`tsc -p tsconfig.build.json` emits each package's `dist/`. Preview bundles come from
`host/build.ts`, the preview server from `host/dev.ts`; CI is `.github/workflows/ci.yml`.

## Commands

From the repository root:

```bash
bun install                 # install workspaces + build package dist bundles
bun run new <name>          # scaffold videos/<name> (package.json, scenes.json, src/video.ts)
bun run ci                  # full local check: build, lint, typecheck, test, verify active videos
bun run ci:renderer         # renderer/data checks (what GitHub CI runs)
bun run lint                # lint:code + lint:agents + lint:layout + lint:api
bun run docs:layout / docs:api  # regenerate layout doc / API reference
bun run lint:fix            # lint --fix + fmt + regenerate layout/API docs
bun run typecheck / test / build / verify / bench / dev   # individual steps
```

Root scripts touch only `videos.json`'s `active` projects; `bun run <action> <project>`
runs one, `--all` runs all. CI (`ci:renderer`) skips videos; `bun run ci` covers active
videos locally. Commands are project-level (all scenes); `dev` serves one preview with a
scene switcher, while `still`/`render`/`verify` process every scene. Direct CLI (from a
video directory): `bun ../../packages/renderer/src/host/cli.ts --still 8` (no entry = every
scene in `scenes.json` or `src/video.ts`); full flags:
[docs/api/host-cli.md](docs/api/host-cli.md#cli-reference).

### Lint rules (Power of 10 in spirit)

`bunfig.toml` configures Bun's built-in linter with `curly`, `no-else-return`, `eqeqeq`
(`null: ignore`), `no-throw-literal`, `max-params` (4), `max-lines-per-function` (39), and
`complexity` (8): prefer options objects and small helpers; refactor over `eslint-disable`.
`bun run lint` also checks budgets, layout, and API docs (see [docs/linting.md](docs/linting.md)).

### Verifying a video (preferred agent workflow)

Always verify with `--check --sheet` before considering a visual change done:
`bun run verify <project>`. `--sheet` renders samples **plus every named timeline marker**
into a labeled `output/contact-sheet.png` grid (`--samples`, `--cols`, `--tile`, `--times`,
`--sheet-out`). `--check` renders sampled frames twice through an instrumented context,
reporting render errors, non-finite numbers, non-determinism (fail), blank frames (warn),
static `validateVideo()` diagnostics, and recorded label issues (`diagnostics`/`labels` on
`verifyVideo()` toggle them); `--verify-scale 0.5` is faster; `--still <seconds>` inspects
one moment. Fixture tests use `@video/renderer/testing` (`createMockContext`,
`captureFrame`, `captureScene`, `frameAt`, `sceneCameraAt`, `drawnTexts`, `pinTip`) with
fixtures under `tests/fixtures/`; data-backed tests skip without caches. See
[docs/api/testing.md](docs/api/testing.md).

### Benchmarking renderer performance

`bun run bench` renders six synthetic workloads (`primitives`, `text`, `camera`, `geojson`,
`overlays`, `scenes`) plus `--video <entry>` through headless Skia, reporting
median/p95/mean/fps from timed `renderFrame` calls (readback/ffmpeg excluded). Options:
`--save bench.json`, `--baseline bench.json --max-regression 10`, `--filter geojson,text
--iterations 10 --samples 20`, `--json`, `--warmup n`, `--scale n`; comparison exits
non-zero past `--max-regression <pct>`.

## Project rules

- **Commit directly to main**; no pull requests unless Joel asks.
- **Never commit image assets** (`.gitignore` ignores every `assets/` folder); code falls
  back gracefully when an asset is absent.
- **Never commit regenerable data** (`videos/*/src/data/*.json`): loaders auto-fetch.
- **Benchmark renderer changes when quiet** (`bun run bench --save baseline.json`, then
  `--baseline baseline.json --max-regression 10`).
- **Engine changes: change the renderer directly** — the API needn't stay stable
  (clone-the-repo); **rewriting is free**.
- **Scenes** are independent videos (one file each, never concatenated); commands run per
  project (all scenes; preview has a scene switcher).

## Library API (`@video/renderer`)

Use the **compact API**: one import, `f` for the frame, no repeated `frame.time` / helper
arguments. Host helpers live at
`@video/renderer/{preview,render,verify,cli,dev,build,init,benchmark,testing}`; the CLI is
also exposed as `video-renderer`. **Full reference:** [docs/api/index.md](docs/api/index.md).

### Compact API cheat sheet

```ts
import { defineScene, timeline, video } from '@video/renderer';

const cues = timeline({ intro: 0, zoomEurope: 2.4, drawRoute: 5, outro: ['drawRoute', 5.2] });

export default defineScene({
  name: 'europe', // scene key in scenes.json / diagnostics
  data: { route: () => loadRoute() }, // lazy loaders; build() runs once resolved
  build: ({ route }) =>
    video({
      duration: cues.end(1.2), // seconds | marker | [marker, tail] | cues.end(tail)
      markers: cues,
      theme: { accent: '#58d5ff' }, // partial Theme override
      credit: '© OpenStreetMap contributors', // optional extra credit
      audio: 'assets/audio.m4a', // optional; relative to project dir
      camera: [
        // [time, value, ease?]; time = seconds | marker; value = partial Camera | bbox | bounds
        [0, [-170, -60, 170, 75, 0.04]], // [west, south, east, north, padding?]
        ['zoomEurope', { x: 900, y: 400, zoom: 2 }],
      ],
      render: [
        (f) => f.clear(), // always-on; renderFrame clears to theme.background first
        [0.2, 'outro', (f) => f.text('Title', 90, 110, 68)], // [in, out, draw, fade?]
        ['drawRoute', (f) => f.route(route, { progress: f.tween('drawRoute', 2.6) })],
      ],
    }),
});
```

A data-free scene can `export default video({ ... })`; when it loads data use
`defineScene()` so importing never fetches. `resolveScene()`/`describeScene()` resolve a
definition (hosts use `importSceneEntry()`/`SceneEntry`); `clearSceneMemo()` clears scene
caching. `video()` validates markers, camera keys, scene windows, and timed layers and
throws on unknown names or out-of-range times. Layer functions and `f` are contextually
typed (no `Frame`/`VideoSpec` import). Full example:
[`videos/map-starter/src/video.ts`](videos/map-starter/src/video.ts).

`f` methods:

| Group  | Methods                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time   | `f.time`, `f.at(name)`, `f.tween(start, duration, ease?)`, `f.stagger(i, start, step, duration)`, `f.fade(in, out?, duration?)`, `f.pulse(period, offset?)`, `f.enter(at, options?)`                                                                                                                                                                                                                                                                                                                                                               |
| Shapes | `f.rect`, `f.roundedRect`, `f.circle`, `f.ellipse`, `f.line`, `f.polyline`, `f.polygon`, `f.arrow`, `f.plate(rect, options?, draw?)`                                                                                                                                                                                                                                                                                                                                                                                                               |
| Text   | `f.text(str, x, y, style?)`, `f.measureText(str, style?)`, `f.placeLabel(at, { primary, secondary }, options?)`, `f.groundLabels(labels, options?)`                                                                                                                                                                                                                                                                                                                                                                                                |
| Map    | `f.geo(data, style?)`, `f.osm(data, options?)`, `f.points(locations, options?)`, `f.grid(options?)`, `f.route(points, options?)`, `f.marker([lon, lat], labelOrOptions, options?)`, `f.pin([lon, lat], labelOrOptions, options?)`, `f.callout([x, y], text, options?)`, `f.peakMarker([lon, lat], options?)`, `f.screen([lon, lat])`, `f.track(points, options?)`, `f.station([lon, lat], labelOrOptions, options?)`, `f.train(points, progress, options?)`, `f.arrival(points, options)`, `f.geology(data, options?)`, `f.geologyLegend(options)` |
| State  | `f.clear(color?)`, `f.withAlpha(a, draw)`, `f.withCamera(camera, draw)`, `f.worldToScreen(point, camera?)`, `f.worldRect(bounds, style?)`, `f.child(options, draw)`, `f.image(source, at, size?)`, `f.worldImage(source, at, size?, camera?)`, `f.credit(text)`, `f.drawCredits()`, `f.recordTimeUse(kind, detail?)`, `f.noteLabel(record)`, `f.size`, `f.theme`, `f.camera`, `f.ctx`                                                                                                                                                              |

Style shorthands (full option objects work everywhere too):

- Bare color string = fill for closed shapes, stroke for paths (`f.circle([x, y], 10,
'#58d5ff')`); rect tuples `[x, y, width, height]` work in `rect` / `roundedRect`.
- `ShapeStyle`: `width` aliases `lineWidth`; `fill`, `stroke`, `lineWidth`, `alpha`,
  `lineDash`, `lineCap`, `lineJoin`, `shadowColor`, `shadowBlur`, `shadowOffsetX/Y`.
- `TextStyle`: `f.text(str, x, y, 68)` sets `fontSize`; `size`, `font`, `weight`, `outline`
  alias `fontSize`, `fontFamily`, `fontWeight`, and stroke outline; also `color`, `align`,
  `baseline`, `maxWidth`, `lineHeight`, `letterSpacing`, `strokeColor`, `strokeWidth`.
- Labels: `labelOffset` is screen pixels by default; pass `labelSpace: 'map'` (or
  `offsetSpace: 'map'`) for map-scaled offsets; label cards use `drawLabel()`.
- Transit: `f.track` (rail line), `f.station` (badge with text or `PlaceLabel` plate),
  `f.pin` (tip-anchored, `metres` scales with zoom, `image` crops an avatar into the head),
  `f.train` (top-down train), `f.arrival` (track+station+train or `pin`, then pulses);
  options in [docs/api/transit-and-pins.md](docs/api/transit-and-pins.md).
- Declarative: `transitLine` (stations are `StationSpec & { at, label }`, print station
  style by default), `basemapLayer` and `worldLayer` (never clear; theme palette; world
  fills `land` and strokes shared `borders` once), `journeyLayer`/`journeyCamera`
  (callable), `arrivalLeg` (stop-only `marker`/`stop`), `printMapKit()` (returns `{ theme,
stationStyle, pinStyle, flightPinStyle, basemapOptions }`), `createBakedBasemap`/
  `bakeOsmBasemap` (callable, lazy, memoized, live `fallback`, credits), `geologyVideo`,
  `placeLabels`/`peakLabels`, `routeStops`, `cameraForSpan`, `fromCenter`, `mixPoint`,
  `mixColor`, `keyframesPoint`.

Scene windows in `render` (draw order, auto-faded, skipped at 0 opacity): `(f) => ...`,
`[in, draw]` (0.5s fade-in), `[in, out, draw]`, `[in, out, draw, [fadeIn, fadeOut]]`, or
`scene(in, out?, draw)` / `scene({ name?, in?, out?, fadeIn?, fadeOut?, ease? }, draw)`;
`sequence(...layers)` and `reveal(frame, options, draw)` also work.

`theme`: `createTheme(overrides)` returns a `Theme` (`background`, `foreground`, `muted`,
`accent`, `water`, `land`, `border`, `grid`, `plate`, `plateBorder`, `mapVariant`,
`mapStyles`, `fontSans`, `fontMono`, `fontSize: { title, heading, body, label }`). Bundled
OFL fonts live in `packages/renderer/fonts/`; `f.plate` draws a frosted-glass plate (blur +
tint, border, shadow; fill fallback). Presets: `lightPrintTheme`/`lightPrintPalette`,
`printTheme`, `printStationStyle`, `printPinStyle`, `printCodeStyle`, `printMapKit`;
`loadOptionalImage(source, opts?)` warns on fallback.

### Data, credits, geology, diagnostics

Data fetching lives in `@video/data` (the renderer stays pure drawing). Put lazy loader
thunks in `src/data/` resolved through `defineScene()`: `dataFile(name, import.meta.url)`
/ `dataDir(import.meta.url)` resolve `src/data/` cache paths;
`loadOsmBasemap`/`loadOsmRoute`/`loadGeology`/`loadTerrain`/`loadWorldMap` (plus batch
`loadOsmBasemaps`/`loadOsmRoutes` and route helpers `routeStation`, `routeSegment`,
`joinRoutes`, route-aware `routeStops`) auto-fetch and cache gitignored JSON with
`attribution`. Caches store request metadata: mismatches refetch, legacy files warn once,
loads are memoized (`clearCacheMemo()` resets). Attributed data drawn through
`basemapLayer`, `worldLayer`, `transitLine`, `journeyLayer`, `geologyVideo`,
`createBakedBasemap`, `f.osm`, `f.geo`, `f.points` is credited automatically; `f.credit()`
/ `f.drawCredits()` and the `credit` option cover manual credits. See
[docs/osm.md](docs/osm.md) and [docs/geology-terrain.md](docs/geology-terrain.md).

Geology: `kigamStoryData(geology)` spreads `data`, `categories`, `classify`, `attribution`
into `geologyStory()`; declare `targets` (`select`, `around`, `radiusKm`, `pitch`,
`heading`, `legend`), `labels` (`GroundLabel[]` or `{ places: GroundPlaceSpec[], peaks:
PeakLabelSpec[] }`), `highlightFade`, `legend.fade`, `camera`, `overview`. It derives
bounds/camera/bokeh/legend highlight, validates legend keys and label groups, defaults
`overview.bounds` to `extent` and `background` to `false` (composes over layers), and
stores duration/markers/viewport/attribution for `geologyVideo()` (`underlays`,
`overlays`, `render`, `width`/`height`/`fps`). Built-ins: `kigamCategories`,
`kigamCategory`, `isGraniteFeature`, `isGraniteCode`; `PlaceLabelSpec`/`Row`/`Input` are
deprecated `Ground*` aliases.

Diagnostics & testing: `validateVideo(video)` and `collectDiagnostics()` report marker,
camera-key, scene-window, timed-layer, and label issues (`Diagnostic` has `kind`,
`severity`, `message`, `formatDiagnostic()`); `f.recordTimeUse()` and `f.noteLabel()`
record runtime uses for the same audit, which `bun run verify` includes as `VerifyIssue`s.
Fixture tests use `@video/renderer/testing` instead of Skia.

### Timeline markers & audio sync

Declare cues with `timeline({ name: seconds })` and pass the result as
`video({ markers })`. Values are absolute seconds or `[name, offset]` relative to another
marker (chains work; cycles throw); `cues.end(tail)` returns the last marker + tail for
`duration`. Reference markers by name in `f.at`, `f.tween`, scene windows, camera keys,
`journeyLayer`/`geologyStory` timings, and `at(video, name)`, or read `cues.drawRoute`.

The preview shows scene tabs, markers, play/pause (`Space`), frame stepping (`←`/`→`),
and a scrubbable timeline. With `audioUrl`, playback follows the audio clock; `renderVideo`
muxes `video.audio` (or `--audio`) when present, else silent video with a warning.

## Creating a new video project

1. Run `bun run new <name>` (scaffolds `videos/<name>/` with `package.json`, `scenes.json`,
   `src/video.ts`); otherwise copy a minimal `package.json` with `dev`/`build`/`still`/
   `render`/`verify` scripts and `"dependencies": { "@video/renderer": "workspace:*" }`
   (free port for `dev`; root configs cover every package, no per-package tsconfig).
2. Register scenes in `scenes.json` (`{ "default": "arrival", "scenes": { "arrival":
"src/video.ts" } }`), else it falls back to `src/video.ts`; the preview adds a scene
   switcher. Add `src/main.ts` only for preview options (e.g. `audioUrl`).
3. Export `defineScene({ name, data, build })` (or `video({ duration, markers, render })`
   when data-free) from each scene file; shared helpers live in `src/` (`src/data/`).
   Project scripts run every scene. Follow
   [docs/walkthrough-map-scene.md](docs/walkthrough-map-scene.md).
4. Add the folder to `active` in `videos.json`, then `bun install`, `bun run ci`,
   `bun run verify <name>`.

## Extending the library

- Video-specific logic belongs in `videos/<name>/src/`; capabilities two or more videos
  need belong in `packages/renderer/src/` with types, JSDoc, and tests.
- Document public exports with JSDoc, then run `bun run docs:api` to regenerate
  [docs/api/index.md](docs/api/index.md); keep AGENTS.md to agent-start essentials. Add a
  `@layout` header comment to new source files and run `bun run docs:layout`.
- Keep `@video/renderer/src/index.ts` browser-safe: never import Node modules or
  `@napi-rs/canvas` outside `src/host/`. Avoid Canvas2D features that differ between
  browsers and Skia (e.g. `ctx.roundRect`); use the helpers in `draw/shapes.ts`.
- Keep all animation deterministic from `frame.time`; no `Math.random()` at render time.
  Use seeded PRNGs or precomputed data for scatter/jitter effects.

## Git & commit workflow (required for all agents)

Make **regular, scoped commits** at logical milestones (library primitive, demo scene,
docs, bug fix) — not one giant final commit.

- Before committing, run `bun install` (if dependencies changed) and `bun run ci`.
- Stage only intentional files. Never commit `node_modules/`, `output/`, `dist/`,
  `.DS_Store`, or temporary files.
- Use conventional-style messages (`feat(renderer): ...`, `fix(map): ...`, `docs: ...`,
  `chore: ...`), imperative mood, explaining non-obvious choices in the body.
- **Keep commit attribution accurate:** only add co-author trailers for tools/agents that actually contributed to the commit (never add unrelated tool trailers).
- GitHub repository: `jtpotato/video`.
