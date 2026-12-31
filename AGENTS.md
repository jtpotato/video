<!-- @layout Agent guide: workflow, conventions, and compact API cheat sheet -->

# Agents Guide — `video`

Bun workspace monorepo for YouTube visualisations: a custom Canvas2D renderer
(`@video/renderer`), a data library (`@video/data`), and each video as its own project.
A video that needs a new capability changes the library in the same commit and uses it
immediately.

**Reference:** [docs/index.md](docs/index.md) is generated from code and examples — commands,
CLI flags, API signatures, OSM layers, and the layout tree. Never hand-edit `docs/`;
regenerate with `bun run docs`.

## Why this stack

- **One draw path, one host**: `Frame` wraps Canvas2D — the browser page for preview,
  stills, smoke checks, and export (headless Chrome + WebGL grade + WebCodecs H.264,
  muxed by `ffmpeg`); video code is host-agnostic and tests use the mock context.
- **Pure function of time**: `render(frame)` draws from `frame.time` statelessly, so any
  frame renders in isolation (scrub, stills, deterministic export).
- **Lazy scene definitions**: `defineScene({ name, data, build })` keeps loaders lazy, so
  importing a scene or data module never fetches at top level.

## Documentation flows from code

Code is the only source of truth. Writers describe _why_ and _how_ in prose; everything
mechanical is generated so it cannot drift:

- `docs/reference/commands.md` ← `package.json` scripts + `scripts/command-docs.ts`
- `docs/reference/cli.md` ← the `cli-flags.ts` modules that also drive each CLI's `--help`
- `docs/reference/api.md` ← package export maps and source declarations
- `docs/reference/osm.md` ← `OSM_LAYERS`, `OSM_STYLES`, `OSM_LAYER_QUERIES`
- `docs/examples/` ← runnable `examples/` (title, summary, source, verified frames)
- `docs/repository-layout.md` ← `git ls-files` + `@layout` header comments

When adding code, add the `@layout` note, the CLI flag metadata, or the script description
at the source; then run `bun run docs`. `bun run lint:docs` fails on stale output. Hand-written
docs (`README.md`, `AGENTS.md`, package READMEs) link to the generated reference instead
of copying tables, flags, signatures, or layer lists.

Distribution is **clone and edit the source** —
`@video/renderer` is not on npm (consume a local checkout via `file:`); `"bun"`/
`"development"` exports map to `src/*.ts`, other conditions to `dist/*.js` + `.d.ts`.
`videos/genshin-visions` is archived.

## Fast toolchain

Bun (`.bun-version`) runs TS directly as runtime, linter (`bunfig.toml`), formatter
(`bun fmt`, ~30ms), test runner, and bundler; TypeScript 7 gives one root typecheck, and
`tsc -p tsconfig.build.json` emits each package's `dist/`. Preview bundles come from
`host/build.ts`, the preview server from `host/dev.ts`; GitHub CI (`.github/workflows/ci.yml`)
runs only `ci:github`.

## Commands

Run `bun run help` for every root script, the demo/video workflow commands, each CLI's
`--help` path, and generated references; it is built from `package.json` and
`scripts/command-docs.ts`, so it stays current. Reference:
[docs/reference/commands.md](docs/reference/commands.md),
[docs/reference/cli.md](docs/reference/cli.md),
[docs/reference/api.md](docs/reference/api.md).

Root scripts touch only `videos.json`'s `active` projects; `bun run <action> <project>`
runs one, `--all` runs all. Commands are project-level (all scenes); `dev` serves one
preview with a scene switcher. Direct CLI (from a video directory):
`bun ../../packages/renderer/src/host/cli.ts --still 8` (no entry = every scene in
`scenes.json` or `src/video.ts`); `--help` lists every flag.

### Lint rules (Power of 10 in spirit)

`bunfig.toml` configures Bun's built-in linter with `curly`, `no-else-return`, `eqeqeq`
(`null: ignore`), `no-throw-literal`, `max-params` (4), `max-lines-per-function` (39), and
`complexity` (8): prefer options objects and small helpers; refactor over `eslint-disable`.
`bun run lint` also checks budgets, layout, and generated docs.

### Verifying a video (preferred agent workflow)

Default loop: `bun run verify [target...] [--changed [base]]` = cheap gates
(`bun run check`: lint incl. docs, typecheck, tests) + fast render smoke on the scenes
affected by `git diff` vs base (project files → that project's scenes; `packages/`,
`scripts/`, root configs → representative demo scenes). Smoke renders 5
full-res sampled frames per scene through the browser host and asserts each renders
without error, finite size, non-blank (`bun run smoke <target>`, `bun run demo:smoke
<name>`, `--all`, `--list`). Legacy probe/sweep/label rules are opt-in via `--audit`
(writes contact sheets). Before main moves run
`bun run bench:suite` (city-sun, earth-at-night, quake-film, map-styles browser export,

> =60 fps). CI runs cheap gates only (no browser). `--still <seconds>` inspects one
> moment. Fixture tests use `@video/renderer/testing` (`createMockContext`,
> `captureFrame`, `captureScene`, `frameAt`, `sceneCameraAt`, `drawnTexts`, `pinTip`) with
> fixtures under `tests/fixtures/`; data-backed tests skip without caches. See
> `packages/renderer/src/testing/index.ts` and `examples/`.

