# Agents Guide — `video`

This repository is the software stack for generating visualisations for YouTube videos.
It is a **Bun workspace monorepo** containing our own custom canvas rendering library
and each video as a separate project, so a video that needs a new capability can change
the library in the same commit / branch and immediately use it.

## Why this stack

- **Custom TypeScript renderer (`@video/renderer`)**, not an off-the-shelf animation
  framework. Our videos need map views with smooth camera pan/zoom and animated
  geographic overlays; a generic 2D scene graph gets in the way. We own the camera,
  timeline, projection, and drawing primitives.
- **TypeScript**: strict compiler feedback makes AI-authored code reliable and
  refactorable, and Canvas2D is a shared API between the interactive browser preview
  and headless Skia rendering.
- **One draw path, two hosts**: `Frame` wraps Canvas2D. The browser preview uses a
  normal `<canvas>`, and offline rendering uses `@napi-rs/canvas` (Skia) piped as
  raw RGBA into `ffmpeg`. Video code has no knowledge of which host runs it.
- **Pure function of time**: a video's `render(frame)` receives `frame.time` (seconds)
  and draws everything from it. No accumulated mutable animation state. Any frame can
  be rendered in isolation, which is what makes scrubbing, still-frame checks, and
  deterministic 60fps export work.
- **Bun workspaces**: `@video/renderer` is linked into every video project via
  `workspace:*`; editing the library changes all videos immediately.

## Repository layout

```text
video/
├── README.md                 # public overview, installation, quick start, modding
├── LICENSE                   # MIT
├── agents.md                 # this file — stack docs, library API, workflow
├── package.json              # Bun workspaces + root scripts (+ renderer build on install)
├── tsconfig.base.json        # shared strict TS compiler options + "bun" export condition
├── tsconfig.json             # single root TS7 typecheck across active packages + tests
├── bunfig.toml               # built-in bun lint + bun fmt rules and options
├── docs/linting.md           # lint/format migration writeup and benchmarks
├── .github/workflows/ci.yml  # parallel CI checks
├── tests/                    # bun test suite (unit + Skia smoke checks)
├── packages/
│   └── renderer/             # @video/renderer — publishable rendering library
│       ├── package.json      # exports (bun src / dist JS + d.ts), bin, build script
│       ├── tsconfig.build.json # emits dist/*.js + dist/*.d.ts for npm/Node consumers
│       └── src/
│           ├── index.ts              # public API (core, draw, map)
│           ├── core/                 # animation.ts, camera.ts, frame.ts, scene.ts, video.ts
│           ├── draw/                 # shapes.ts, text.ts, theme.ts
│           ├── map/                  # projection.ts, geojson.ts, overlay.ts
│           └── host/                 # preview.ts, render.ts, cli.ts, dev.ts, verify.ts, benchmark.ts
└── videos/
    ├── map-starter/          # reference video: map view + route + markers
    │   ├── index.html        # browser preview page
    │   ├── timeline.json     # named audio-sync markers (seconds)
    │   └── src/video.ts      # default-exported VideoSpec
    └── genshin-visions/      # LEGACY, FROZEN Motion Canvas project — do not extend
```

Distribution note: the primary way to use this repo is to **clone it (or use it as a
GitHub template) and edit the source** — videos and renderer internals are meant to
evolve together in one commit. `@video/renderer` is also publishable for consumers
who only need the existing API. Its `exports` map the `"bun"` condition to
`src/*.ts` (so Bun and local `tsc` see edits immediately) and other conditions to
compiled `dist/*.js` + `dist/*.d.ts` (built by `bun install` / `prepublishOnly`).

Legacy note: `videos/genshin-visions` is an archived Motion Canvas video kept only as
historical reference. It is excluded from workspace installation (`!videos/genshin-visions`),
linting, typechecking, and active scripts (`@video/*` filters). Do not add new features
there; add reusable capabilities to `@video/renderer` instead.

## Fast toolchain

