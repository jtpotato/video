<!-- @layout Agent guide: workflow, conventions, and compact API cheat sheet -->

# Agents Guide — `video`

This repository is the software stack for generating visualisations for YouTube videos:
a **Bun workspace monorepo** with a custom Canvas2D renderer (`@video/renderer`), a data
library (`@video/data`), and each video as its own project. A video that needs a new
capability changes the library in the same commit and uses it immediately.

**Full API reference:** [docs/api/index.md](docs/api/index.md) — generated per-area pages;
[cheatsheet.md](docs/api/cheatsheet.md) is signatures only. This file is the working-agent
prompt: workflow, conventions, and the compact API cheat sheet.

## Why this stack

- **Custom TypeScript renderer (`@video/renderer`)**: smooth map camera pan/zoom and
  animated overlays.
- **TypeScript**: strict feedback; Canvas2D shared by browser and headless Skia.
- **One draw path, two hosts**: `Frame` wraps Canvas2D — `<canvas>` in the browser,
  `@napi-rs/canvas` (Skia) piped as RGBA into `ffmpeg` offline; video code is host-agnostic.
- **Pure function of time**: `render(frame)` draws from `frame.time` statelessly, so any
  frame renders in isolation (scrub, stills, deterministic export).
- **Bun workspaces**: packages link via `workspace:*`; edits reach all videos immediately.

## Repository layout

See [docs/repository-layout.md](docs/repository-layout.md) — auto-generated tree with optional
`@layout` notes on important files. After adding/renaming files, run `bun run docs:layout`
(CI checks with `bun run lint:layout`).

Distribution: **clone it and edit the source** — `@video/renderer` is not published to npm
(consume a local checkout via `file:`). `"bun"`/`"development"` exports map to `src/*.ts`,
other conditions to `dist/*.js` + `.d.ts` (built by `bun install`).

Legacy: `videos/genshin-visions` is archived (excluded everywhere).

## Fast toolchain

| Concern  | Tool                                  | Why                                                  |
| -------- | ------------------------------------- | ---------------------------------------------------- |
| Runtime  | Bun (pinned in `.bun-version`)        | Runs TS directly; test runner, bundler, dev server   |
| Lint/fmt | Bun built-in (`bunfig.toml`)          | `bun lint` + `bun fmt` (~30ms), no extra deps        |
| Types    | TypeScript 7 native (`tsconfig.json`) | One root typecheck across the repo                   |
| Tests    | `bun test` (`tests/`)                 | Zero config, no extra deps (~300ms)                  |
| Build    | `packages/renderer/src/host/build.ts` | Static preview bundle per project (~30ms)            |
| Library  | `tsc -p tsconfig.build.json`          | Emits ESM + `.d.ts` into `dist/` per package         |
| Dev      | `packages/renderer/src/host/dev.ts`   | `Bun.serve` preview server with scene switcher + HMR |
| CI       | `.github/workflows/ci.yml`            | Renderer-only checks; videos excluded from CI        |

## Commands

From the repository root:

```bash
bun install                 # install workspaces + build @video/renderer/dist
bun run ci                  # full local check: build, lint, typecheck, test, verify active videos
bun run ci:renderer         # renderer-only checks (what GitHub CI runs)
bun run lint                # bun lint + bun fmt --check + AGENTS.md budgets + layout + API docs
bun run lint:agents/layout/api  # AGENTS.md budgets / layout doc / API-doc check
bun run docs:layout / docs:api  # regenerate docs/repository-layout.md / docs/api/ pages
bun run lint:fix            # lint --fix + fmt + regenerate layout/API docs
bun run check / check:changed  # lint + typecheck + test in parallel (changed: affected tests)
bun run typecheck / test / build / verify / bench / dev   # individual steps
bun run dev [project]       # active videos by default; one project on demand
bun run verify --all        # every workspace video, active or not
```

