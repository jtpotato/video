<!-- @layout Installation guide: prerequisites, clone/template, local checkout -->

# Installation

`@video/renderer` is **not published to npm** and there are no plans to publish
it. Everything runs from a local checkout of the repository — clone it, or click
**Use this template** on [jtpotato/video](https://github.com/jtpotato/video) to
start your own repository.

## Prerequisites

| Requirement                  | Version                                 | Needed for                                                             |
| ---------------------------- | --------------------------------------- | ---------------------------------------------------------------------- |
| [Bun](https://bun.sh)        | `1.5.0` or newer (`.bun-version`)       | TypeScript runtime, tests, bundling, dev server, package scripts       |
| [ffmpeg](https://ffmpeg.org) | any recent build with `libx264` + `aac` | MP4 export only (not needed for preview, stills, or `--check --sheet`) |
| Chrome or Chromium           | a recent build                          | Stills, verify, QA, and export (set `VIDEO_CHROME` if not found)       |

Offline vector maps come from bundled `world-atlas` TopoJSON — no map tiles, API
keys, or network access at render time.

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
bun run ci:local
bun --filter @video/map-starter dev
```

Prefer a fresh repository of your own? Use GitHub's **Use this template** button
on [jtpotato/video](https://github.com/jtpotato/video) and follow the same steps.

`bun install` installs the active workspaces and builds
`packages/renderer/dist` via a `postinstall` hook. You do **not** need to rebuild
after editing `packages/renderer/src`: Bun runs the TypeScript sources directly,
and the root TypeScript config uses the `"bun"` export condition so typechecking
follows the sources too. `dist/` (gitignored) is only needed when a local
checkout of the package is consumed outside Bun — by Node, the `video-renderer`
CLI binary, or browser bundlers.

## Option 2 — Use `@video/renderer` from a local checkout in another project

The package is not on npm, so point your other project at your local checkout of
this repository instead of a registry version:

```bash
# from the other project, with a local checkout of jtpotato/video nearby
bun add file:../video/packages/renderer
# or
npm install /path/to/video/packages/renderer
```

Or add it to the project's `package.json` yourself (a `file:` dependency,
`workspace:*` in a Bun workspace that includes the checkout, or a copied
`packages/renderer` folder). Because the exports map sends Bun to `src/*.ts` and
Node/bundlers to `dist/*.js`, build `dist/` once in the checkout before using it
under Node or a bundler (`bun install` at the repo root already does this via
`postinstall`, or run `bun run build` in `packages/renderer`).

The package ships both TypeScript sources (used by Bun) and compiled ESM +
`.d.ts` files in `dist/` (used by Node, bundlers, and the `video-renderer` CLI).
It supports Bun 1.5+ and Node 20+. With the local dependency installed, the CLI
is on your `node_modules/.bin`:

```bash
bunx video-renderer src/video.ts --still 8
npx video-renderer src/video.ts --check --sheet
```

If you expect to change how rendering works, use Option 1 instead — modifying a
dependency is much less pleasant than modifying a file in your own checkout.

## Next steps

Once installed, see the [Quick start](../README.md#quick-start) and the generated
[commands reference](../docs/reference/commands.md) and
[CLI reference](../docs/reference/cli.md).