| Concern  | Tool                                   | Why                                                                    |
| -------- | -------------------------------------- | ---------------------------------------------------------------------- |
| Runtime  | Bun (pinned in `.bun-version`)         | Runs TypeScript directly; built-in test runner, bundler and dev server |
| Lint/fmt | Bun built-in (`bunfig.toml`)           | `bun lint` + `bun fmt` (~30ms), no extra dev dependency                |
| Types    | TypeScript 7 native (`tsconfig.json`)  | One root typecheck across all active packages and tests (~150ms)       |
| Tests    | `bun test` (`tests/`)                  | Zero config, zero extra dependencies (~300ms)                          |
| Build    | `bun build ./index.html --outdir dist` | Static preview bundle per video (~30ms), no Vite                       |
| Library  | `tsc -p tsconfig.build.json`           | Emits `@video/renderer` ESM + `.d.ts` into `dist/` for npm/Node        |
| Dev      | `packages/renderer/src/host/dev.ts`    | `Bun.serve` HTML bundle with live bundling + static assets             |
| CI       | `.github/workflows/ci.yml`             | Bun version + dependency cache; all checks in parallel                 |

## Commands

From the repository root:

```bash
bun install                 # install active workspaces + build @video/renderer/dist
bun run ci                  # build, then lint + typecheck + test + verify in parallel (~1.2s)
bun run lint                # bun lint + bun fmt --check (lint, format, import order)
bun run lint:fix            # bun lint --fix + bun fmt
bun run typecheck           # TS7 native single-pass typecheck
bun run test                # bun test
bun run build               # bun build for all active videos
bun run verify              # frame verification + contact sheets for all active videos
bun run bench               # renderer performance benchmark suite
bun run dev                 # run all active video preview servers (or --filter)
bun --filter @video/map-starter dev
bun --filter @video/map-starter still          # render a single PNG frame
bun --filter @video/map-starter render         # render full MP4 (60fps, H.264)
```

Direct CLI (from a video directory, e.g. `videos/map-starter`):

```bash
bun ../../packages/renderer/src/host/cli.ts src/video.ts --still 8
bun ../../packages/renderer/src/host/cli.ts src/video.ts --duration 2 --scale 0.5 --out output/draft.mp4
bun ../../packages/renderer/src/host/cli.ts src/video.ts --start 3 --duration 4 --fps 30 --crf 20
bun ../../packages/renderer/src/host/cli.ts src/video.ts --audio assets/audio.m4a
```

`--still <seconds>` writes `output/still-<seconds>.png` (or `--png <path>`) without
running ffmpeg.

### Lint rules (Power of 10 in spirit)

`bunfig.toml` configures Bun's built-in linter with control-flow and size rules
inspired by JPL's Power of 10, adapted for TypeScript:

- `curly`, `no-else-return`, `eqeqeq` (`null: ignore`), `no-throw-literal`:
  explicit control flow, strict equality, real `Error` objects.
- `max-params` (4), `max-lines-per-function` (39), `complexity` (8): locally
  reviewable functions. Prefer options objects over long positional parameter
  lists and split complex drawing or host logic into small helpers.

Bun's default rules also run (ESLint + typescript-eslint recommended);
`bun lint --type-aware` adds type-checked rules on demand. Prefer refactoring over
`eslint-disable`; any exception must be narrow and justified. `bun run lint` runs
in `bun run ci`, so every commit is checked. See [docs/linting.md](docs/linting.md)
for the rule mapping, commands, and benchmark results.

### Verifying a video (preferred agent workflow)

Always verify with `--check --sheet` before considering a visual change done:

```bash
bun --filter @video/<name> verify
# or directly:
bun ../../packages/renderer/src/host/cli.ts src/video.ts --check --sheet
```

- `--sheet` renders evenly spaced samples **plus every named timeline marker** into a
  single labeled `output/contact-sheet.png` (grid) so you can inspect the whole
  timeline in one image. Options: `--samples n`, `--cols n`, `--tile n`, `--times 0,2,4`, `--png path`.
- `--check` renders sampled frames twice through an instrumented Canvas2D context and
  reports render errors, non-finite numbers, non-determinism (errors, non-zero exit),
  and uniform/blank frames (warnings). Use `--verify-scale 0.5` for faster checks.
- `--still <seconds>` remains useful for inspecting one exact moment at full resolution.

### Benchmarking renderer performance

`bun run bench` renders six deterministic synthetic workloads through the same
headless Skia path as production export (`primitives`, `text`, `camera`, `geojson`,
`overlays`, `scenes`), plus any real video passed with `--video`. It warms up each
case, then reports median, p95, mean, and fps from timed `renderFrame` calls
(framebuffer readback and ffmpeg encoding are excluded):