### Benchmarking renderer performance

`bun run bench --video <entry>` measures frames through the browser frame host,
reporting median/p95/mean/fps plus the export pipeline line. Options:
`--save bench.json`, `--baseline bench.json --max-regression 10`, `--filter video:<name>
--iterations 10 --samples 20`, `--min-fps 60`, `--json`, `--warmup n`, `--scale n`;
comparison exits non-zero past `--max-regression <pct>`.

## Project rules

- **No docstrings/JSDoc** — encode decisions in types, tests, and runnable `examples/`.
- **Commit directly to main**; no pull requests unless Joel asks.
- **Never commit image assets** (`.gitignore` ignores every `assets/` folder, including
  `demos/<scene>/assets/` and `videos/<name>/assets/`); code falls back when absent.
- **Never commit regenerable data** (`src/data/*.json` under `videos/` and `demos/`):
  fetch with the data CLI (`bun run data:fetch <project>`). Writes go to both the
  gitignored worktree `src/data/` file and the shared store at `~/.cache/video/data`
  (`VIDEO_DATA_CACHE` overrides); reads prefer the worktree override, then the store.
  Cache filenames are content-addressed (`<kind>-<paramsHash>.json`).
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
also exposed as `video-renderer`.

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

`f` methods and every exported symbol/signature are indexed in
[docs/reference/api.md](docs/reference/api.md); per-feature usage lives in
[`examples/`](examples/) and [docs/examples/index.md](docs/examples/index.md).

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
  options in `packages/renderer/src/map/transit.ts`.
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

Data lives in `@video/data`; **fetching is a CLI step**.
Declare lazy `datasets(import.meta.url)` descriptors in `defineScene({ data })`, then
run `bun run data:fetch <project>` (or `video-data fetch <project>`) to download and
adapt them into content-addressed cache files (`<kind>-<paramsHash>.json`). Writes go to
both the gitignored worktree `src/data/<file>` and the shared store
(`~/.cache/video/data`, or `VIDEO_DATA_CACHE`); reads prefer the worktree override, then
the store. `data:status` / `data:adapt` / `data:clean` inspect, re-adapt, or clear caches
(`data:clean --store` clears the shared store); `data:cache --from <checkout>` seeds the
store. Scene assets live under `demos/<scene>/assets/` and `videos/<name>/assets/`
(gitignored); dev and render hosts serve `/src/data/<file>` and `/assets/<file>` from the
active scene's base dir with store fallback. Flags are in
[docs/reference/cli.md](docs/reference/cli.md). Renders read cache only; missing-data
errors name the command to populate the store.
Legacy loaders (`loadOsmBasemap`, `loadOsmRoute`, `loadGeology`, `loadTerrain`,
`loadWorldMap`, route helpers) still auto-fetch and cache with `attribution`;
`dataFile`/`dataDir` resolve `src/data/` paths.
Attributed data drawn through `basemapLayer`, `worldLayer`, `transitLine`,
`journeyLayer`, `geologyVideo`, `createBakedBasemap`, `f.osm`, `f.geo`, `f.points` is
credited automatically; `f.credit()`/`f.drawCredits()` and `credit` cover manual credits.
Layer and style tables are in [docs/reference/osm.md](docs/reference/osm.md).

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
Fixture tests use `@video/renderer/testing` (mock context, no real canvas).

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
   Project scripts run every scene; [`videos/map-starter`](videos/map-starter) is the reference scene.
4. Add the folder to `active` in `videos.json`, then `bun install`, `bun run ci:local`,
   `bun run verify <name>`.

## Extending the library

- Video-specific logic belongs in `videos/<name>/src/`; capabilities two or more videos
  need belong in `packages/renderer/src/` with types, tests, and an example.
- Add or extend an `examples/<name>.ts` example instead of JSDoc; `bun run docs`
  regenerates `docs/` from code and examples (`lint:docs` checks drift). Add a `@layout`
  header comment and CLI flag metadata to new source files.
- Keep `@video/renderer/src/index.ts` browser-safe: never import Node modules outside
  `src/host/`. Avoid Canvas2D features that differ between engines (e.g. `ctx.roundRect`);
  use the helpers in `draw/shapes.ts`.
- Keep all animation deterministic from `frame.time`; no `Math.random()` at render time.
  Use seeded PRNGs or precomputed data for scatter/jitter effects.

## Git & commit workflow (required for all agents)

Make **regular, scoped commits** at logical milestones (library primitive, demo scene,
docs, bug fix) — not one giant final commit.

- Before committing, run `bun install` (if dependencies changed) and `bun run ci:local`.
- Stage only intentional files. Never commit `node_modules/`, `output/`, `dist/`,
  `.DS_Store`, or temporary files.
- Use conventional-style messages (`feat(renderer): ...`, `fix(map): ...`, `docs: ...`,
  `chore: ...`), imperative mood, explaining non-obvious choices in the body.
- **Keep commit attribution accurate:** only add co-author trailers for tools/agents that actually contributed to the commit (never add unrelated tool trailers).
- GitHub repository: `jtpotato/video`.