Root scripts touch only `videos.json`'s `active` projects; `bun run <action> <project>`
runs one, `--all` runs all. CI (`ci:renderer`) skips videos; `bun run ci` covers active
videos locally. Commands are project-level (all scenes): `dev` serves one preview with a
scene switcher; `still`/`render`/`verify` process every scene.

Direct CLI (from a video directory, e.g. `videos/map-starter`):
`bun ../../packages/renderer/src/host/cli.ts --still 8` (no entry = every scene in
`scenes.json` or `src/video.ts`; also `--duration 2 --scale 0.5 --out output/draft.mp4`,
`--audio assets/audio.m4a`). `--still <s>` writes `output/still-<s>.png` (or `--png
<path>`) without ffmpeg. Full flags: [docs/api/host-cli.md](docs/api/host-cli.md#cli-reference).

### Lint rules (Power of 10 in spirit)

`bunfig.toml` configures Bun's built-in linter with `curly`, `no-else-return`, `eqeqeq`
(`null: ignore`), `no-throw-literal`, `max-params` (4), `max-lines-per-function` (39), and
`complexity` (8): prefer options objects and small helpers; refactor over `eslint-disable`.
`bun run lint` also checks budgets, layout, and API docs (see [docs/linting.md](docs/linting.md)).

### Verifying a video (preferred agent workflow)

Always verify with `--check --sheet` before considering a visual change done:
`bun run verify <project>` (or `bun ../../packages/renderer/src/host/cli.ts src/video.ts
--check --sheet`).

- `--sheet` renders evenly spaced samples **plus every named timeline marker** into a
  labeled `output/contact-sheet.png` grid (`--samples`, `--cols`, `--tile`, `--times`,
  `--sheet-out`).
- `--check` renders sampled frames twice through an instrumented context, reporting render
  errors, non-finite numbers, non-determinism (fail) and blank frames (warn);
  `--verify-scale 0.5` is faster. `--still <seconds>` inspects one moment.

### Benchmarking renderer performance

`bun run bench` renders six synthetic workloads (`primitives`, `text`, `camera`, `geojson`,
`overlays`, `scenes`) plus `--video <entry>` through headless Skia, reporting
median/p95/mean/fps from timed `renderFrame` calls (readback/ffmpeg excluded). Options:
`--save bench.json`, `--baseline bench.json --max-regression 10`, `--filter geojson,text
--iterations 10 --samples 20`, `--json`, `--warmup n`, `--scale n`. Baseline comparison
exits non-zero past `--max-regression <pct>`; compare on the same machine and scale.
Helpers: `@video/renderer/benchmark`.

## Project rules

- **Commit directly to main**; do not open pull requests unless Joel asks for one.
- **Never commit image assets**: `.gitignore` uses a single `assets/` pattern (every folder
  named `assets` anywhere); code must fall back gracefully when a local asset is absent.
- **Never commit regenerable/large data files** (e.g. `videos/*/src/data/*.json`): the
  library auto-fetches and caches missing data.
- **Benchmark renderer changes when quiet** (`bun run bench --save baseline.json`, then
  `--baseline baseline.json --max-regression 10`).
- **Engine changes: change the renderer directly** — the API needn't stay stable
  (clone-the-repo); **rewriting is free**, prefer the right design.
- **Scenes**: a project folder (`videos/<name>/`) holds multiple independent scene videos,
  each its own video file; scenes are not concatenated into one timeline.
- **Commands run per project, not per scene** (all scenes; preview has a scene switcher).

## Library API (`@video/renderer`)

Use the **compact API** for video code: one import, `f` for the frame, no repeated
`frame.time` / helper arguments. Host helpers live at
`@video/renderer/{preview,render,verify,cli,dev,build,benchmark,osm}`; the CLI is also
exposed as `video-renderer`. **Full reference:** [docs/api/index.md](docs/api/index.md).

### Compact API cheat sheet

```ts
import { timeline, video } from '@video/renderer'; // usually the only imports

const cues = timeline({ intro: 0, zoomEurope: 2.4, drawRoute: 5, outro: ['drawRoute', 5.2] });

export default video({
  duration: 12, // defaults: name 'video', width 1920, height 1080, fps 60
  markers: cues,
  theme: { accent: '#58d5ff' }, // partial Theme override
  audio: 'assets/audio.m4a', // optional; relative to the project dir
  camera: [
    // [time, value, ease?]; time = seconds | marker; value = partial Camera | bbox | bounds
    [0, [-170, -60, 170, 75, 0.04]], // [west, south, east, north, padding?]
    ['zoomEurope', { x: 900, y: 400, zoom: 2 }],
  ],
  render: [
    (f) => f.clear(), // always-on layer
    [0.2, 'outro', (f) => f.text('Title', 90, 110, 68)], // [in, out, draw, fade?]
    ['drawRoute', (f) => f.route(route, { progress: f.tween('drawRoute', 2.6) })],
  ],
});
```

Times in `camera` keys, scene windows, `f.at`, `f.tween`, `f.stagger`, `f.fade`, and
`f.enter` accept seconds **or marker names** (camera names resolve against `video.markers`
via `resolveCameraTimedKeys`; unknown names throw). Layer functions and `f` are
contextually typed (no `Frame`/`VideoSpec` import). Full example: [`videos/map-starter/src/video.ts`](videos/map-starter/src/video.ts).

`f` methods:

| Group  | Methods                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time   | `f.time`, `f.at(name)`, `f.tween(start, duration, ease?)`, `f.stagger(i, start, step, duration)`, `f.fade(in, out?, duration?)`, `f.pulse(period, offset?)`, `f.enter(at, options?)`                                                                                                                                                                                                                                                                                                      |
| Shapes | `f.rect`, `f.roundedRect`, `f.circle`, `f.ellipse`, `f.line`, `f.polyline`, `f.polygon`, `f.arrow`, `f.plate(rect, options?, draw?)`                                                                                                                                                                                                                                                                                                                                                      |
| Text   | `f.text(str, x, y, style?)`, `f.measureText(str, style?)`, `f.placeLabel(at, { primary, secondary }, options?)`                                                                                                                                                                                                                                                                                                                                                                           |
| Map    | `f.geo(data, style?)`, `f.osm(data, options?)`, `f.points(locations, options?)`, `f.grid(options?)`, `f.route(points, options?)`, `f.marker([lon, lat], labelOrOptions, options?)`, `f.pin([lon, lat], labelOrOptions, options?)`, `f.callout([x, y], text, options?)`, `f.peakMarker([lon, lat], options?)`, `f.screen([lon, lat])`, `f.track(points, options?)`, `f.station([lon, lat], labelOrOptions, options?)`, `f.train(points, progress, options?)`, `f.arrival(points, options)` |
| State  | `f.clear(color?)`, `f.withAlpha(a, draw)`, `f.withCamera(camera, draw)`, `f.toScreen(point, camera?)`, `f.image(source, at, size?)` (screen), `f.worldImage(source, at, size?, camera?)` (world), `f.size`, `f.theme`, `f.camera`, `f.ctx`                                                                                                                                                                                                                                                |

Style shorthands (full option objects work everywhere too):

- Bare color string = fill for closed shapes, stroke for paths:
  `f.circle([x, y], 10, '#58d5ff')`, `f.line(a, b, '#fff')`.
- Rect tuples `[x, y, width, height]` are accepted by `rect` / `roundedRect`.
- `ShapeStyle`: `width` aliases `lineWidth`; options: `fill`, `stroke`, `lineWidth`,
  `alpha`, `lineDash`, `lineCap`, `lineJoin`, `shadowColor`, `shadowBlur`, `shadowOffsetX`,
  `shadowOffsetY`.
- `TextStyle`: `f.text(str, x, y, 68)` sets `fontSize`; `size`, `font`, `weight`, `outline`
  alias `fontSize`, `fontFamily`, `fontWeight`, and stroke outline (default
  `theme.background`). Also `color`, `align`, `baseline`, `maxWidth`, `lineHeight`,
  `letterSpacing`, `strokeColor`, `strokeWidth`, `alpha`.
- `MarkerOptions.size` aliases `radius`; `CalloutOptions.size` and
  `GraticuleOptions.width` alias `fontSize` / `lineWidth`.
- Transit: `f.track` draws a rail line (casing/ties opt-in, world-anchored); `f.station`
  draws a badge whose `label` is text or a `PlaceLabel` plate; `f.pin` anchors at its tip
  (`metres` scales with zoom, `image` crops an avatar into the head); `f.train` draws a
  top-down train; `f.arrival` draws track+station+train (or `pin`), then pulses.
  `labelOffset` is map-scaled (`labelOptions: { offsetSpace: 'screen' }` uses screen
  pixels). Options:
  [docs/api/transit-and-pins.md](docs/api/transit-and-pins.md#transit-tracks-stations-trains-and-arrivals).
- Declarative: `transitLine({ points, color, stations })` (station `name`/`label` accept a
  `PlaceLabel`), `basemapLayer`, `worldLayer` (fills `land` when present, strokes shared
  `borders` once), `journeyLayer` (callable; `.state(frame)` returns resolved timing;
  stops take `showBeforeArrival`), `journeyCamera(spec, { span, lookAhead })` (callable;
  `.at(time, viewport?, markers?)`), `bakeOsmBasemap`/`createBakedBasemap` (span/viewport/
  oversample; lazy, memoized), `geologyVideo` (inherits story duration/markers/attribution),
  `placeLabels`/`peakLabels`, `printMapKit`, `routeStops` (snaps to nearest segment
  point), `cameraForSpan`, `fromCenter`, `mixPoint`, `mixColor`, `keyframesPoint`.

Scene windows in `render` (draw order, auto-faded, skipped at 0 opacity): `(f) => ...`,
`[in, draw]` (0.5s fade-in), `[in, out, draw]`, `[in, out, draw, [fadeIn, fadeOut]]`, or
`scene(in, out?, draw)` / `scene({ name?, in?, out?, fadeIn?, fadeOut?, ease? }, draw)`;
`sequence(...layers)` and `reveal(frame, options, draw)` also work.

`theme`: `createTheme(overrides)` returns a `Theme` with `background`, `foreground`, `muted`,
`accent`, `water`, `land`, `border`, `grid`, `plate`, `plateBorder`, `fontSans` (Noto Sans +
Noto Sans KR), `fontMono` (Noto Sans Mono), `fontSize: { title, heading, body, label }`.
Bundled OFL fonts live in `packages/renderer/fonts/` (registered headless, served at `/fonts/`
in preview); `f.plate` draws a frosted-glass plate (blur + tint, border, shadow; fill
fallback). Presets: `lightPrintTheme`/`lightPrintPalette`, `printStationStyle`,
`printPinStyle`, `printCodeStyle`; `loadOptionalImage(source, opts?)` loads with a fallback warning.

Low-level helpers are exported; see [docs/api/index.md](docs/api/index.md) for signatures and options.
Data fetching lives in `@video/data` (`packages/data`), keeping the renderer pure drawing:
`loadWorldMap()`, `loadOsmBasemap` / `loadOsmRoute`, `loadGeology` (KIGAM 1:50k WFS) and
`loadTerrain` (terrarium tiles) auto-fetch and cache data (gitignored
`videos/*/src/data/*.json`) with `attribution` credits; see [docs/osm.md](docs/osm.md) and
[docs/geology-terrain.md](docs/geology-terrain.md). The renderer never imports it.
Caches store metadata (bbox, layers/spec, simplify/precision, relation id, …); mismatches
refetch and legacy files warn once. Loads are memoized (`clearCacheMemo()` resets);
`loadOsmBasemap` accepts `simplify` options, `persistSimplify`, and `precision`.
Geology: `geologyStory()` derives camera, bokeh, and legend, validates legend keys and
label groups, defaults `overview.bounds` to `extent`, and stores duration/markers/viewport/
attribution for `geologyVideo()`; `kigamCategories`/`kigamCategory` are built in.

### Timeline markers & audio sync

Declare narration cues in code with `timeline({ name: seconds })` and pass the result as
`video({ markers })`. Values are absolute seconds or `[name, offset]` relative to another
marker (chains work; cycles throw). Reference markers by name in `f.at`, `f.tween`, scene
windows, camera keys, and `at(video, name)`, or read `cues.drawRoute`.

The browser preview shows scene tabs, markers, play/pause (`Space`), frame stepping
(`←`/`→`), and a scrubbable timeline. With `audioUrl`, playback follows the audio clock;
`renderVideo` muxes `video.audio` (or `--audio`) when present, else silent video
with a warning.

## Creating a new video project

1. `mkdir -p videos/<name>/src` and add `package.json`:

   ```json
   {
     "name": "@video/<name>",
     "private": true,
     "type": "module",
     "scripts": {
       "dev": "bun ../../packages/renderer/src/host/dev.ts --port 5175",
       "build": "bun ../../packages/renderer/src/host/build.ts",
       "render": "bun ../../packages/renderer/src/host/cli.ts",
       "still": "bun ../../packages/renderer/src/host/cli.ts --still 0",
       "verify": "bun ../../packages/renderer/src/host/cli.ts --check --sheet"
     },
     "dependencies": { "@video/renderer": "workspace:*" }
   }
   ```

   Pick a free port for `dev`. No `vite` or per-package `tsconfig.json` — root configs cover
   every workspace package.

2. Register scenes in `scenes.json` (`{ "default": "arrival", "scenes": { "arrival": "src/video.ts" } }`); otherwise it falls back to `src/video.ts`. The preview adds a scene switcher; add `src/main.ts` only for preview options (e.g. `audioUrl`) or override `index.html`.
3. Export `video({ duration, markers, render })` from each scene file; put shared helpers in `src/` (`src/data/`, `src/scenes/`). Project scripts (`dev`, `build`, `still`, `render`, `verify`) run every scene.
4. Add the folder to `active` in `videos.json`, then `bun install`, `bun run ci`, `bun run verify <name>`.

## Extending the library

- Video-specific logic belongs in `videos/<name>/src/`.
- Capabilities that two or more videos need (or that are genuinely general) belong in
  `packages/renderer/src/` with TypeScript types, JSDoc, and tests in `tests/`.
- Document public exports with JSDoc (descriptions, options, defaults, examples), then
  run `bun run docs:api` to regenerate [docs/api/index.md](docs/api/index.md); keep AGENTS.md
  to agent-start essentials.
- Keep `@video/renderer/src/index.ts` browser-safe: never import Node modules or
  `@napi-rs/canvas` outside `src/host/`. Both browser and Skia must be able to run every
  drawing function.
- Avoid Canvas2D features that differ between browsers and Skia (e.g. `ctx.roundRect`);
  use the helpers in `draw/shapes.ts`.
- Keep all animation deterministic from `frame.time`; no `Math.random()` at render time.
  Use seeded PRNGs or precomputed data for scatter/jitter effects.

## Git & commit workflow (required for all agents)

Make **regular, scoped commits** at logical milestones (library primitive, demo scene,
docs, bug fix) — not one giant final commit.

- Before committing, run `bun install` (if dependencies changed) and `bun run ci`.
- Stage only intentional files. Never commit `node_modules/`, `output/`, `dist/`,
  `.DS_Store`, or temporary files.
- Use clear conventional-style messages (`feat(renderer): ...`, `fix(map): ...`,
  `docs: ...`, `chore: ...`), imperative mood, and explain non-obvious choices in the body
  when helpful.
- **Keep commit attribution accurate:** only add co-author trailers for tools/agents that actually contributed to the commit (never add unrelated tool trailers).
- The repository on GitHub is `jtpotato/video` (renamed from `videos-2024`).