```bash
bun run bench                         # default workloads (~1s)
bun run bench -- --save bench.json    # save a baseline report
bun run bench -- --baseline bench.json --max-regression 10
bun run bench -- --filter geojson,text --iterations 10 --samples 20
bun run bench -- --video videos/map-starter/src/video.ts
bun run bench -- --json               # machine-readable report + comparison
```

Comparing against a saved baseline prints per-case median deltas and percent
change (positive = slower), lists added/removed cases, and exits non-zero when
`--max-regression <pct>` is exceeded. Other options: `--warmup n`, `--iterations n`,
`--samples n`, and `--scale n`. Compare runs on the same machine and scale; median
frame time is more stable than mean, but OS scheduling and thermal state still add
noise. Programmatic helpers live at `@video/renderer/benchmark`
(`runBenchmarks`, `compareReports`, `defaultBenchmarks`, `benchmarkVideo`).

## Library API (`@video/renderer`)

Import from `@video/renderer` (browser-safe core); host helpers live at
`@video/renderer/preview`, `@video/renderer/render`, `@video/renderer/verify`,
`@video/renderer/cli`, `@video/renderer/dev`, and `@video/renderer/benchmark`.
The CLI is also exposed as the `video-renderer` binary for installed consumers.

### VideoSpec and Frame

```ts
import type { Frame, VideoSpec } from '@video/renderer';

const video: VideoSpec = {
  name: 'my-video',
  width: 1920,
  height: 1080,
  fps: 60,
  duration: 12,
  theme: { background: '#081122', accent: '#58d5ff' }, // partial Theme override
  audio: 'assets/audio.m4a', // optional, relative to video dir
  markers: { intro: 0, zoomIn: 2.4 }, // or load from timeline.json
  render(frame: Frame) {
    frame.clear();
    // all drawing is a pure function of frame.time
  },
};
export default video;
```

`VideoSpec.render` can also be a list of layers / `scene()` windows (see below),
which are composed in draw order with automatic fade windows. An optional
`camera: CameraKeyframe[]` is interpolated at `frame.time` and exposed as
`frame.camera`; map helpers use it by default, so camera tracking is declared
once instead of threaded through every draw call.

`Frame` methods:

| Method                                   | Purpose                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| `at(name)`                               | Look up a named timeline marker (throws if missing)                    |
| `clear(color?)`                          | Reset transform/alpha and fill canvas (defaults to `theme.background`) |
| `withAlpha(alpha, () => {})`             | Temporary alpha multiplier                                             |
| `withCamera(camera, () => {})`           | Draw children in world coordinates under a camera transform            |
| `toScreen(point, camera?)`               | Project a world-space `[x, y]` to screen pixels                        |
| `rect(rect, style?)`                     | Draw a `{ x, y, width, height }` rectangle with `ShapeStyle`           |
| `roundedRect(rect, radius, style?)`      | Draw a rounded rectangle with `ShapeStyle`                             |
| `circle(center, radius, style?)`         | Draw a circle at `[x, y]` with `ShapeStyle`                            |
| `ellipse(center, radii, style?)`         | Draw an ellipse at `[x, y]` with `[radiusX, radiusY]` and `ShapeStyle` |
| `line`, `polyline`, `polygon`, `arrow`   | Paths; `polygon` takes an array of rings and fills with `evenodd`      |
| `text(text, x, y, style)`                | Text with font, alignment, wrapping (`maxWidth`), stroke outline       |
| `measureText(text, style)`               | Measure text width in pixels (for sizing boxes)                        |
| `image(source, at, size?)`               | Draw an image at `[x, y]` with optional `{ width, height }`            |
| `size`, `time`, `theme`, `camera`, `ctx` | Read-only context (except `camera`)                                    |

`ShapeStyle`: `fill`, `stroke`, `lineWidth`, `alpha`, `lineDash`, `lineCap`, `lineJoin`,
`shadowColor`, `shadowBlur`, `shadowOffsetX`, `shadowOffsetY`.
`TextStyle`: `fontSize`, `fontFamily`, `fontWeight`, `color`, `align`, `baseline`,
`maxWidth`, `lineHeight`, `strokeColor`, `strokeWidth`, `alpha`.

