<!-- @layout Project overview, quick start, and rendering diagram -->

# jtpotato/video

[![CI](https://github.com/jtpotato/video/actions/workflows/ci.yml/badge.svg)](https://github.com/jtpotato/video/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

jtpotato's video illustration stack.

This repository is a small **Bun workspace monorepo**: a custom Canvas2D rendering
engine (`@video/renderer`), a data-fetching library (`@video/data`), plus each video
as its own project. Frames are pure functions of time, so one draw path powers an
interactive browser preview, single-frame PNGs, automated frame checks, and
deterministic 60fps H.264 exports.

> **How can I use this?** If you want to make or modify a video — especially
> with an AI coding agent — **clone the repo or click "Use this template" and edit
> the source**. The renderer is ~73 KB of readable TypeScript and is designed to
> be changed alongside the video that needs it. `@video/renderer` is not
> published to npm; you can still consume the existing API from another project
> by pointing its dependency at your local checkout.

| Goal                                               | Recommended path                                  |
| -------------------------------------------------- | ------------------------------------------------- |
| Make a video, add a primitive, or mod the renderer | Clone / "Use this template" + edit source         |
| Use the existing API inside another app            | Point a `file:` dependency at your local checkout |
| Fix a bug or contribute a feature                  | Fork + pull request                               |

## Installation

See [guides/installation.md](guides/installation.md) for prerequisites (Bun and
ffmpeg), cloning the repo or using it as a template, and referencing the
renderer from a local checkout in an existing project.

## Quick start

A video is a default-exported `VideoSpec` in `videos/<name>/src/video.ts` (or another
scene file in `src/`). Data-free scenes can export `video()` directly; scenes that load
data export `defineScene({ name, data, build })` so importing the module never fetches:

```ts
import { defineScene, timeline, video } from '@video/renderer';

const cues = timeline({ title: 0, highlight: 3.5 });

export default defineScene({
  name: 'hello',
  data: {},
  build: () =>
    video({
      name: 'hello',
      duration: cues.end(1.5), // 1920×1080 @ 60fps by default
      markers: cues,
      theme: { background: '#081122', accent: '#58d5ff' },
      audio: 'assets/audio.m4a', // optional; omitted renders silently
      render: [
        (f) => {
          f.clear();
          const p = f.tween('highlight', 1.5);
          f.circle([960, 540], 80 + 120 * p, { fill: f.theme.accent, alpha: 0.4 });
        },
        ['title', (f) => f.text('Hello from video', 960, 540, 64)],
      ],
    }),
});
```

For a blank page to a verified scene, follow
[guides/walkthrough-map-scene.md](guides/walkthrough-map-scene.md); the full checklist and
common errors are in [guides/authoring.md](guides/authoring.md).

The preview page is generated from the project's scene registry — no `index.html` or
`src/main.ts` needed. A project's scenes live in `scenes.json` (a map of scene names
to video entry files, plus an optional `default`); a project without one falls back
to `src/video.ts`. Each scene is an independent video file; scenes are not
concatenated into one timeline. The preview server shows a scene switcher for
multi-scene projects. Add `src/main.ts` only for preview options (e.g. `audioUrl`),
or a custom `index.html` to override the generated page:

```ts
import { mountPreview } from '@video/renderer/preview';

import video from './video.ts';

const canvas = document.getElementById('stage') as HTMLCanvasElement;
mountPreview(canvas, video, {
  // audioUrl: '../assets/audio.m4a', // uncomment to sync playback to audio
});
```

For a multi-scene project, use `mountPreviewScenes` from `@video/renderer/preview`
to keep the scene switcher.

The preview control bar also has **Render** and **Still** buttons. Render exports the
current scene through the same pipeline as `bun run render` (`output/<scene>.mp4`) in a
background process, showing live frames/elapsed/fps progress, a Cancel button, and
inline playback plus download links when it finishes. Still downloads the current
preview frame as a PNG.

A minimal `package.json` for a standalone video project:

```json
{
  "name": "@video/my-video",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "bun ../../packages/renderer/src/host/dev.ts --port 5175",
    "build": "bun ../../packages/renderer/src/host/build.ts",
    "still": "bun ../../packages/renderer/src/host/cli.ts --still 3.5",
    "render": "bun ../../packages/renderer/src/host/cli.ts",
    "verify": "bun ../../packages/renderer/src/host/cli.ts --check --sheet"
  },
  "dependencies": { "@video/renderer": "workspace:*" }
}
```

Project scripts run the whole project: `dev` serves one preview with a scene
switcher, `build` bundles every scene, and `still` / `render` / `verify` process
every scene in `scenes.json` (or `src/video.ts` when there is no registry).

Then `bun install` and `bun run dev <name>`. Add the folder name to `active` in
[`videos.json`](videos.json) to include it in root scripts and the local check tier. See
[`videos/map-starter`](videos/map-starter) for a full example with a world map,
camera track, animated route, markers, callouts, and timeline markers.

## How the renderer works

`@video/renderer` is one browser-safe draw path driven by `frame.time` (seconds).
`renderFrame(video, ctx, time)` builds a fresh `Frame`, evaluates the scene windows,
camera track, and tweens, and draws through Canvas2D. Two hosts supply that context:
`<canvas>` in the browser and Skia (`@napi-rs/canvas`) offline.

```mermaid
flowchart TD
  subgraph Source["Video project — videos/&lt;name&gt;/"]
    Spec["src/video.ts<br/>video({ duration, markers, camera, render })"]
    Markers["timeline({ ... })<br/>markers declared in code"]
    Page["Generated preview page<br/>(optional index.html / src/main.ts)"]
    Markers -.->|"f.at · f.tween · f.fade"| Spec
  end

  subgraph Hosts["Hosts — supply a Canvas2D context and a time"]
    Browser["Browser: dev.ts + preview.ts<br/>play / scrub / step / audio clock"]
    BrowserCtx["HTMLCanvasElement 2D context"]
    CLI["CLI: cli.ts (video-renderer)<br/>--still · --check · --sheet · MP4"]
    Skia["@napi-rs/canvas · Skia 2D context"]
    Browser --> BrowserCtx
    CLI --> Skia
  end

  subgraph Core["@video/renderer core — pure function of time"]
    RF["renderFrame(video, ctx, time)"]
    Frame["Frame<br/>time · theme · markers · camera"]
    Timing["core/: scene windows · tweens · camera keyframes"]
    Draw["draw/: shapes · text · theme<br/>map/: projection · GeoJSON · overlays"]
    Canvas["Canvas2D calls"]
    RF --> Frame --> Timing --> Draw --> Canvas
  end

  Spec -->|"video() fills 1080p60 defaults"| RF
  Page --> Browser
  BrowserCtx -->|"ctx + time"| RF
  Skia -->|"ctx + time"| RF

  Canvas -.->|"browser pixels"| Preview["Interactive preview on &lt;canvas&gt;"]
  Skia -->|"canvas.data() RGBA"| FFMpeg["render.ts + ffmpeg<br/>H.264 + AAC → .mp4"]
  Skia -->|"pixels"| Verify["verify.ts · --check + --sheet<br/>issues + contact sheet"]
  Skia -->|"pixels"| Still["Still PNG"]
```

Because no animation state is accumulated, any frame renders in isolation — that is what
makes scrubbing, single-frame checks, and deterministic 60fps export possible. See
[docs/repository-layout.md](docs/repository-layout.md) for the file map.

## Commands

### Everyday workflow

From the repository root:

```bash
bun install     # install workspaces and build package dist bundles
bun run dev     # live preview for active projects (one server per project)
bun run verify  # frame checks + contact sheets for every scene of active projects
bun run render  # export every scene of active projects to MP4
```

`bun run dev` starts one preview server per active project. A project with multiple
scenes shows tabs to switch between them in the browser (the active scene is kept in
`?scene=<name>`). The preview's Render button exports the active scene to an MP4 with
live progress, Cancel, and inline playback/download links; Still saves the current
frame as a PNG. To work on one project, active or not, pass its folder name:

```bash
bun run dev south-korea
bun run verify south-korea
bun run render south-korea
```

### Active videos

Root scripts only run **active** video projects, listed in [`videos.json`](videos.json)
at the repo root:

```json
{
  "active": ["south-korea"]
}
```

- `bun run active` prints the active projects.
- `bun run <action> <project>` runs one project on demand, active or not (e.g.
  `bun run dev map-starter`).
- `bun run <action> --all` runs every workspace video, active or not.
- Extra flags after the target are forwarded to the project script:
  `bun run still south-korea --still 8`.
- `bun --filter @video/<name> <script>` still works for one-off runs.

### Check tiers: GitHub vs local/agent

The root checks are split into two deliberate tiers:

- **GitHub tier — `bun run ci:github`**: what
  [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs. Builds the renderer
  and data packages, then lints, typechecks, and runs the fixture tests in `tests/`.
  It never touches `videos/`, never renders video frames with Skia, and never fetches
  data or needs gitignored caches, so it stays cheap and offline-safe on GitHub. Keep
  video checks out of this tier.
- **Local/agent tier — `bun run ci:local`**: the full check agents and humans run
  locally before reporting. Builds previews, then lints, typechecks, and runs all
  tests. Run `bun run verify` (Skia frame checks + contact sheets) per scene while
  developing. This is fine to run locally and deliberately too expensive for GitHub;
  video projects can keep local data caches (`videos/*/src/data/*.json`, gitignored)
  and assets that CI never fetches.

`bun run ci:local` covers active videos only. After renderer changes, run
`bun run build --all && bun run verify --all` to check every video, including
inactive reference projects like `map-starter`.

### Root commands

| Command                     | What it does                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------- |
| `bun install`               | Install workspaces and build package `dist` bundles (postinstall)                      |
| `bun run dev [project]`     | Start one preview server per active project (or one project); switch scenes in the UI  |
| `bun run verify [project]`  | Frame checks + contact sheets for every scene of active projects (or one project)      |
| `bun run render [project]`  | Export every scene of active projects (or one project) to MP4                          |
| `bun run still [project]`   | Render a single PNG frame for every scene of active projects (or one project)          |
| `bun run build [project]`   | Build package `dist` bundles and static previews for active projects (or one project)  |
| `bun run active`            | List active video projects from `videos.json`                                          |
| `bun run ci:local`          | Full local/agent check: build, lint, typecheck, and test                               |
| `bun run ci:github`         | GitHub-tier check: renderer/data build, lint, typecheck, and fixture tests (no videos) |
| `bun run lint` / `lint:fix` | Code lint + format, AGENTS budgets, layout doc, and example-doc checks in parallel     |
| `bun run check`             | Fast inner loop: lint + typecheck + tests in parallel (no build or video verify)       |
| `bun run check:changed`     | Same, but tests only affected files (`bun test --parallel --changed`)                  |
| `bun run typecheck`         | Single-pass TypeScript 7 check across packages, videos, and tests                      |
| `bun run test`              | `bun test --parallel` unit and Skia smoke checks                                       |
| `bun run bench`             | Renderer performance benchmarks with baseline comparison                               |
| `bun run docs:layout`       | Regenerate `docs/repository-layout.md` from `@layout` headers                          |
| `bun run docs:examples`     | Regenerate `docs/index.md` and `docs/examples/` from the runnable examples             |
| `bun run lint:docs`         | Verify `docs/` matches the examples generator output without rewriting it              |

### Per-project commands

Each project's `package.json` defines `dev`, `build`, `still`, `render`, and `verify`.
They operate on the whole project: `dev` serves one preview with a scene switcher,
`build` bundles every scene, and `still` / `render` / `verify` process every scene.
Run them directly with Bun's workspace filter:

```bash
bun --filter @video/south-korea dev
bun --filter @video/south-korea verify
bun --filter @video/south-korea render
bun --filter @video/map-starter still
```

or through the root runner: `bun run <action> <project>`.

A project's scenes are declared in `videos/<name>/scenes.json` (a project without one
falls back to `src/video.ts` as scene `default`):

```json
{
  "default": "arrival",
  "scenes": {
    "arrival": "src/video.ts",
    "walk": "src/walk.ts"
  }
}
```

Each scene is an independent video file; scenes are not concatenated into one
timeline. There are no per-scene commands: switch scenes in the preview UI, or pass
an entry file to the CLI. Multi-scene projects include the scene name in default
outputs (`output/still-<scene>-<time>.png`, `output/contact-sheet-<scene>.png`,
`output/<scene>.mp4`); single-scene projects keep `output/still-<time>.png`,
`output/contact-sheet.png`, and `output/<video-name>.mp4`.

### Direct CLI

From a video directory (or with `bunx video-renderer` when installed as a package):

```bash
bun ../../packages/renderer/src/host/cli.ts --still 8
bun ../../packages/renderer/src/host/cli.ts --check --sheet
bun ../../packages/renderer/src/host/cli.ts src/video.ts --duration 2 --scale 0.5 --out output/draft.mp4
bun ../../packages/renderer/src/host/cli.ts src/video.ts --start 3 --duration 4 --fps 30 --crf 20
bun ../../packages/renderer/src/host/cli.ts src/video.ts --audio assets/audio.m4a
```

With no entry argument, the CLI runs every scene in the project's `scenes.json` (or
`src/video.ts`). Pass one or more entry files to target specific scenes; explicit
`--png`, `--sheet-out`, and `--out` require a single scene.

