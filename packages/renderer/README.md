# @video/renderer

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Deterministic Canvas2D video rendering with camera tracking, timeline-driven
animation, and Web Mercator / GeoJSON map overlays. The same `VideoSpec` renders
in the browser preview and in headless-Chrome + WebCodecs / ffmpeg exports.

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

Requires Bun 1.5+ or Node 20+. `ffmpeg` (with `libx264` and `aac`) and a Chrome or
Chromium binary (set `VIDEO_CHROME` if it is not in a standard location) are needed for
stills, verification, and export.

## Usage

```ts
import { defineScene, timeline, video } from '@video/renderer';
import { mountPreview } from '@video/renderer/preview';

const cues = timeline({ reveal: 1 });

const scene = defineScene({
  name: 'hello',
  data: {},
  build: () =>
    video({
      duration: cues.end(2), // 1920×1080 @ 60fps by default
      markers: cues,
      render: [
        (f) => {
          f.clear();
          const scale = f.tween('reveal', 1);
          f.circle([960, 540], 50 + 100 * scale, { fill: '#58d5ff' });
        },
      ],
    }),
});

const canvas = document.getElementById('stage') as HTMLCanvasElement;
mountPreview(canvas, scene);
```

A data-free scene can export `video()` directly; `defineScene()` keeps data loaders lazy
until the host resolves the scene. Render a still, a contact sheet, or an MP4 from a scene
file via the CLI:

```bash
bunx video-renderer src/video.ts --still 2
bunx video-renderer src/video.ts --check --sheet
bunx video-renderer src/video.ts --out output/hello.mp4
```

Or call `renderFrame(video, ctx, time)` / `renderVideo(video, projectDir)` from
your own code; `cameraAt(video, time)` samples the camera track, and `validateVideo(video)`
reports static authoring diagnostics.

## Entrypoints

Public entry points come from the package exports map; every exported symbol and
signature is indexed in the generated [API reference](../../docs/reference/api.md).

Data fetching, caching, and conversion (OSM basemaps/routes, geology, terrain, world-atlas
maps) live in the companion [`@video/data`](../data/README.md) package; `@video/renderer`
stays pure drawing and never imports it.

## Documentation

- [Generated reference](../../docs/index.md) — API, CLI flags, commands, examples, layout
- [Installation guide](../../guides/installation.md) — prerequisites and local checkout setup
- [Guides](../../guides/) — map scenes, authoring, OSM, geology and terrain

## License

[MIT](LICENSE) © Joel (jtpotato).