`theme`: `createTheme(overrides)` returns a `Theme` with `background`, `foreground`,
`muted`, `accent`, `water`, `land`, `border`, `grid`, `fontSans`, `fontMono`, and
`fontSize: { title, heading, body, label }`.

### Time & animation (`core/animation.ts`)

All functions take `time` (seconds) and return a value — never store animation state.

- Easing: `linear`, `smoothstep`, `easeInQuad`, `easeOutQuad`, `easeInOutQuad`,
  `easeInCubic`, `easeOutCubic`, `easeInOutCubic`, `easeOutQuart`,
  `easeInOutQuint`, `easeOutBack`.
- `tween(time, start, duration, ease?)` → eased 0..1 progress.
- `animate(time, { from, to, start, duration, ease? })` → interpolated number.
- `keyframes(time, [{ at, value, ease? }])` → numeric keyframe interpolation.
- `fadeWindow(time, { inAt, inDuration, outAt, outDuration, ease? })` → 0→1→0 opacity.
- `stagger(time, { index, start, step, duration, ease? })` → delayed progress for lists.
- `pulse(time, period)` → repeating 0..1 progress (pulsing rings, flashing highlights).
- `clamp01`, `lerp`.

### Windowed scenes (`core/scene.ts`)

Prefer declarative windows over repeating `fadeWindow` / `frame.withAlpha` boilerplate.
`in` and `out` accept seconds **or marker names**, resolved via `frame.at()`:

- `reveal(frame, { in, out?, fadeIn?, fadeOut?, ease? }, draw)` — draw with automatic
  fade in/out; skipped entirely when opacity is 0.
- `scene({ name?, in?, out?, fadeIn?, fadeOut?, ease? }, draw)` — declare a windowed
  scene for use in `sequence()` or directly as `VideoSpec.render`.
- `sequence(...layers)` — compose plain functions (always-on layers) and `scene()`
  windows in draw order; nested arrays are flattened.

```ts
export const video: VideoSpec = {
  ...,
  markers: timeline,
  render: [
    drawBackground,                                   // always on
    scene({ in: 0.2, out: 'zoomEurope' }, drawTitle), // named marker cues
    scene({ in: 'drawRoute', out: 'outro' }, drawRouteLayer),
  ],
};
```

### Camera (`core/camera.ts`)

- `Camera`: `{ x, y, zoom, rotation }` — `(x, y)` is the world point at screen center;
  `zoom` is screen pixels per world unit; `rotation` is radians.
- `cameraKeyframes(time, frames)` interpolates position/zoom/rotation between
  `{ at, value: Partial<Camera>, ease? }` keyframes. Zoom interpolates geometrically
  so map zooms feel smooth.
- `worldToScreen`, `screenToWorld`, `applyCamera`, `lerpCamera`, `fitBounds`,
  `identityCamera`.

### Map projection & GeoJSON (`map/*`)

Coordinates are `[longitude, latitude]` in degrees (`LonLat`), projected to Web
Mercator world pixels via `WORLD_SIZE = 4096`.

- `lonLatToWorld`, `worldToLonLat`, `lonLatToBounds`, `cameraForBounds`, `geometryBounds`.
- `drawGeoJSON(frame, data, style)` — accepts a GeoJSON FeatureCollection, Feature, or
  bare geometry. Uses `frame.camera` by default; supports `featureStyle` callback, and
  stroke widths specified in **screen pixels** (automatically divided by `camera.zoom`).
- `drawGraticule(frame, { camera?, step, stroke, lineWidth, alpha, labels })` — lat/lon
  grid with optional degree labels.
- `drawMarker(frame, { location, camera?, label?, color?, radius?, alpha?, pulse?, labelOffset?, labelStyle? })` —
  crisp screen-space marker with halo, pulse ring, and outlined label. Returns its
  screen `[x, y]`.
- `drawRoute(frame, { points, camera?, progress?, color?, width?, alpha?, lineDash?, head? })` —
  reveals a lon/lat polyline from 0..1 with optional glowing leading dot.
- `pointAlongRoute(points, progress)` — interpolate a lon/lat position along a route
  (by projected distance); useful for moving a camera or vehicle with the route head.
- `locationToScreen(location, frame, camera?)` — screen pixel position of a location.
- `drawCallout(frame, { at, text, offset?, color?, alpha?, fontSize? })` — label box
  with leader line anchored to a screen-space point.

