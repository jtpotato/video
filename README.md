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
  CLI["CLI · Skia<br/>still · check · contact sheet · MP4"]

  Spec --> Core
  Core --> Browser
  Core --> CLI
```

## Quick start

Needs [Bun](https://bun.sh) and `ffmpeg` for MP4 export. See
[guides/installation.md](guides/installation.md) for details.

```bash
bun install
bun run dev south-korea      # live preview in the browser
bun run verify south-korea   # frame checks + labeled contact sheet
bun run render south-korea   # export every scene to output/*.mp4
```

Root commands act on the projects listed under `active` in [videos.json](videos.json).
Pass a folder name to target any project, or `--all` for every project. The same
commands take `--demos` for the marketing demo projects in [demos.json](demos.json).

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

## Layout

| Path                | Contents                                                                |
| ------------------- | ----------------------------------------------------------------------- |
| `packages/renderer` | `@video/renderer` — Canvas2D drawing, animation, camera, maps, charts   |
| `packages/data`     | `@video/data` — OSM, geology, terrain, world map, and dataset loaders   |
| `videos/<name>`     | Video projects: scenes, data loaders, assets, output                    |
| `demos/<name>`      | Marketing demos, built the same way but tracked in `demos.json`         |
| `examples/`         | Small runnable scenes, one feature each; docs are generated from them   |
| `guides/`           | Walkthroughs: map scenes, authoring checklist, OSM, geology and terrain |
| `docs/`             | Generated: example index, layout tree (do not edit by hand)             |
| `tests/`            | Fixture tests against a mock context (no Skia needed)                   |
| `AGENTS.md`         | Workflow, conventions, and a compact API cheat sheet for coding agents  |

## Commands

| Command                    | What it does                                                           |
| -------------------------- | ---------------------------------------------------------------------- |
| `bun run dev [project]`    | Live preview server (scene tabs, markers, Render and Still buttons)    |
| `bun run verify [project]` | Sample frames twice; fail on errors or non-determinism; contact sheet  |
| `bun run render [project]` | Export every scene to MP4 (audio muxed when present)                   |
| `bun run still [project]`  | Render one PNG frame per scene                                         |
| `bun run build [project]`  | Build package `dist` bundles and static previews                       |
| `bun run new <name>`       | Scaffold a new video project                                           |
| `bun run demo:list`        | List demo projects (`demo:dev`, `demo:verify`, `demo:render` likewise) |
| `bun run check`            | Fast loop: lint + typecheck + tests                                    |
| `bun run ci:local`         | Full local check: build, lint, typecheck, tests                        |
| `bun run ci:github`        | GitHub tier: renderer and data checks only (no videos, no Skia)        |
| `bun run bench`            | Renderer performance benchmarks with baseline comparison               |
| `bun run docs:layout`      | Regenerate `docs/repository-layout.md`                                 |
| `bun run docs:examples`    | Regenerate `docs/index.md` and `docs/examples/` from `examples/`       |

Always run `verify` before calling a visual change done. Data caches under
`videos/*/src/data/` are gitignored; loaders fetch them on demand, and `bun run
data:status` / `data:fetch` inspect or populate them.

## Looking at examples

`examples/` holds one small runnable scene per feature — markers, camera helpers,
charts, effects, globe, extrude, earthquakes, and more. Each file can be rendered
directly:

```bash
bun packages/renderer/src/host/cli.ts examples/markers.ts --still 2 --png output/markers.png
bun packages/renderer/src/host/cli.ts examples/effects.ts --check --sheet
```

[docs/index.md](docs/index.md) lists every example with a short summary; the full source
sits right beside it in `examples/`. For a longer worked scene, start with
[guides/walkthrough-map-scene.md](guides/walkthrough-map-scene.md) and
[`videos/map-starter`](videos/map-starter).

## Modifying the renderer

`@video/renderer` is not published to npm. The intended workflow is to clone this repo
and edit the source alongside the video that needs it, keeping both in one commit —
rewriting is cheap and there is no API stability promise. To consume it from another
project, point a `file:` dependency at your local checkout.

- Video-specific code stays in `videos/<name>/src/`.
- Capabilities two or more videos need belong in `packages/renderer/src/` or
  `packages/data/src/`, exercised by an `examples/` scene and tests.
- The renderer core must stay browser-safe (no Node or `@napi-rs/canvas` imports outside
  `src/host/`) and deterministic (no `Math.random()` at render time).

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
