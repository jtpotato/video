# video

[![CI](https://github.com/jtpotato/video/actions/workflows/ci.yml/badge.svg)](https://github.com/jtpotato/video/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Deterministic TypeScript video rendering for map-driven YouTube visualisations.

This repository is a small **Bun workspace monorepo**: a custom Canvas2D rendering
engine (`@video/renderer`) plus each video as its own project. Frames are pure
functions of time, so one draw path powers an interactive browser preview,
single-frame PNGs, automated frame checks, and deterministic 60fps H.264 exports.

> **How should I get this?** If you want to make or modify a video — especially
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

### Prerequisites

| Requirement                  | Version                                 | Needed for                                                             |
| ---------------------------- | --------------------------------------- | ---------------------------------------------------------------------- |
| [Bun](https://bun.sh)        | `1.5.0` or newer (`.bun-version`)       | TypeScript runtime, tests, bundling, dev server, package scripts       |
| [ffmpeg](https://ffmpeg.org) | any recent build with `libx264` + `aac` | MP4 export only (not needed for preview, stills, or `--check --sheet`) |

`@napi-rs/canvas` (Skia) ships prebuilt native binaries for macOS, Linux, and
Windows, so no system canvas libraries need to be installed. Offline vector maps
come from bundled `world-atlas` TopoJSON — no map tiles, API keys, or network
access at render time.

Install Bun:

```bash
# macOS / Linux
curl -fsSL https://bun.sh/install | bash

# Windows (PowerShell)
powershell -c "irm bun.sh/install.ps1|iex"
```

Install ffmpeg:

```bash
brew install ffmpeg                  # macOS (Homebrew)
sudo apt install ffmpeg              # Debian / Ubuntu
winget install Gyan.FFmpeg           # Windows (winget)
choco install ffmpeg                 # Windows (Chocolatey)
```

Verify both are on your `PATH`:

```bash
bun --version
ffmpeg -version
```

### Option 1 — Clone the repo (recommended for making and modding videos)

```bash
git clone https://github.com/jtpotato/video.git
cd video
bun install
bun run ci
bun --filter @video/map-starter dev
```

`bun install` installs the active workspaces and builds
`packages/renderer/dist` via a `postinstall` hook. You do **not** need to rebuild
after editing `packages/renderer/src`: Bun runs the TypeScript sources directly,
and the root TypeScript config uses the `"bun"` export condition so typechecking
follows the sources too. `dist/` is only needed for npm/Node consumers and
publishing; it is gitignored.

Prefer a fresh repository of your own? Use GitHub's **Use this template** button
on [jtpotato/video](https://github.com/jtpotato/video) and follow the same steps.

### Option 2 — Install `@video/renderer` in an existing project

Once published to npm:

```bash
bun add @video/renderer
# or
npm install @video/renderer
```

From a local checkout today (no registry needed):

```bash
bun add /path/to/video/packages/renderer
# or
npm install /path/to/video/packages/renderer
```

The package ships both TypeScript sources (used by Bun) and compiled ESM +
`.d.ts` files in `dist/` (used by Node, npm, and browser bundlers). It supports
Bun 1.5+ and Node 20+. The CLI is exposed as `video-renderer`:

```bash
bunx video-renderer src/video.ts --still 8
npx video-renderer src/video.ts --check --sheet
```

If you expect to change how rendering works, use Option 1 instead — modifying a
dependency is much less pleasant than modifying a file in your own checkout.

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

Add `index.html` with `<canvas id="stage"></canvas>` and `src/main.ts`:

```ts
import { mountPreview } from '@video/renderer/preview';

import { video } from './video.ts';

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
    "build": "bun build ./index.html --outdir dist --minify",
    "still": "bun ../../packages/renderer/src/host/cli.ts src/video.ts --still 3.5",
    "render": "bun ../../packages/renderer/src/host/cli.ts src/video.ts",
    "verify": "bun ../../packages/renderer/src/host/cli.ts src/video.ts --check --sheet"
  },
  "dependencies": { "@video/renderer": "workspace:*" }
}
```

Then `bun install` and `bun run dev`. See
[`videos/map-starter`](videos/map-starter) for a full example with a world map,
camera track, animated route, markers, callouts, and timeline markers.

## Commands

From the repository root:

| Command                                  | What it does                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------- |
| `bun install`                            | Install workspaces and build `@video/renderer/dist`                                   |
| `bun run ci`                             | Build, then lint + format check, typecheck, tests, and frame verification in parallel |
| `bun run lint` / `lint:fix`              | `bun lint` + `bun fmt` (Power-of-10-style rules in `bunfig.toml`)                     |
| `bun run typecheck`                      | Single-pass TypeScript 7 check across packages, videos, and tests                     |
| `bun run test`                           | `bun test` unit and Skia smoke checks                                                 |
| `bun run build`                          | Build `@video/renderer` and all active video preview bundles                          |
| `bun run dev`                            | Run preview servers for active videos                                                 |
| `bun run verify`                         | Frame checks + contact sheets for active videos                                       |
| `bun run bench`                          | Renderer performance benchmarks with baseline comparison                              |
| `bun --filter @video/map-starter dev`    | Run one video's preview server                                                        |
| `bun --filter @video/map-starter still`  | Render one PNG frame                                                                  |
| `bun --filter @video/map-starter render` | Render the full MP4                                                                   |

Direct CLI (from a video directory, or with `bunx video-renderer` when installed
as a package):

```bash
bun ../../packages/renderer/src/host/cli.ts src/video.ts --still 8
bun ../../packages/renderer/src/host/cli.ts src/video.ts --check --sheet
bun ../../packages/renderer/src/host/cli.ts src/video.ts --duration 2 --scale 0.5 --out output/draft.mp4
bun ../../packages/renderer/src/host/cli.ts src/video.ts --start 3 --duration 4 --fps 30 --crf 20
bun ../../packages/renderer/src/host/cli.ts src/video.ts --audio assets/audio.m4a
```

Useful flags: `--still <s>` (writes `output/still-<s>.png` or `--png <path>`),
`--sheet` (contact sheet with `--samples`, `--cols`, `--tile`, `--times`),
`--check` (determinism / non-finite / blank-frame checks, `--verify-scale`), and
`--out`, `--start`, `--duration`, `--fps`, `--scale`, `--crf`, `--audio`.

Always run `--check --sheet` before considering a visual change done: it renders
sampled frames plus every named timeline marker into
`output/contact-sheet.png`, and fails on render errors, non-finite numbers, or
non-determinism.

## Repository layout

```text
video/
├── README.md                 # this file
├── LICENSE                   # MIT
├── agents.md                 # full stack docs + library API + agent workflow
├── docs/linting.md           # lint/format rules and benchmarks
├── bunfig.toml               # bun lint + bun fmt configuration
├── tsconfig.base.json        # shared strict TS options (including "bun" condition)
├── tsconfig.json             # single root typecheck across active packages + tests
├── .github/workflows/ci.yml  # parallel CI checks
├── tests/                    # bun test suite (unit + Skia smoke checks)
├── packages/
│   └── renderer/             # @video/renderer — publishable rendering library
│       ├── package.json      # exports, bin, build scripts
│       ├── tsconfig.build.json
│       └── src/
│           ├── index.ts              # browser-safe public API (core, draw, map)
│           ├── core/                 # animation, camera, frame, scene, video
│           ├── draw/                 # shapes, text, theme
│           ├── map/                  # projection, geojson, overlay
│           └── host/                 # preview, render, cli, dev, verify
└── videos/
    ├── map-starter/          # reference video: map view + route + markers
    │   ├── index.html        # browser preview page
    │   ├── timeline.json     # named audio-sync markers (seconds)
    │   └── src/video.ts      # default-exported VideoSpec
    └── genshin-visions/      # LEGACY, FROZEN Motion Canvas project — do not extend
```

`videos/genshin-visions` is archived historical reference, excluded from
workspaces, linting, typechecking, and active scripts.

## API at a glance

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
- **Map** — `f.geo`, `f.grid`, `f.route`, `f.marker`, `f.callout`, `f.screen`
  plus Web Mercator projection and screen-pixel stroke widths.
- **Timeline & audio** — named markers in `timeline.json`, jump buttons in the
  preview, and automatic audio muxing on MP4 export.

See [`agents.md`](agents.md) for the complete API reference and design notes.

## Modding and extending

The intended workflow is to edit one codebase, not to work around a dependency:

1. **Video-specific code** goes in `videos/<name>/src/` (`video.ts`, `data/`,
   `scenes/`, `timeline.json`).
2. **Reusable capabilities** go in `packages/renderer/src/` with TypeScript types,
   JSDoc, and tests in `tests/`. Add drawing primitives in `draw/`, animation or
   camera behavior in `core/`, geographic helpers in `map/`, and host/preview
   tooling in `host/`. Update `agents.md` when you add public API.
3. **Iterate live** with `bun --filter @video/<name> dev` (edits to
   `packages/renderer/src` are picked up immediately), and check the whole
   timeline with `bun --filter @video/<name> verify`.
4. **Keep the two hosts in sync**: `@video/renderer` core must stay browser-safe
   (no Node imports or `@napi-rs/canvas`), avoid Canvas2D APIs that differ
   between browsers and Skia (e.g. `ctx.roundRect` — use `draw/shapes.ts`), and
   keep rendering deterministic from `frame.time` (no `Math.random()` at render
   time).

Using an AI coding agent? Point it at [`agents.md`](agents.md) — it documents the
API, verification workflow, and commit conventions so the agent can change the
library and the video in the same commit and validate the result with
`bun run ci`.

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