| Flag                 | What it does                                                                                                     |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `--still <s>`        | Render one frame at `<s>` seconds                                                                                |
| `--png <path>`       | Output path for `--still` (single scene only)                                                                    |
| `--check`            | Render sampled frames twice; fail on render errors, non-finite numbers, or non-determinism; warn on blank frames |
| `--sheet`            | Write a labeled contact sheet of sampled frames + every timeline marker                                          |
| `--sheet-out <path>` | Output path for `--sheet` (single scene only)                                                                    |
| `--samples <n>`      | Number of evenly spaced samples for `--check` / `--sheet`                                                        |
| `--cols <n>`         | Contact-sheet columns                                                                                            |
| `--tile <n>`         | Contact-sheet tile width in pixels                                                                               |
| `--times a,b,c`      | Explicit sample times in seconds                                                                                 |
| `--verify-scale <n>` | Render scale for `--check` (e.g. `0.5` for faster checks)                                                        |
| `--out <path>`       | Output MP4 path (single scene only)                                                                              |
| `--start <s>`        | Start time for MP4 export                                                                                        |
| `--duration <s>`     | Duration for MP4 export                                                                                          |
| `--fps <n>`          | Export frame rate                                                                                                |
| `--scale <n>`        | Export resolution scale                                                                                          |
| `--crf <n>`          | H.264 CRF quality                                                                                                |
| `--audio <path>`     | Audio file to mux (defaults to `video.audio`)                                                                    |

