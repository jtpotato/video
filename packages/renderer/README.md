# @video/renderer

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Deterministic Canvas2D video rendering with camera tracking, timeline-driven
animation, and Web Mercator / GeoJSON map overlays. The same `VideoSpec` renders
in a browser preview and in headless Skia + ffmpeg exports.

Part of [jtpotato/video](https://github.com/jtpotato/video). **If you want to
customise the renderer itself, clone the repository and edit the source** — the
monorepo is designed to let a video and its renderer change in one commit. Use
this package when you want to consume the existing API from another project.

## Installation

This package is **not published to npm** — use a local checkout of
[jtpotato/video](https://github.com/jtpotato/video). Clone it (or click **Use this
template**) and install the package from that path:

```bash
bun add file:../video/packages/renderer
# or
npm install /path/to/video/packages/renderer
```

You can also copy `packages/renderer` into your own workspace. Bun resolves the
TypeScript sources directly; Node and bundlers use the compiled ESM and `.d.ts`
files in `dist/`, so build them once in the checkout (`bun install` at the repo
root does this via `postinstall`, or run `bun run build` in `packages/renderer`).

Requires Bun 1.5+ or Node 20+. `ffmpeg` (with `libx264` and `aac`) is needed only
for MP4 export; `@napi-rs/canvas` provides prebuilt Skia binaries for macOS,
Linux, and Windows.

## Usage

```ts
import { type Frame, tween, type VideoSpec } from '@video/renderer';
import { mountPreview } from '@video/renderer/preview';

export const video: VideoSpec = {
  name: 'hello',
  width: 1920,
  height: 1080,
  fps: 60,
  duration: 5,
  markers: { reveal: 1 },
  render(frame: Frame) {
    frame.clear();
    const scale = tween(frame.time, frame.at('reveal'), 1);
    frame.circle([960, 540], 50 + 100 * scale, { fill: '#58d5ff' });
  },
};

const canvas = document.getElementById('stage') as HTMLCanvasElement;
mountPreview(canvas, video);
```

Render a still, a contact sheet, or an MP4 from a `VideoSpec` file via the CLI:

```bash
bunx video-renderer src/video.ts --still 2
bunx video-renderer src/video.ts --check --sheet
bunx video-renderer src/video.ts --out output/hello.mp4
```

Or call `renderFrame(video, ctx, time)` / `renderVideo(video, projectDir)` from
your own code.

## Entrypoints

| Import                      | Contents                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `@video/renderer`           | Browser-safe core: `VideoSpec`, `Frame`, animation, scenes, camera, shapes, text, themes, map projection and overlays |
| `@video/renderer/preview`   | `mountPreview`, `mountPreviewScenes` — browser scrubber, frame stepping, markers, audio sync, scene switcher          |
| `@video/renderer/render`    | `renderVideo` — headless Skia + ffmpeg MP4 export                                                                     |
| `@video/renderer/verify`    | `verifyVideo`, `contactSheet`, `sampleTimes` — determinism and blank-frame checks                                     |
| `@video/renderer/cli`       | CLI entrypoint (also available as the `video-renderer` binary)                                                        |
| `@video/renderer/dev`       | `Bun.serve` live preview server with generated page + HMR (Bun-only)                                                  |
| `@video/renderer/build`     | Static preview bundle builder for a video project (Bun-only)                                                          |
| `@video/renderer/benchmark` | `runBenchmarks`, `compareReports`, `defaultBenchmarks`, `benchmarkVideo` — renderer performance benchmarks            |

Data fetching, caching, and conversion (OSM basemaps/routes, world-atlas maps) live in
the companion [`@video/data`](../data/README.md) package; `@video/renderer` stays pure drawing.

## Documentation

- [Installation guide](https://github.com/jtpotato/video/blob/main/docs/installation.md)
  — prerequisites, cloning the monorepo, and installing `@video/renderer`
- [Repository README](https://github.com/jtpotato/video#readme) — commands,
  quick start, and modding guide
- [Agents Guide / full API](https://github.com/jtpotato/video/blob/main/AGENTS.md)

## License

[MIT](LICENSE) © Joel (jtpotato).
