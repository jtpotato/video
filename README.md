<!-- @layout Project overview, quick start, and rendering diagram -->

# jtpotato/video

[![CI](https://github.com/jtpotato/video/actions/workflows/ci.yml/badge.svg)](https://github.com/jtpotato/video/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

jtpotato's video illustration stack.

This repository is a small **Bun workspace monorepo**: a custom Canvas2D rendering
engine (`@video/renderer`) plus each video as its own project. Frames are pure
functions of time, so one draw path powers an interactive browser preview,
single-frame PNGs, automated frame checks, and deterministic 60fps H.264 exports.

> **How can I use this?** If you want to make or modify a video — especially
> with an AI coding agent — **clone the repo or click "Use this template" and edit
> the source**. The renderer is ~73 KB of readable TypeScript and is designed to
> be changed alongside the video that needs it. Installing `@video/renderer` as a
> dependency is also supported, but is better for consuming the existing API
> without touching rendering internals.

| Goal                                               | Recommended path                          |
| -------------------------------------------------- | ----------------------------------------- |
| Make a video, add a primitive, or mod the renderer | Clone / "Use this template" + edit source |
| Use the existing API inside another app            | `bun add @video/renderer`                 |
| Fix a bug or contribute a feature                  | Fork + pull request                       |

## Installation

See [docs/installation.md](docs/installation.md) for prerequisites (Bun and
ffmpeg), cloning the repo or using it as a template, and installing
`@video/renderer` in an existing project.

## Quick start

A video is a default-exported `VideoSpec` in `videos/<name>/src/video.ts`:

```ts
import { video } from '@video/renderer';

export default video({
  duration: 12, // 1920×1080 @ 60fps by default
  markers: { title: 0, highlight: 3.5 },
  theme: { background: '#081122', accent: '#58d5ff' },
  audio: 'assets/audio.m4a', // optional; omitted renders silently
  render: [
    (f) => {
      f.clear();
      const p = f.tween('highlight', 1.5);
      f.circle([960, 540], 80 + 120 * p, { fill: f.theme.accent, alpha: 0.4 });
    },
    ['title', (f) => f.text('Hello from video', 960, 540, { size: 64, weight: 700 })],
  ],
});
```

The preview page is generated from the project's scene registry — no `index.html` or
`src/main.ts` needed. A project's scenes live in `scenes.json` (a map of scene names
to video entry files, plus an optional `default`); a project without one falls back
to `src/video.ts`. The preview server shows a scene switcher for multi-scene projects.
Add `src/main.ts` only for preview options (e.g. `audioUrl`), or a custom
`index.html` to override the generated page:

```ts
import { mountPreview } from '@video/renderer/preview';

import video from './video.ts';

const canvas = document.getElementById('stage') as HTMLCanvasElement;
mountPreview(canvas, video, {
  // audioUrl: '../assets/audio.m4a', // uncomment to sync playback to audio
});
```

A minimal `package.json` for a standalone video project:

```json
{
  "name": "my-video",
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

Then `bun install` and `bun run dev`. Add the folder name to `active` in
[`videos.json`](videos.json) to include it in root scripts and CI; otherwise run it
explicitly with `bun run dev <name>`. See
[`videos/map-starter`](videos/map-starter) for a full example with a world map,
camera track, animated route, markers, callouts, and timeline markers.

## Active videos

Root scripts only run **active** videos. The active set is the `active` array in
[`videos.json`](videos.json) at the repo root:

```json
{
  "active": ["buramsan"]
}
```

- `bun run dev`, `still`, `render`, `verify`, and `build` run only the active projects.
- `bun run active` prints the active projects.
- Run one project on demand (active or not): `bun run dev buramsan`,
  `bun run verify map-starter`, or `bun run dev -- buramsan`.
- Scenes are per project, not per command: `bun run dev buramsan` starts one
  preview server and the page has tabs to switch between the project's scenes
  (`arrival`, `walk`) without reloading. Scenes are declared in
  `videos/<name>/scenes.json`; `still`, `render`, and `verify` process every scene
  in the registry.
- `--all` runs every workspace video: `bun run verify --all`, `bun run build --all`.
- Extra flags after the target are forwarded to the project script:
  `bun run still buramsan --still 8`.
- `bun --filter @video/<name> dev` still works for one-off runs.

`bun run ci` builds and verifies active videos only. After renderer changes, run
`bun run build --all && bun run verify --all` to check every video, including
inactive reference projects like `map-starter`.

## How the renderer works

`@video/renderer` is one browser-safe draw path driven by `frame.time` (seconds).
`renderFrame(video, ctx, time)` builds a fresh `Frame`, evaluates the scene windows,
camera track, and tweens, and draws through Canvas2D. Two hosts supply that context:
`<canvas>` in the browser and Skia (`@napi-rs/canvas`) offline.

```mermaid
flowchart TD
  subgraph Source["Video project — videos/&lt;name&gt;/"]
    Spec["src/video.ts<br/>video({ duration, markers, camera, render })"]
    Markers["timeline.json<br/>named timestamps"]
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

From the repository root:

| Command                                  | What it does                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------- |
| `bun install`                            | Install workspaces and build `@video/renderer/dist`                                   |
| `bun run ci`                             | Build, then lint + format check, typecheck, tests, and frame verification in parallel |
| `bun run lint` / `lint:fix`              | `bun lint` + `bun fmt` (Power-of-10-style rules in `bunfig.toml`)                     |
| `bun run typecheck`                      | Single-pass TypeScript 7 check across packages, videos, and tests                     |
| `bun run test`                           | `bun test` unit and Skia smoke checks                                                 |
| `bun run build`                          | Build `@video/renderer` and active video preview bundles                              |
| `bun run dev`                            | Run preview servers for active videos                                                 |
| `bun run verify`                         | Frame checks + contact sheets for active videos                                       |
| `bun run active`                         | List active video projects from `videos.json`                                         |
| `bun run dev <project>`                  | Run one project's preview server with its scene switcher                              |
| `bun run verify --all`                   | Frame checks + contact sheets for every workspace video                               |
| `bun run bench`                          | Renderer performance benchmarks with baseline comparison                              |
| `bun --filter @video/map-starter dev`    | Run one video's preview server                                                        |
| `bun --filter @video/map-starter still`  | Render one PNG frame                                                                  |
| `bun --filter @video/map-starter render` | Render the full MP4                                                                   |

Direct CLI (from a video directory, or with `bunx video-renderer` when installed
as a package). With no entry it runs every scene in the project's `scenes.json`
(or `src/video.ts`); pass one or more entry files to target specific scenes:

```bash
bun ../../packages/renderer/src/host/cli.ts --still 8
bun ../../packages/renderer/src/host/cli.ts --check --sheet
bun ../../packages/renderer/src/host/cli.ts src/video.ts --duration 2 --scale 0.5 --out output/draft.mp4
bun ../../packages/renderer/src/host/cli.ts src/video.ts --start 3 --duration 4 --fps 30 --crf 20
bun ../../packages/renderer/src/host/cli.ts src/video.ts --audio assets/audio.m4a
```

Useful flags: `--still <s>` (writes `output/still-<s>.png` or `--png <path>`),
`--sheet` (contact sheet with `--samples`, `--cols`, `--tile`, `--times`),
`--check` (determinism / non-finite / blank-frame checks, `--verify-scale`), and
`--out`, `--start`, `--duration`, `--fps`, `--scale`, `--crf`, `--audio`.
Multi-scene projects include the scene name in default outputs
(`output/contact-sheet-<scene>.png`, `output/still-<scene>-<s>.png`,
`output/<scene>.mp4`); explicit `--png`, `--sheet-out`, and `--out` require a
single scene.

Always run `--check --sheet` before considering a visual change done: it renders
sampled frames plus every named timeline marker into
`output/contact-sheet.png` (or `output/contact-sheet-<scene>.png` per scene), and
fails on render errors, non-finite numbers, or non-determinism.

## API at a glance

The complete generated API reference — signatures, option fields, defaults, examples,
host helpers, and CLI flags — lives in [docs/api.md](docs/api.md).

- **`video()` / `f`** — one import; `video({ duration, render })` fills 1080p60
  defaults and `f` exposes shapes, text, images, alpha, camera transforms,
  animation, and map overlays.
- **Animation** — `f.tween`, `f.stagger`, `f.pulse`, `f.fade`, `f.at` bind
  `f.time` and accept seconds or timeline marker names; low-level easing and
  animation functions are also exported.
- **Scenes** — compact `[in, out, draw, fade?]` windows in `render`, plus
  `scene`, `sequence`, and `reveal`.
- **Camera** — `[time, value, ease?]` keyframes with partial cameras or
  `[west, south, east, north, padding?]` bboxes, interpolated geometrically.
- **Map** — `f.geo`, `f.osm`, `f.points`, `f.grid`, `f.route`, `f.marker`, `f.callout`,
  `f.screen`, `f.track`, `f.station`, `f.train`, `f.arrival` plus Web Mercator projection
  and screen-pixel stroke widths.
- **OSM** — one CLI fetch command for basemaps and transit routes, built-in dark/light
  styles, and `f.osm` / `f.points`; see [docs/osm.md](docs/osm.md).
- **Timeline & audio** — named markers in `timeline.json`, jump buttons in the
  preview, and automatic audio muxing on MP4 export.

See [docs/api.md](docs/api.md) for the complete API reference and [`AGENTS.md`](AGENTS.md)
for the agent workflow, conventions, and compact cheat sheet.

## Modding and extending

The intended workflow is to edit one codebase, not to work around a dependency:

1. **Video-specific code** goes in `videos/<name>/src/` (`video.ts`, `data/`,
   `scenes/`, `timeline.json`).
2. **Reusable capabilities** go in `packages/renderer/src/` with TypeScript types,
   JSDoc, and tests in `tests/`. Add drawing primitives in `draw/`, animation or
   camera behavior in `core/`, geographic helpers in `map/`, and host/preview
   tooling in `host/`. Add JSDoc to public exports and run `bun run docs:api` to update
   `docs/api.md`; keep `AGENTS.md` to the agent-start essentials.
3. **Iterate live** with `bun run dev <name>` (or `bun --filter @video/<name> dev`;
   switch scenes with the tabs in the preview; edits to `packages/renderer/src` are
   picked up immediately), and check every scene with `bun run verify <name>`.
4. **Keep the two hosts in sync**: `@video/renderer` core must stay browser-safe
   (no Node imports or `@napi-rs/canvas`), avoid Canvas2D APIs that differ
   between browsers and Skia (e.g. `ctx.roundRect` — use `draw/shapes.ts`), and
   keep rendering deterministic from `frame.time` (no `Math.random()` at render
   time).

Using an AI coding agent? Point it at [`AGENTS.md`](AGENTS.md) for the workflow,
conventions, and compact API cheat sheet, and [docs/api.md](docs/api.md) for the
complete generated API reference. The agent can change the library and the video in
the same commit and validate the result with `bun run ci`.

## Contributing

Issues and pull requests are welcome.

```bash
git clone https://github.com/jtpotato/video.git
cd video
bun install
bun run ci
bun --filter @video/map-starter verify
```

Use conventional commit messages (`feat(renderer): ...`, `fix(map): ...`,
`docs: ...`). CI runs the same checks on every push and pull request.

## License

[MIT](LICENSE) © Joel (jtpotato).
