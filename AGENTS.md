<!-- @layout Agent guide: API reference, workflow, and commit conventions -->

# Agents Guide — `video`

This repository is the software stack for generating visualisations for YouTube videos.
It is a **Bun workspace monorepo** containing a custom canvas rendering library and each
video as a separate project, so a video that needs a new capability can change the library
in the same commit / branch and immediately use it.

## Why this stack

- **Custom TypeScript renderer (`@video/renderer`)**: map views need smooth camera pan/zoom
  and animated overlays, so we own camera, timeline, projection, and drawing.
- **TypeScript**: strict compiler feedback; Canvas2D is shared by browser preview and headless Skia.
- **One draw path, two hosts**: `Frame` wraps Canvas2D — `<canvas>` in the browser,
  `@napi-rs/canvas` (Skia) piped as RGBA into `ffmpeg` offline; video code is host-agnostic.
- **Pure function of time**: `render(frame)` draws from `frame.time` with no state, so any
  frame renders in isolation for scrubbing, stills, and deterministic 60fps export.
- **Bun workspaces**: `@video/renderer` links via `workspace:*`; library edits reach all videos immediately.

## Repository layout

See [docs/repository-layout.md](docs/repository-layout.md) — auto-generated tree with optional
`@layout` notes on important files. After adding/renaming files, run `bun run docs:layout`
(CI checks with `bun run lint:layout`).

Distribution: **clone it (or use it as a GitHub template) and edit the source** — videos
and renderer evolve together. `@video/renderer` is also publishable: `"bun"`/`"development"`
exports map to `src/*.ts`; other conditions to `dist/*.js` + `.d.ts` (built by `bun install` /
`prepublishOnly`).

Legacy: `videos/genshin-visions` is archived and excluded from workspaces, lint, typecheck,
and root scripts; extend `@video/renderer` instead.

## Fast toolchain

| Concern  | Tool                                  | Why                                                        |
| -------- | ------------------------------------- | ---------------------------------------------------------- |
| Runtime  | Bun (pinned in `.bun-version`)        | Runs TS directly; test runner, bundler, dev server         |
| Lint/fmt | Bun built-in (`bunfig.toml`)          | `bun lint` + `bun fmt` (~30ms), no extra deps              |
| Types    | TypeScript 7 native (`tsconfig.json`) | One root typecheck across packages, videos, tests, scripts |
| Tests    | `bun test` (`tests/`)                 | Zero config, no extra deps (~300ms)                        |
| Build    | `packages/renderer/src/host/build.ts` | Static preview bundle per video (~30ms)                    |
| Library  | `tsc -p tsconfig.build.json`          | Emits ESM + `.d.ts` into `dist/` for npm/Node              |
| Dev      | `packages/renderer/src/host/dev.ts`   | `Bun.serve` preview page + HMR + static assets             |
| CI       | `.github/workflows/ci.yml`            | Bun version + dependency cache; checks in parallel         |

## Commands

From the repository root:

```bash
bun install                 # install workspaces + build @video/renderer/dist
bun run ci                  # build, then lint + typecheck + test + verify in parallel (~1.2s)
bun run lint                # bun lint + bun fmt --check + AGENTS.md budgets
bun run lint:agents         # AGENTS.md line (<300) + token (<=5000) budgets
bun run lint:fix            # bun lint --fix + bun fmt
bun run typecheck / test / build / verify / bench / dev   # individual steps and servers
bun run active              # list active videos from videos.json
bun run dev [project]       # active videos by default; one project on demand
bun run verify --all        # every workspace video, active or not
bun --filter @video/map-starter dev|still|render  # preview, single PNG frame, full MP4
```

Root scripts (`dev`, `still`, `render`, `verify`, `build`) only touch `videos.json`'s
`active` projects; `bun run <action> <project>` runs one project; `--all` runs every
workspace video. CI covers active videos. Commands are project-level: `dev` serves one
preview with a scene switcher, and `still`/`render`/`verify` process every scene.

Direct CLI (from a video directory, e.g. `videos/map-starter`):
`bun ../../packages/renderer/src/host/cli.ts --still 8` (no entry = every scene in
`scenes.json` or `src/video.ts`; also `--duration 2 --scale 0.5 --out output/draft.mp4`,
`--start 3 --duration 4 --fps 30 --crf 20`, `--audio assets/audio.m4a`). `--still <s>`
writes `output/still-<s>.png` (or `--png <path>`) without ffmpeg.