Always run `--check --sheet` before considering a visual change done: it renders
sampled frames plus every named timeline marker into a contact sheet and fails on
render errors, non-finite numbers, or non-determinism.

## API at a glance

Runnable integration examples against the public API live in [`examples/`](examples/);
`docs/` is generated from them (plus the repository layout) and is not meant for agents.
[`AGENTS.md`](AGENTS.md) carries the compact cheat sheet and agent workflow.

- **`defineScene()` / `video()` / `f`** — one import; `defineScene({ name, data, build })`
  keeps loaders lazy and `build()` returns `video({ duration, markers, render })`, which
  fills 1080p60 defaults. `f` exposes shapes, text, images, credits, alpha, camera
  transforms, animation, map overlays, and diagnostics (`f.recordTimeUse`, `f.noteLabel`).
- **Animation** — `f.tween`, `f.stagger`, `f.pulse`, `f.fade`, `f.at`, `f.enter` bind
  `f.time` and accept seconds or timeline marker names; low-level easing and
  animation functions are also exported.
- **Scenes** — a project holds multiple independent scene videos (each its own entry
  file, listed in `scenes.json`); within a video, `render` composes `[in, out, draw, fade?]`
  windows, `scene(in, out?, draw)` / `scene({ name, in, out, fadeIn, fadeOut, ease }, draw)`,
  `sequence`, and `reveal`.
