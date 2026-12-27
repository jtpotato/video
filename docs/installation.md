<!-- @layout Prerequisites and setup options -->

# Installation

## Prerequisites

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

## Option 1 — Clone the repo (recommended for making and modding videos)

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

## Option 2 — Install `@video/renderer` in an existing project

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

## Next steps

Once installed, see the [Quick start](../README.md#quick-start) and
[Commands](../README.md#commands) in the repository README.
