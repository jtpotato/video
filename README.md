<!-- @layout Project overview, quick start, and rendering diagram -->

# jtpotato/video

[![CI](https://github.com/jtpotato/video/actions/workflows/ci.yml/badge.svg)](https://github.com/jtpotato/video/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A Bun workspace for making YouTube visualisations with code: a custom Canvas2D renderer
(`@video/renderer`), a data library (`@video/data`), and each video as its own project.

A scene is data, not draw calls. It declares a design system, timeline beats, camera
keys, content, and HUD slots; the library's templates and components draw it. Every
frame is a pure function of `frame.time`, so the same scene drives the browser preview,
stills, smoke checks, and deterministic 60fps H.264 exports.

```mermaid
flowchart LR
  Scene["videos/&lt;name&gt;/src/*.ts<br/>defineScene({ data, build })"]
  Film["film({ design, beats, camera,<br/>content, slots, template })"]
  Renderer["@video/renderer<br/>templates + components"]
  Host["Browser host<br/>headless Chrome · WebGL2 grade · WebCodecs H.264"]

  Scene --> Film --> Renderer --> Host
```

## Quick start

Needs [Bun](https://bun.sh), `ffmpeg` for MP4 muxing, and a Chrome or Chromium binary
for stills, smoke, and export (set `VIDEO_CHROME` if it is not in a standard location).

```bash
bun install
bun run help                    # every root script, workflow command, and CLI --help path
bun run list                    # video projects (active marked) and demo scenes
bun run data:fetch south-korea  # download and adapt declared datasets
bun run dev south-korea         # live preview in the browser
bun run still south-korea -- --still 8
bun run render south-korea      # export every scene to MP4
bun run verify south-korea      # lint, typecheck, tests, docs, render smoke
```

Root commands act on the projects listed under `active` in [videos.json](videos.json).
Pass a project name to target any project, or `--all` for every project. The same
commands accept a demo scene name from [demos/scenes.json](demos/scenes.json) (the
single `@video/demos` package with nine scenes); project names win on a clash, and
`--demos` forces the demos project.

Other commands: `bun run specimen <component> --design <name>` renders single
design-system components to PNG for review; `bun run smoke` runs the fast render smoke
on targets or `--changed`; `bun run bench:suite` enforces the 60 fps floor on the heavy
demos. Full flag tables are in the generated reference below.

## How a video is authored

A scene module default-exports `defineScene({ name, data, build })`. `defineScene()`
keeps data loaders lazy: the host resolves the scene in Bun, reads declared datasets,
then calls `build()` once with the loaded data. `build()` returns either:

- `film({ design, beats, camera, content, slots, template })` — the normal path.
  `beats` is a `timeline({...})` marker map; `camera` is a list of bounds keys; `content`
  holds the basemap, transit lines, and journey; `slots` places HUD pieces; `template`
  selects the library-owned layout (`route` by default, or `walk` for a local map with a
  lens camera, cached plate, survey grid, and tick).
- `video({ design, markers, duration, render })` — a plain `VideoSpec` for a scene that
  needs custom draw layers, usually alongside the `f.*` API.

`duration` can be a number of seconds or `{ beat, plus }` relative to a marker. Scenes
never call raw text/plate/rounded-rect drawing directly; they compose library components
and templates. `bun run new <name>` scaffolds a project with `scenes.json`, a starter
scene, and scripts; a project can hold several independent scenes.

## Design system

`defineDesignSystem()` bundles colour roles (`canvas`, `ink`, `muted`, `accent`,
`emphasis`, `context`, `alert`, `route`, `highlight`, `line.*`, `land`, `water`,
`border`, `grid`, `plate`, `plateBorder`, `credit`), map style, type, scales,
component styles, motion, film grade, chart colours, and signature devices.
`printDesign` is the built-in neutral print system; projects define their own in
`src/design.ts`.

- **Space tokens** `space.1`, `space.2`, `space.3`, `space.4`, `space.6`, `space.8`,
  `space.12` (4, 8, 12, 16, 24, 32, 48 px).
- **Radius tokens** `radius.sm`, `radius.md`, `radius.lg`, `radius.full`; outer plates
  use `concentricRadius(inner, padding)`.
- **Type roles** `display`, `h1`, `h2`, `h3`, `body`, `caption`, `eyebrow`, `code`,
  `credit` — resolved as `text-<role>` tokens.
- **HUD slots** `top-left`, `top-right`, `top-center`, `bottom-left`, `bottom-right`,
  `bottom-center`, `center`, `lower-third`, `credit`.

`resolveColour`, `resolveSpace`, `resolveRadius`, and `resolveText` resolve tokens;
`designKit(design)` derives theme, basemap options, component styles, and film look.
Components record layout footprints into a ledger, and smoke asserts HUD footprints stay
inside the safe area, are non-empty, and do not overlap.

## Rendering, caches, and assets

Preview, stills, smoke, and export all run scenes in the browser host: headless Chrome
runs the Canvas2D scene and WebGL2 film grade, and export encodes H.264 through WebCodecs
before `ffmpeg` muxes the file. There is one GPU path; tests, examples, and docs use the
mock context instead.

**Data fetching is a CLI step.** Scenes declare datasets; each descriptor defaults to a
content-addressed cache filename. The shared store lives at `~/.cache/video/data`
(`VIDEO_DATA_CACHE` overrides), so every worktree sees the same caches. A worktree's
`src/data/<file>` is an optional local override read first. Use `bun run data:fetch
<project>`, `data:status`, `data:adapt`, `data:cache --from <checkout>`, and `data:clean`
(`--store` clears the shared store). The same commands are exposed by the `video-data`
binary.

**Assets** live under `demos/<scene>/assets/` and `videos/<name>/assets/` (gitignored;
code falls back when an asset is absent). Caches and assets are never committed.

## Where things live

- `packages/renderer` — drawing, animation, camera, maps, charts, components, design
  system, scene templates, and the browser/CLI hosts.
- `packages/data` — datasets, OSM, geology, terrain, world map, and the shared cache.
- `demos/` — one `@video/demos` package whose nine scenes live in `demos/scenes.json`.
- `videos/<name>` — independent video projects; `videos/map-starter` is the reference
  scene and `videos.json` lists the active ones.
- `examples/` — runnable feature scenes that generate `docs/examples/`.
- `scripts/` — repo tooling: help, verify, smoke, specimen, lint rules, docs, bench.
- `docs/` — generated reference; never hand-edit.

## Rules

`bun run lint:rules` enforces the mechanical invariants: `@layout` headers on source
files, no JSDoc/docstrings, browser safety (no Node imports or `@video/data` outside
`packages/renderer/src/host/`), determinism (no `Math.random()` at render time), banned
patterns (`ctx.roundRect`, `eslint-disable`, `@ts-ignore`, `@deprecated`), design tokens
in scene source instead of hex/numeric literals, no raw text/plate/rounded-rect drawing
in scenes, concentric outer radii, and no tracked assets or data caches. Shaders are
real `.glsl` files validated by `lint:shaders`.

Capabilities two or more videos need belong in `packages/renderer/src/` or
`packages/data/src/` with tests and an example; video-specific logic stays in the video.
`@video/renderer` is not published — clone the repo and edit it alongside the video.
Always run `bun run verify` (or `bun run verify --changed <base>`) before calling a
change done.

## Documentation

Code is the only source of truth. [docs/index.md](docs/index.md) is generated from
scripts, CLI metadata, package exports, OSM layer data, and examples — root commands,
CLI flags, API signatures, OSM layers, runnable examples, and the repository layout.
Run `bun run docs` after changing code those pages describe; `bun run lint:docs` fails
when they are stale.

## License

[MIT](LICENSE) © Joel (jtpotato).
