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
`markers`; helpers and camera key times accept seconds or marker names (`'arrive'`);
unknown camera marker names throw with the available markers listed. Credits can be
declared once on the spec (`attribution: [basemap, route]`) and are drawn on top of every
frame; `camera` takes keyframes or a `(f) => Camera` function for follow-cameras.

## 3. Pick helpers, not primitives

| I want to draw…                 | Call                                                                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| OSM basemap + clear             | `basemapLayer(basemap, { variant: 'light', alpha })` (data from `loadOsmBasemap(bbox, { simplify: true })`)                                            |
| Baked basemap raster            | `createBakedBasemap(bbox, data, { variant, span, viewport, oversample })` + `.draw(f)` (lazy; falls back), or `bakeOsmBasemap()` + `f.worldImage(...)` |
| Country outlines / world map    | `worldLayer(world)` (data from `loadWorldMap()`; fills `land`, strokes `borders` once)                                                                 |
| Transit line + station badges   | `transitLine({ points, color, stations })` (station `name`/`label` accept a `PlaceLabel` plate)                                                        |
| Station badge + label           | `f.station([lon, lat], 'Name', { ...stationStyle, code })` (or a `PlaceLabel` as `label`)                                                              |
| Pin / avatar                    | `f.pin([lon, lat], undefined, pinStyle)`                                                                                                               |
| Animated arrival along a path   | `journeyLayer(arrivalLeg({ points, start, end, pin, label }))` or `f.journey(leg, { origin })`                                                         |
| Multi-leg trip with via stops   | `journeyLayer([leg1, leg2])` — `end: 'arrive'` on a leg, `via: [{ fraction, label, station }]`                                                         |
| Full-path underlay beneath leg  | leg `path: { underlay: 0.2 }` (dims the whole path while the reveal draws over it)                                                                     |
| Follow-camera for a journey     | `camera: journeyCamera([leg], { span, lookAhead, markers })`; call `.at(time, viewport)` directly                                                      |
| Camera framing a fixed span     | `cameraForSpan(center, [lonDeg, latDeg], viewport)` as a camera key value                                                                              |
| Snap named stops onto a route   | `routeStops(route.path, { name: { at } })` (nearest point on a segment); `routeStation(route, 'Name')`                                                 |
| Footpath/road route over a map  | `walkPath(basemap, from, to, { layers, require: true })`                                                                                               |
| Town and peak labels on 3D land | `placeLabels([[lon, lat, name, detail]])`, `peakLabels([[lon, lat, name, latin, metres]])`                                                             |
| Full geology story video        | `geologyVideo(geologyStory({ data, categories, targets, labels, attribution: geology }), { name, theme })`                                             |
| Print map theme + styles        | `printMapKit({ avatar, pinMetres })` → `{ theme, stationStyle, pinStyle, flightPinStyle }`                                                             |
| Camera key framing plain coords | `lonLatBounds(points, 0.1)` as a `camera` key value                                                                                                    |
| Credits                         | `f.attribution(basemap, route, { position: 'bottom-left' })`                                                                                           |

One journey leg is an object (`f.journey(leg, options?)`); multiple legs are an array.
Choose the travel mode (`'rail' | 'walk' | 'flight' | 'bus'`) and the leg picks a default
path style and stop symbol; override with `path`, `marker`, and `stop`. A leg can set
`duration` or `end` (seconds or marker name); `via` stops fade in as the traveller passes
and pulse after it, and `path.underlay` draws a faint full path beneath the reveal.
`journeyLayer` returns a callable layer; `layer.state(frame)` resolves the same timing,
progress, and marker location without drawing (e.g. `layer.state(f).legs[0]!.fraction`).
`journeyCamera` follows the active leg's marker across pauses between legs; its returned
camera is callable per frame and has `.at(time, viewport?, markers?)`. Stops accept
`showBeforeArrival: false` to hide the symbol and label until the leg arrives, and
`labelOffset` values on stops and labels are map-scaled — pass
`labelOptions: { offsetSpace: 'screen' }` (or `offsetSpace: 'screen'` on `f.placeLabel`)
for raw screen pixels.

## 4. Worked example: a map arrival scene