`videos/map-starter/src/data/world.ts` shows how to load `world-atlas` TopoJSON with
`topojson-client` (`feature()` for countries, `mesh()` for shared borders) and pass it
to `drawGeoJSON`. Copy that pattern for offline vector maps — no external map service.

### Timeline markers & audio sync

Keep narration timestamps in `videos/<name>/timeline.json` and import it in `video.ts`
as `markers` so they can be adjusted without touching animation code:

```ts
import { at } from '@video/renderer';

import timeline from '../timeline.json';

const reveal = at(video, 'drawRoute'); // seconds, throws if missing
```

The browser preview shows a clickable button for every marker, plus play/pause
(`Space`), frame stepping (`←`/`→`), and a frame-accurate scrubber. If `audioUrl` is
passed to `mountPreview`, playback follows the audio element's clock.

`renderVideo` (headless) automatically muxes `video.audio` (or `--audio`) if the file
exists, and falls back to silent video with a warning if it does not.

## Creating a new video project

1. `mkdir -p videos/<name>/src` and add `package.json`:

   ```json
   {
     "name": "@video/<name>",
     "private": true,
     "type": "module",
     "scripts": {
       "dev": "bun ../../packages/renderer/src/host/dev.ts --port 5175",
       "build": "bun build ./index.html --outdir dist --minify",
       "render": "bun ../../packages/renderer/src/host/cli.ts src/video.ts",
       "still": "bun ../../packages/renderer/src/host/cli.ts src/video.ts --still 0",
       "verify": "bun ../../packages/renderer/src/host/cli.ts src/video.ts --check --sheet"
     },
     "dependencies": { "@video/renderer": "workspace:*" }
   }
   ```

   Pick a free port for `dev`. No `vite`, `vite.config.ts`, or per-package
   `tsconfig.json` — the root `tsconfig.json` and `bunfig.toml` cover every active
   package automatically.

2. Add `index.html` with `<canvas id="stage"></canvas>` and `src/main.ts` calling
   `mountPreview(canvas, video)` from `@video/renderer/preview`.
3. Add `timeline.json` with named timestamps and `src/video.ts` exporting the default
   `VideoSpec`. Put video-specific data/helpers in `src/` (e.g. `src/data/`,
   `src/scenes/`).
4. `bun install`, then `bun run ci` and `bun --filter @video/<name> verify`
   to verify before committing.

## Extending the library

- Video-specific logic belongs in `videos/<name>/src/`.
- Capabilities that two or more videos need (or that are genuinely general) belong in
  `packages/renderer/src/` with TypeScript types, JSDoc, and an update to this file's
  API section.
- Keep `@video/renderer/src/index.ts` browser-safe: never import Node modules or
  `@napi-rs/canvas` outside `src/host/`. Both browser and Skia must be able to run
  every drawing function.
- Avoid Canvas2D features that differ between browsers and Skia (e.g. `ctx.roundRect`);
  use the helpers in `draw/shapes.ts`.
- Keep all animation deterministic from `frame.time`; no `Math.random()` at render
  time. Use seeded PRNGs or precomputed data for scatter/jitter effects.

## Git & commit workflow (required for all agents)

Make **regular, properly scoped commits** as work progresses — do not leave a whole
session's changes as one giant uncommitted diff or one giant final commit. Commit at
logical milestones: e.g. library primitive added, demo scene working, docs updated,
bug fixed.

Rules:

- Before committing, run `bun install` (if dependencies changed) and
  `bun run ci` (lint, typecheck, tests, build, frame verification).
- Stage only intentional files. Never commit `node_modules/`, `output/`, `dist/`,
  `.DS_Store`, or temporary files.
- Use clear conventional-style messages (`feat(renderer): ...`, `fix(map): ...`,
  `docs: ...`, `chore: ...`), imperative mood, and explain non-obvious choices in
  the body when helpful.
- **Always include co-authored-by attribution in the commit trailer:**

  ```text
  Co-authored-by: OpenCode <opencode-agent[bot]@https://github.com>
  ```

  Example:

  ```bash
  git add packages/renderer/src/map/overlay.ts agents.md
  git commit -m "feat(map): add screen-space route and marker overlays

  Co-authored-by: OpenCode <opencode-agent[bot]@https://github.com>"
  ```

- The repository on GitHub is `jtpotato/video` (renamed from `videos-2024`).
