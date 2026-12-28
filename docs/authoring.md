# Authoring a scene

A checklist from a blank project folder to a verified video. For signatures and option
defaults see [docs/api/index.md](api/index.md) (or the signatures-only
[cheat sheet](api/cheatsheet.md)).

## 1. Create the project

```bash
bun run new <name> [--port 5175]
```

This writes `videos/<name>/` with a `package.json` (dev port auto-picked when free-port
omitted), `scenes.json`, and a starter `src/video.ts`, then adds the project to
`videos.json` → `active`. Run `bun install` once and the project is ready to preview and
verify. Projects grow into this shape:

```text
videos/<name>/
├── package.json          # @video/<name>, dev/build/render/still/verify scripts
├── scenes.json           # { "default": "video", "scenes": { "video": "src/video.ts" } }
└── src/
    ├── video.ts          # one scene: export default video({ ... })
    ├── map.ts            # shared layers (basemap, tracks, attributions)
    ├── theme.ts          # shared palette and reusable styles
    └── data/             # loaders + gitignored fetched JSON caches
```

Each file listed in `scenes.json` is an independent video and must default-export the
result of `video(...)`.

## 2. Minimal scene

```ts
import { timeline, video } from '@video/renderer';

const cues = timeline({ arrive: 1.2, outro: 6 });

export default video({
  name: 'my-scene',
  duration: cues.outro + 0.8,
  markers: cues,
  render: [
    (f) => {
      f.clear();
      f.text('Hello', 960, 540, 64);
    },
  ],
});
```

`duration` must be a positive number. Declare every cue with `timeline()` and pass it as
`markers`; helpers accept seconds or marker names (`'arrive'`). Credits can be declared
once on the spec (`attribution: [basemap, route]`) and are drawn on top of every frame;
`camera` takes keyframes or a `(f) => Camera` function for follow-cameras.

## 3. Pick helpers, not primitives

| I want to draw…                 | Call                                                         |
| ------------------------------- | ------------------------------------------------------------ |
| OSM basemap                     | `f.osm(basemap)` (data from `loadOsmBasemap`)                |
| Country outlines                | `f.geo(world.countries)` / `world.borders`                   |
| Transit line                    | `f.track(points, { color, width, casing })`                  |
| Station badge + label           | `f.station([lon, lat], 'Name', { ...stationStyle, code })`   |
| Pin / avatar                    | `f.pin([lon, lat], undefined, pinStyle)`                     |
| Animated arrival along a path   | `f.journey(leg, { origin })` or `f.journey([leg, leg])`      |
| Footpath/road route over a map  | `walkPath(basemap, from, to, { layers, require: true })`     |
| Peak / town labels on 3D ground | `f.groundLabels(labels, { active })`                         |
| Full geology story              | `geologyStory({ data, categories, targets, labels })`        |
| Camera key framing plain coords | `lonLatBounds(points, 0.1)` as a `camera` key value          |
| Credits                         | `f.attribution(basemap, route, { position: 'bottom-left' })` |

One journey leg is an object (`f.journey(leg, options?)`); multiple legs are an array.
Choose the travel mode (`'rail' | 'walk' | 'flight' | 'bus'`) and the leg picks a default
path style and stop symbol; override with `path`, `marker`, and `stop`.

## 4. Reuse styles

Import the reusable style types (`PinStyle`, `StationStyle`) instead of rebuilding option
shapes:

```ts
import { printPinStyle, printStationStyle } from '@video/renderer';
import type { PinStyle, StationStyle } from '@video/renderer';

export const stationStyle: StationStyle = printStationStyle;
export const pinStyle: PinStyle = { ...printPinStyle, metres: 160 };
```

Project avatars live in `assets/` (gitignored) and load in one call:
`await loadProjectImage('avatar.jpg', import.meta.url)`.

## 5. Load data and credit it

```ts
const basemap = await loadOsmBasemap([127.05, 37.64, 127.14, 37.71], {
  cache: new URL('./data/basemap.json', import.meta.url),
  layers: ['ocean', 'green', 'water', 'building', 'road_major', 'road_minor', 'road_path'],
});
```

- `loadOsmBasemap`, `loadOsmRoute`, `loadGeology`, `loadTerrain` fetch from the upstream
  source on first run, cache JSON under `src/data/`, and reuse it afterwards. When you
  need an OSM route relation id, `searchOsmRoutes({ bbox, query })` finds it by name.
- Caches under `src/data/` are served at `/src/data/<file>` in the browser preview, so no
  separate `url` option is needed. `refresh: true` forces a refetch.
- When a cache is stale or a refetch fails offline, the loader warns and falls back to the
  cached data instead of failing the render.
- Every loader returns `attribution`; pass the data objects straight to
  `f.attribution(...)` and duplicates are collapsed.

## 6. Verify, then render

```bash
bun run dev <name>            # live preview with scene switcher + markers
bun run verify <name>         # --check --sheet: issues + contact sheet per scene
bun run render <name>         # MP4 export
bun run ci                    # build, lint, typecheck, test, verify active videos
```

The preview control bar's **Render** button exports the active scene to
`output/<scene>.mp4` with live progress, a Cancel button, and playback/download links;
**Still** downloads the current frame as a PNG. Rendering runs in a background process,
so the preview stays interactive.

`verify` renders sample frames twice (determinism), checks for render errors, non-finite
numbers, blank frames, frozen openings, and timeline markers outside the video duration.
The summary line includes the contact-sheet path; add `--json` (`bun run verify <name>
--json`) for a machine-readable report with per-scene issues and sheet paths. Always
inspect `videos/<name>/output/contact-sheet-<scene>.png`.

## 7. Error messages → fixes

| Message                                                   | Fix                                                               |
| --------------------------------------------------------- | ----------------------------------------------------------------- |
| `Timeline marker "x" is not defined (available: …)`       | Typo in a marker name; use one of the listed names or declare it. |
| `Marker "x" at 12s is outside the video duration (0–10s)` | Raise `duration` or adjust the marker time.                       |
| `video() duration must be a positive number…`             | Pass a finite `duration > 0`.                                     |
| `No connected route from […] to […] over layers …`        | Add the missing road/path layer or check the endpoints.           |
| `Failed to fetch … and no cache exists at …`              | First run needs network access; retry once online.                |
| `… must export a default VideoSpec…`                      | The scene file needs `export default video(...)`.                 |
| `Timeline marker "x" has a circular reference`            | Break the `[name, offset]` cycle in `timeline()`.                 |