- **Camera** — `[time, value, ease?]` keyframes with partial cameras,
  `[west, south, east, north, padding?]` bboxes, or `{ west, south, east, north, padding? }`
  bounds, interpolated geometrically; key times accept seconds or marker names. Use
  `cameraAt(video, time)` / `camera3dAt(video, time, options?)` to sample a camera
  without rendering. `journeyCamera()` returns a callable camera with `.at(time, viewport?)`.
- **Map** — `f.geo`, `f.osm`, `f.points`, `f.grid`, `f.route`, `f.marker`, `f.callout`,
  `f.placeLabel`, `f.peakMarker`, `f.groundLabels`, `f.screen`, `f.track`, `f.station`,
  `f.train`, `f.arrival` plus Web Mercator projection and screen-pixel stroke widths.
  `f.worldImage()` draws world-space rasters such as baked basemaps (produced by
  `bakeOsmBasemap()` or the callable, memoized `createBakedBasemap()` with `span`,
  `viewport`, `oversample`, built-in live `fallback`, and credits). Declarative layers
  keep map scenes short: `basemapLayer` (never clears; palette from the theme's
  `mapVariant`/`mapStyles`), `worldLayer` (never clears; fills `land` when present and
  strokes shared `borders` once), `transitLine` (stations are `StationSpec & { at, label }`
  with `printStationStyle` by default), `journeyLayer` + `journeyCamera`, `arrivalLeg`,
  `placeLabels` / `peakLabels`, `printMapKit` (returns `{ theme, stationStyle, pinStyle,
flightPinStyle, basemapOptions }`), `geologyVideo`, `cameraForSpan`, `routeStops` (snaps
  to the nearest point on a path segment). Label offsets default to screen pixels; pass
  `labelSpace: 'map'` / `offsetSpace: 'map'` for map-scaled offsets.
