<!-- @layout Project overview, quick start, and rendering diagram -->

# jtpotato/video

[![CI](https://github.com/jtpotato/video/actions/workflows/ci.yml/badge.svg)](https://github.com/jtpotato/video/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A Bun workspace for making YouTube visualisations with code: a custom Canvas2D renderer
(`@video/renderer`), a data library (`@video/data`), and each video as its own project.

Every frame is a pure function of `frame.time`, so the same draw code drives the live
browser preview, still PNGs, automated frame checks, and deterministic 60fps H.264
exports.

```mermaid
flowchart LR
  Spec["videos/&lt;name&gt;/src/video.ts<br/>video({ duration, markers, render })"]
  Core["@video/renderer<br/>renderFrame(video, ctx, time)"]
  Browser["Browser preview<br/>&lt;canvas&gt; · play / scrub / audio"]
  CLI["CLI · browser host<br/>still · check · contact sheet · MP4"]

  Spec --> Core
  Core --> Browser
  Core --> CLI
```

## Quick start

Needs [Bun](https://bun.sh), `ffmpeg` for MP4 export, and a Chrome or Chromium binary
for stills, verification, and export (set `VIDEO_CHROME` if it is not in a standard
location).

```bash
bun install
bun run data:fetch south-korea  # download + adapt the project's declared datasets
bun run dev south-korea         # live preview in the browser
bun run verify south-korea      # lint, typecheck, tests + render smoke
bun run render south-korea      # export every scene to output/*.mp4
```

Root commands act on the projects listed under `active` in [videos.json](videos.json).
Pass a folder name to target any project, or `--all` for every project. The same
commands accept a demo scene name from `demos/scenes.json` (the single `demos/` project,
`@video/demos`); video project names win if a name clashes, and `--demos` forces the
demos project, so one preview server shows all nine:

```bash
bun run list                    # video projects and demo scenes
bun run dev hello               # one preview server with every demo in the scene switcher
bun run still hello -- --still 3  # stills under demos/output/
bun run verify hello            # fast render smoke for a demo scene
bun run render hello            # demos/output/<scene>.mp4
bun run smoke singapore hello   # render smoke for a video project and a demo scene
```

Demo data caches live in the shared store at `~/.cache/video/data`; seed it with
`bun run data:cache --from <checkout>` instead of copying per worktree.

### How a scene renders and where caches live

A scene module default-exports a `defineScene({ name, data, build })` definition (or a
plain `video()` spec when data-free). `defineScene()` keeps data loaders lazy: the host
resolves the scene in Bun, fetches/reads declared data, then calls `build()` once to get
a `VideoSpec`. `renderFrame(video, ctx, time)` draws from `frame.time` alone, so the
browser preview, stills, smoke checks, and exports share one deterministic draw path;
preview and export run in headless Chrome with a WebGL film grade and WebCodecs H.264,
muxed by `ffmpeg`. Tests, examples, and docs use the mock context.

**Data fetching is a CLI step.** Scenes declare datasets with
`datasets(import.meta.url)`; each descriptor defaults to a content-addressed cache
filename (`<kind>-<paramsHash>.json`). The shared data store lives at
`~/.cache/video/data` (`VIDEO_DATA_CACHE` overrides), so every worktree sees the same
caches. A worktree's `src/data/<file>` is an optional local override read first; writes
go to both the worktree file and the shared store. Run `bun run data:fetch <project>` to
download and adapt declared datasets, `data:status` to inspect cache state (size, source,
attribution, worktree/store hits), `data:adapt` to re-run adapters, `data:cache --from
<checkout>` to seed the shared store from a checkout, and `data:clean` to clear worktree
caches (`--store` clears the shared store). The same commands are exposed by the
`video-data` binary (`packages/data/src/host/cli.ts`); see the generated
[CLI reference](docs/reference/cli.md).

**Assets** live under `demos/<scene>/assets/` and `videos/<name>/assets/` (gitignored;
code falls back gracefully when an asset is absent). The dev preview server and the
render hosts serve `/src/data/<file>` and `/assets/<file>` from the active scene's base
directory, falling back to the shared data store for `/src/data/` files.

## Writing a video

A scene is a default export of `video()` in `videos/<name>/src/video.ts`. Named timeline
markers replace raw seconds everywhere — layers, tweens, fades, and camera keys:

```ts
import { timeline, video } from '@video/renderer';

const cues = timeline({ intro: 0, highlight: 3.5 });

export default video({
  duration: cues.end(1.5), // 1920×1080 @ 60fps by default
  markers: cues,
  theme: { background: '#081122', accent: '#58d5ff' },
  render: [
    (f) => f.clear(),
    ['intro', (f) => f.text('Hello from video', 960, 540, 64)],
    [
      'highlight',
      (f) => {
        const p = f.tween('highlight', 1.5);
        f.circle([960, 540], 80 + 120 * p, { fill: f.theme.accent, alpha: 0.4 });
      },
    ],
  ],
});
```

Each `render` entry is either `(f) => ...` or a timed window `[in, out, draw, fade?]`
that fades in and out and is skipped at zero opacity. Scenes that load data wrap `video()`
in `defineScene({ name, data, build })` so importing a scene never fetches anything.

`bun run new <name>` scaffolds a project with `scenes.json`, `src/video.ts`, and scripts
for `dev`, `build`, `still`, `render`, and `verify`. A project can hold several scenes
in `scenes.json`; they are independent videos and appear as tabs in the preview.

## Documentation

Code is the only source of truth. Reference material is generated from code, not
written by hand:

- [Root commands](docs/reference/commands.md) — every `package.json` script
- [CLI reference](docs/reference/cli.md) — `video-renderer` and `video-data` flags
- [API reference](docs/reference/api.md) — exported symbols and signatures
- [OSM layers](docs/reference/osm.md) — queries and default styles
- [Examples](docs/examples/index.md) — runnable scenes and their source
- [Repository layout](docs/repository-layout.md) — generated file tree

Run `bun run docs` after changing code that these pages describe; `bun run lint:docs`
fails when they are stale. Hand-written READMEs link to the generated reference instead
of repeating it.

## Layout

`packages/renderer` (drawing, animation, camera, maps, charts), `packages/data`
(datasets, OSM, geology, terrain, world map), video projects in `videos/<name>`, the
single `demos/` project (one `@video/demos` package whose nine scenes live in
`demos/scenes.json` with code and caches under `demos/<name>/src/`), runnable scenes in
`examples/`, and generated reference in `docs/`.
See the generated [repository layout](docs/repository-layout.md) for every file.

Always run `verify` before calling a visual change done. Data caches and assets are
gitignored and populated as described in [How a scene renders and where caches live](#how-a-scene-renders-and-where-caches-live).

## Looking at examples

`examples/` holds one small runnable scene per feature — markers, camera helpers,
charts, effects, globe, extrude, earthquakes, and more. Each file can be rendered
directly:

```bash
bun packages/renderer/src/host/cli.ts examples/markers.ts --still 2 --png output/markers.png
bun packages/renderer/src/host/cli.ts examples/effects.ts --check --sheet
```

[docs/examples/index.md](docs/examples/index.md) lists every example with a short
summary; the full source sits right beside it in `examples/`. For a longer worked scene,
start with [`videos/map-starter`](videos/map-starter).

## Modifying the renderer

`@video/renderer` is not published to npm. The intended workflow is to clone this repo
and edit the source alongside the video that needs it, keeping both in one commit —
rewriting is cheap and there is no API stability promise. To consume it from another
project, point a `file:` dependency at your local checkout.

- Video-specific code stays in `videos/<name>/src/`.
- Capabilities two or more videos need belong in `packages/renderer/src/` or
  `packages/data/src/`, exercised by an `examples/` scene and tests.
- The renderer core must stay browser-safe (no Node imports outside `src/host/`) and
  deterministic (no `Math.random()` at render time).

## Contributing

Issues and pull requests are welcome.

```bash
git clone https://github.com/jtpotato/video.git
cd video
bun install
bun run ci:local
bun run verify south-korea
```

Use conventional commit messages (`feat(renderer): ...`, `fix(map): ...`, `docs: ...`).

## License

[MIT](LICENSE) © Joel (jtpotato).