### Lint rules (Power of 10 in spirit)

`bunfig.toml` configures Bun's built-in linter with control-flow and size rules inspired by
JPL's Power of 10: `curly`, `no-else-return`, `eqeqeq` (`null: ignore`),
`no-throw-literal` (explicit control flow, strict equality, real `Error` objects), and
`max-params` (4), `max-lines-per-function` (39), `complexity` (8) (locally reviewable
functions; prefer options objects and small helpers). Bun's default rules also run;
`bun lint --type-aware` adds type-checked rules on demand. Prefer refactoring over
`eslint-disable`; any exception must be narrow and justified. `bun run lint` also checks
this file's budgets (under 300 lines, at most 5000 `cl100k_base` tokens) via
`scripts/check-agents-lines.ts` and `scripts/check-agents-tokens.ts`, and runs in
`bun run ci` so every commit is checked. See [docs/linting.md](docs/linting.md).

### Verifying a video (preferred agent workflow)

Always verify with `--check --sheet` before considering a visual change done:
`bun --filter @video/<name> verify` (or `bun ../../packages/renderer/src/host/cli.ts
src/video.ts --check --sheet`).

- `--sheet` renders evenly spaced samples **plus every named timeline marker** into a
  labeled `output/contact-sheet.png` grid (`--samples`, `--cols`, `--tile`, `--times`, `--png`).
- `--check` renders sampled frames twice through an instrumented Canvas2D context and reports
  render errors, non-finite numbers, non-determinism (errors, non-zero exit), and blank
  frames (warnings); `--verify-scale 0.5` is faster. `--still <seconds>` inspects one moment.

### Benchmarking renderer performance

`bun run bench` renders six synthetic workloads (`primitives`, `text`, `camera`, `geojson`,
`overlays`, `scenes`) plus any `--video <entry>` through headless Skia, reporting
median/p95/mean/fps from timed `renderFrame` calls (readback and ffmpeg excluded). Options:
`--save bench.json`, `--baseline bench.json --max-regression 10`, `--filter geojson,text
--iterations 10 --samples 20`, `--json`, `--warmup n`, `--scale n`. Baseline comparison
prints per-case median deltas, lists added/removed cases, and exits non-zero past
`--max-regression <pct>`; compare on the same machine and scale. Programmatic helpers live
at `@video/renderer/benchmark` (`runBenchmarks`, `compareReports`, `defaultBenchmarks`,
`benchmarkVideo`).

## Library API (`@video/renderer`)

Use the **compact API** for video code: one import, `f` for the frame, no repeated
`frame.time` / helper arguments. Host helpers live at `@video/renderer/{preview,render,verify,cli,dev,build,benchmark,osm}`;
the CLI is also exposed as `video-renderer`.

### Compact API cheat sheet

```ts
import { video } from '@video/renderer'; // the only import most videos need

import timeline from '../timeline.json';

export default video({
  duration: 12, // defaults: name 'video', width 1920, height 1080, fps 60
  markers: timeline,
  theme: { accent: '#58d5ff' }, // partial Theme override
  audio: 'assets/audio.m4a', // optional; relative to the video dir
  camera: [
    // [time, value, ease?]; value = partial Camera | bbox | bounds
    [0, [-170, -60, 170, 75, 0.04]], // [west, south, east, north, padding?]
    ['zoomEurope', { x: 900, y: 400, zoom: 2 }],
  ],
  render: [
    (f) => f.clear(), // always-on layer
    [0.2, 'outro', (f) => f.text('Title', 90, 110, 68)], // [in, out, draw, fade?]
    ['drawRoute', (f) => f.route(route, f.tween('drawRoute', 2.6))],
  ],
});
```

Times in `camera`, scene windows, `f.at`, `f.tween`, `f.stagger`, and `f.fade` accept
seconds **or timeline marker names**. Layer functions and their `f` parameter are
contextually typed, so no `Frame` or `VideoSpec` import is needed. See
[`videos/map-starter/src/video.ts`](videos/map-starter/src/video.ts) for a full example.

`f` methods:

| Group  | Methods                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time   | `f.time`, `f.at(name)`, `f.tween(start, duration, ease?)`, `f.stagger(i, start, step, duration)`, `f.fade(in, out?, duration?)`, `f.pulse(period, offset?)`                                                                                                                                                                                                                                                                                                            |
| Shapes | `f.rect`, `f.roundedRect`, `f.circle`, `f.ellipse`, `f.line`, `f.polyline`, `f.polygon`, `f.arrow`, `f.plate(rect, options?, draw?)`                                                                                                                                                                                                                                                                                                                                   |
| Text   | `f.text(str, x, y, style?)`, `f.measureText(str, style?)`                                                                                                                                                                                                                                                                                                                                                                                                              |
| Map    | `f.geo(data, style?)`, `f.osm(data, options?)`, `f.points(locations, options?)`, `f.grid(options?)`, `f.route(points, progressOrOptions, options?)`, `f.marker([lon, lat], labelOrOptions, options?)`, `f.pin([lon, lat], labelOrOptions, options?)`, `f.callout([x, y], text, options?)`, `f.screen([lon, lat])`, `f.track(points, options?)`, `f.station([lon, lat], labelOrOptions, options?)`, `f.train(points, progress, options?)`, `f.arrival(points, options)` |
| State  | `f.clear(color?)`, `f.withAlpha(a, draw)`, `f.withCamera(camera, draw)`, `f.toScreen(point, camera?)`, `f.image(source, at, size?)`, `f.size`, `f.theme`, `f.camera`, `f.ctx`                                                                                                                                                                                                                                                                                          |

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
- Transit: `f.track(points, { color, width, progress, alpha, casing?, ties?, tieSpacing?, glow? })`
  draws one thick rail line (casing/ties opt-in, spaced in metres and world-anchored; glow off by
  default). `f.station(location, label?, { code, radius, fill?, dotColor?, ringWidth?, codeStyle?, pulse?, halo?, glow? })` draws a
  badge (halo/glow opt-in). `f.pin(location, label?, { size?, metres?, color?, ring?, ringWidth?, pulse?, glow?, shadow?, image?,
labelOffset?, labelStyle? })` draws a location pin anchored at its tip; `metres` scales with camera
  zoom and `image` center-crops an avatar into the pin head (replaces the hole). `f.train(points,
progress, { length, width, cars, glow? })` draws a top-down train (glow default 0). `f.arrival(points,
options)` draws track + station + train (or `pin`) from `from` (0..1, default 0) to the end,
  stopping a train `stopBefore` screen px short (ignored for `pin`, whose tip lands on the station
  beneath the badge), then pulsing; options also include `start`, `duration`, `ease`, `arrivalPulse`,
  `label`, `code`, `track` (`false` skips the track stroke), `pin`, `train`, `station`. `f.marker` accepts `glow: false`.

Scene windows in `render` (composed in draw order, faded automatically, skipped when
opacity is 0): `(f) => ...` (always on), `[in, draw]` (fade in at `in`, default 0.5s),
`[in, out, draw]` (fade out starting at `out`), `[in, out, draw, [fadeIn, fadeOut]]` for
explicit fades, or `scene(in, out?, draw)` /
`scene({ name?, in?, out?, fadeIn?, fadeOut?, ease? }, draw)` for named scenes.
`sequence(...layers)` and `reveal(frame, options, draw)` also work.

`theme`: `createTheme(overrides)` returns a `Theme` with `background`, `foreground`, `muted`,
`accent`, `water`, `land`, `border`, `grid`, `plate`, `plateBorder`, `fontSans` (Noto Sans +
Noto Sans KR), `fontMono` (Noto Sans Mono), `fontSize: { title, heading, body, label }`.
Bundled OFL fonts live in `packages/renderer/fonts/` (registered headless, served at `/fonts/`
in preview); `f.plate` draws a frosted-glass backdrop (blurred canvas + tint, hairline border, shadow; fill fallback).

### Low-level functions (still exported)

All drawing helpers are pure functions of time, available when you need explicit control or
custom easing:

- Easing: `linear`, `smoothstep`, `easeInQuad`, `easeOutQuad`, `easeInOutQuad`,
  `easeInCubic`, `easeOutCubic`, `easeInOutCubic`, `easeOutQuart`, `easeInOutQuint`,
  `easeOutBack`; `tween(time, start, duration, ease?)`, `animate`, `keyframes`,
  `fadeWindow`, `stagger`, `pulse`, `clamp01`, `lerp`.
- Camera (`core/camera.ts`): `Camera = { x, y, zoom, rotation }`,
  `cameraKeyframes(time, frames, defaultEase?, viewport?)` with `{ at, value, ease? }` or
  `[at, value, ease?]` keys; `worldToScreen`, `screenToWorld`, `applyCamera`, `lerpCamera`,
  `fitBounds`, `identityCamera`. Zoom interpolates geometrically.