- **Geology** — `f.geology`, `f.geologyLegend`, `f.bokeh` (auto-focus from bounds), and the
  declarative `geologyStory()` builder: declare targets (`select`, `around`, `pitch`),
  labels (`GroundLabel[]` or `{ places: GroundPlaceSpec[], peaks: PeakLabelSpec[] }` rows),
  and legend; it derives bounds, camera keys, highlight fades (`highlightFade`), and
  bokeh focus from the data, validates legend keys and label groups, defaults
  `overview.bounds` to `extent` and `background` to `false`, and carries resolved
  duration/markers/viewport/attribution into `geologyVideo()` (which accepts `underlays`,
  `overlays`, `render`, `width`/`height`/`fps`). `kigamStoryData(geology)` from
  `@video/data` spreads the KIGAM categories, classifier, data, and credits into the
  story; see [guides/geology-terrain.md](guides/geology-terrain.md).
- **Data** — `@video/data` fetches and prepares data in renderer-compatible shapes:
  `loadOsmBasemap` / `loadOsmBasemaps`, `loadOsmRoute` / `loadOsmRoutes`, `loadGeology`,
  and `loadTerrain` auto-fetch and cache data (gitignored JSON under `src/data/`, resolved
  with `dataFile()` / `dataDir()`) with attribution, `loadWorldMap()` decodes the bundled
  world-atlas TopoJSON for `worldLayer` / `f.geo`, and all loaders share a
  metadata-validated cache envelope (mismatched params refetch; legacy files load with a
  one-time warning; resolved loads are memoized). `loadOsmBasemap` accepts simplification
  options, `persistSimplify`, and coordinate `precision`; route loaders fall back through
  localized name/ref tags for station names. See [guides/osm.md](guides/osm.md) and
  [guides/geology-terrain.md](guides/geology-terrain.md). Drawing stays pure in
  `@video/renderer` (`f.osm`, `f.points`, built-in dark/light styles).