`basemapLayer` clears and draws the map, `transitLine` draws the line with its badges,
`arrivalLeg` + `journeyLayer` animates the traveller, and camera keys frame the origin
then the arrival. No manual projection or layer drawing.

```ts
import { loadOsmBasemap, loadOsmRoute, routeSegment, routeStation } from '@video/data';
import {
  arrivalLeg,
  basemapLayer,
  cameraForSpan,
  journeyLayer,
  loadProjectImage,
  printMapKit,
  timeline,
  transitLine,
  video,
} from '@video/renderer';

const cues = timeline({ trainApproach: 1.6, arrive: 5.4, outro: 8 });
const viewport = { width: 1920, height: 1080 };

const basemap = await loadOsmBasemap([127.05, 37.64, 127.14, 37.71], {
  cache: new URL('./data/basemap.json', import.meta.url),
  simplify: true,
});
const line4 = await loadOsmRoute(2718884, {
  cache: new URL('./data/line4.json', import.meta.url),
});
const segment = routeSegment(line4, '409', '408');

const avatar = await loadProjectImage('avatar.jpg', import.meta.url);
const { theme, stationStyle, pinStyle } = printMapKit({ avatar });
const origin = routeStation(line4, '409');
const arrival = routeStation(line4, '408');

const trip = arrivalLeg({
  points: segment.path,
  start: 'trainApproach',
  end: 'arrive',
  pin: pinStyle,
  station: stationStyle,
  label: { primary: 'ByeollaeByeolgaram', secondary: 'Line 4 · 408' },
});

export default video({
  name: 'arrival',
  duration: cues.outro + 0.8,
  markers: cues,
  theme,
  audio: 'assets/audio.m4a',
  camera: [
    [0, cameraForSpan(origin, [0.06, 0.05], viewport)],
    ['trainApproach', cameraForSpan(arrival, [0.04, 0.03], viewport)],
  ],
  render: [
    basemapLayer(basemap, { variant: 'light' }),
    transitLine({
      points: segment.path,
      color: line4.colour,
      stations: [
        { at: origin, name: 'Buramsan', code: '409' },
        { at: arrival, name: 'ByeollaeByeolgaram', code: '408', labelOffset: [0, -40] },
      ],
    }),
    journeyLayer(trip),
  ],
  attribution: [basemap, line4],
});
```

Prefer `camera: journeyCamera(trip, { span: 0.04, lookAhead: 0.1, markers: cues })` when
the camera should track the mover instead of holding fixed keys; call
`camera.at(time, viewport)` in tests or helpers. `flightPinStyle` from `printMapKit` is
the screen-sized pin for world/flight maps.

## 5. Keep it concise

- No manual projection maths: use `f.screen([lon, lat])`, `cameraForSpan`,
  `visibleLonSpan`, or `camera` bbox keys instead of `lonLatToWorld` / zoom arithmetic.
- No manual bake math: `createBakedBasemap(bbox, data, { variant, span, viewport, oversample })`
  (lazy and memoized; `.draw(f)` returns `false` without an offscreen canvas) or
  `bakeOsmBasemap()` + `f.worldImage(baked.image, baked.at, baked.size)`; never
  hand-compute `width` / `targetZoom`.
- No repeated offsets or styles: put shared styles in one `stationStyle` / `labelStyle` /
  `labelOffset` base and override per item; use `printMapKit()` for the light print look.
- No per-scene draw helpers for library features: `basemapLayer`, `worldLayer`,
  `transitLine`, `journeyLayer`, `journeyCamera`, `geologyVideo`, and `f.enter` already
  exist — call them instead of wrapping `f.osm` / `f.track` / `f.journey` / `f.groundLabels`.
- Use the exported animation helpers (`fromCenter`, `mixPoint`, `mixColor`,
  `keyframesPoint`) and `f.enter(at, { out })` for fade-and-rise text instead of writing
  inline lerps.
- One layer per idea in `render`; let `basemapLayer` clear, and declare credits once on
  the spec with `attribution`.

## 6. Reuse styles

Import the reusable style types (`PinStyle`, `StationStyle`) instead of rebuilding option
shapes. `printMapKit()` bundles the light print theme with station, ground-pin, and
flight-pin styles; take the pieces you need:

```ts
import { printMapKit, printPinStyle, printStationStyle } from '@video/renderer';
import type { PinStyle, StationStyle } from '@video/renderer';

export const stationStyle: StationStyle = printStationStyle;
export const pinStyle: PinStyle = { ...printPinStyle, metres: 160 };

// Or the whole kit: theme overrides + styles for one street-level map look.
export const kit = printMapKit({ pinMetres: 160 });
```

Project avatars live in `assets/` (gitignored) and load in one call:
`await loadProjectImage('avatar.jpg', import.meta.url)`.

## 7. Load data and credit it

```ts
const basemap = await loadOsmBasemap([127.05, 37.64, 127.14, 37.71], {
  cache: new URL('./data/basemap.json', import.meta.url),
  layers: ['ocean', 'green', 'water', 'building', 'road_major', 'road_minor', 'road_path'],
  simplify: true,
});
```

- `loadOsmBasemap`, `loadOsmRoute`, `loadGeology`, `loadTerrain` fetch from the upstream
  source on first run, cache JSON under `src/data/`, and reuse it afterwards. When you
  need an OSM route relation id, `searchOsmRoutes({ bbox, query })` finds it by name.
- Pass `simplify: true` (or `{ tolerance, minBuildingSize }`) for basemaps only drawn
  on screen; keep it off when you solve routes over the same data (`walkPath`). By
  default simplification is applied in memory; `persistSimplify: true` writes simplified
  geometry to the cache and records it in metadata so a later unsimplified request
  refetches. `precision` rounds coordinates written to new caches (default 5; 0 disables).
  `routeStation(route, 'Name')` looks up a stop by name or code; `routeStops(path, { name:
{ at } })` snaps declared stops to the nearest point on a path segment and returns each
  one's `location` and `fraction` along it.
- Caches under `src/data/` are served at `/src/data/<file>` in the browser preview, so no
  separate `url` option is needed. `refresh: true` forces a refetch and rewrites the cache.
- Cache files carry a metadata envelope (`{ cache: { format, version, kind, params }, data
}`); a changed bbox, layer set, relation id, simplify tolerance, or precision triggers a
  refetch in Bun (or a browser refresh via the dev server). Legacy files without metadata
  load after structural validation with a one-time warning. Resolved loads are memoized
  per kind, cache location, URL, and params; `clearCacheMemo()` resets memoization.
- When a cache is stale or a refetch fails offline, the loader warns and falls back to the
  cached data instead of failing the render.
- Every loader returns `attribution`; pass the data objects straight to
  `f.attribution(...)` and duplicates are collapsed. `geologyStory()` / `geologyVideo()`
  also accept `attribution: geology` (a loaded source) and carry it onto the video, so
  geology scenes do not hardcode credits.

## 8. Verify, then render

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

## 9. Error messages → fixes

| Message                                                   | Fix                                                                |
| --------------------------------------------------------- | ------------------------------------------------------------------ |
| `Timeline marker "x" is not defined (available: …)`       | Typo in a marker name; use one of the listed names or declare it.  |
| `Marker "x" at 12s is outside the video duration (0–10s)` | Raise `duration` or adjust the marker time.                        |
| `video() duration must be a positive number…`             | Pass a finite `duration > 0`.                                      |
| `No connected route from […] to […] over layers …`        | Add the missing road/path layer or check the endpoints.            |
| `Station "x" not found on route "y"`                      | Check the station name/code in `routeStation()`.                   |
| `Failed to fetch … and no cache exists at …`              | First run needs network access; retry once online.                 |
| `… must export a default VideoSpec…`                      | The scene file needs `export default video(...)`.                  |
| `Timeline marker "x" has a circular reference`            | Break the `[name, offset]` cycle in `timeline()`.                  |
| `Geology label "x" references unknown group "y"`          | Use a label `group` that matches a target `key` (or omit it).      |
| `Geology target "x" legend "y" is not a category`         | Set `legend` to a key in `categories`.                             |
| `geologyVideo() W×H does not match the story viewport`    | Pass the same `viewport` to `geologyStory()` or omit width/height. |