- Map (`map/*`): `[lon, lat]` degrees → Web Mercator (`WORLD_SIZE = 4096`) via
  `lonLatToWorld`, `worldToLonLat`, `lonLatToBounds`, `cameraForBounds`, `geometryBounds`;
  `drawGeoJSON`, `drawOsm`, `drawPoints`, `asGeoJSON`, `drawGraticule`, `drawMarker`,
  `drawRoute`, `pointAlongRoute`, `locationToScreen`, `drawCallout`, `buildPathGraph`,
  `solvePath`, `walkPath` (pathfinding). GeoJSON stroke widths are **screen pixels** (÷ `camera.zoom`).

`videos/map-starter/src/data/world.ts` loads `world-atlas` TopoJSON with `topojson-client`
(`feature()`/`mesh()`) and passes it to `f.geo`; copy that pattern for offline vector maps.

For OSM basemaps and transit routes, see [docs/osm.md](docs/osm.md): one fetch command plus `f.osm` / `f.points`.

### Timeline markers & audio sync

Keep narration timestamps in `videos/<name>/timeline.json` and import it in `video.ts` as
`markers` so they can be adjusted without touching animation code. Use `at(video, 'drawRoute')`
for seconds (throws if missing), or prefer `f.at('drawRoute')` / `f.tween('drawRoute', 1.5)`
inside a layer.

The browser preview shows scene tabs for multi-scene projects, marker buttons, play/pause
(`Space`), frame stepping (`←`/`→`), and a frame-accurate scrubber. If `audioUrl` is passed
to `mountPreview`, playback follows the audio element's clock. `renderVideo` (headless)
muxes `video.audio` (or `--audio`) when the file exists, else falls back to silent video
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

2. Register scenes in `scenes.json` (`{ "default": "arrival", "scenes": { "arrival": "src/video.ts", "walk": "src/walk.ts" } }`); without it the project falls back to `src/video.ts`. The generated preview imports every scene with a scene switcher; add `src/main.ts` only for preview options (e.g. `audioUrl`), or a custom `index.html` override.
3. Add `timeline.json` with named timestamps and each scene file exporting `video({ duration, markers, render })` as default. Put video-specific data/helpers in `src/` (e.g. `src/data/`, `src/scenes/`). Scenes are independent videos sharing `src/` modules; project scripts (`dev`, `build`, `still`, `render`, `verify`) run the whole project and the CLI iterates every registered scene.
4. Add the folder name to `active` in `videos.json` (root scripts and CI only touch active projects), then `bun install`, `bun run ci`, and `bun run verify <name>`.

## Extending the library

- Video-specific logic belongs in `videos/<name>/src/`.
- Capabilities that two or more videos need (or that are genuinely general) belong in
  `packages/renderer/src/` with TypeScript types, JSDoc, and an update to this file's API
  section.
- Keep `@video/renderer/src/index.ts` browser-safe: never import Node modules or
  `@napi-rs/canvas` outside `src/host/`. Both browser and Skia must be able to run every
  drawing function.
- Avoid Canvas2D features that differ between browsers and Skia (e.g. `ctx.roundRect`);
  use the helpers in `draw/shapes.ts`.
- Keep all animation deterministic from `frame.time`; no `Math.random()` at render time.
  Use seeded PRNGs or precomputed data for scatter/jitter effects.

## Git & commit workflow (required for all agents)

Make **regular, properly scoped commits** as work progresses — do not leave a whole
session's changes as one giant uncommitted diff or one giant final commit. Commit at
logical milestones: library primitive added, demo scene working, docs updated, bug fixed.

- Before committing, run `bun install` (if dependencies changed) and `bun run ci` (lint,
  typecheck, tests, build, frame verification).
- Stage only intentional files. Never commit `node_modules/`, `output/`, `dist/`,
  `.DS_Store`, or temporary files.
- Use clear conventional-style messages (`feat(renderer): ...`, `fix(map): ...`,
  `docs: ...`, `chore: ...`), imperative mood, and explain non-obvious choices in the body
  when helpful.
- **Always include the commit trailer** `Co-authored-by: OpenCode
<opencode-agent[bot]@https://github.com>` (e.g. `git commit -m "feat(map): add overlays
... \n\nCo-authored-by: OpenCode <opencode-agent[bot]@https://github.com>"`).
- The repository on GitHub is `jtpotato/video` (renamed from `videos-2024`).