- **Timeline & audio** — named markers declared in code with `timeline()` (offsets
  relative to other markers included; `cues.end(tail)` for durations), jump buttons in
  the preview, and automatic audio muxing on MP4 export.
- **Diagnostics & testing** — `validateVideo()` and `f.recordTimeUse()`/`f.noteLabel()`
  report marker, camera, scene-window, and label issues in `bun run verify`; the
  `@video/renderer/testing` entry exports `createMockContext`, `captureFrame`,
  `captureScene`, `frameAt`, `sceneCameraAt`, `drawnTexts`, and `pinTip` for fast
  fixture tests without Skia.

New to the library? Start with [guides/walkthrough-map-scene.md](guides/walkthrough-map-scene.md)
for a worked scene, then [guides/authoring.md](guides/authoring.md) for the checklist,
common errors, and helper cheat sheet, and [`examples/`](examples/) for runnable API usage.

See [`AGENTS.md`](AGENTS.md) for the agent workflow, conventions, and compact cheat sheet.

## Modding and extending

The intended workflow is to edit one codebase, not to work around a dependency:

1. **Video-specific code** goes in `videos/<name>/src/` (`video.ts`, other scene
   files, `data/`) and `videos/<name>/scenes.json`.
2. **Reusable capabilities** go in `packages/renderer/src/` (drawing, animation,
   camera, geographic helpers) or `packages/data/src/` (fetching, caching, data
   preparation) with TypeScript types, tests in `tests/`, and a runnable example in
   `examples/`. The renderer never imports `@video/data`. No JSDoc/docstrings: add or
   extend an example and run `bun run docs:examples` to regenerate `docs/`; keep
   `AGENTS.md` to the agent-start essentials.
3. **Iterate live** with `bun run dev <name>` (or `bun --filter @video/<name> dev`;
   switch scenes with the tabs in the preview; edits to `packages/renderer/src` are
   picked up immediately), and check every scene with `bun run verify <name>`.
4. **Keep the two hosts in sync**: `@video/renderer` core must stay browser-safe
   (no Node imports or `@napi-rs/canvas`), avoid Canvas2D APIs that differ
   between browsers and Skia (e.g. `ctx.roundRect` — use `draw/shapes.ts`), and
   keep rendering deterministic from `frame.time` (no `Math.random()` at render
   time).

Using an AI coding agent? Point it at [`AGENTS.md`](AGENTS.md) for the workflow,
conventions, compact API cheat sheet, and the rule to never read `docs/`; point it at
[`examples/`](examples/) for runnable API usage. The agent can change the library and
the video in the same commit and validate the result with `bun run ci:local`.

## Contributing

Issues and pull requests are welcome.

```bash
git clone https://github.com/jtpotato/video.git
cd video
bun install
bun run ci:local
bun run verify map-starter
```

Use conventional commit messages (`feat(renderer): ...`, `fix(map): ...`,
`docs: ...`). CI runs only the cheap GitHub tier (`bun run ci:github`: renderer/data checks on paths outside `videos/`).

## License

[MIT](LICENSE) © Joel (jtpotato).
