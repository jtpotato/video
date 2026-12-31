<!-- @layout Worked walkthrough: build a map scene from scratch -->

# Build a map scene from scratch: a station arrival in 15 minutes

A complete walkthrough that takes a blank folder to a verified MP4 using only the
current authoring API: a scene definition with lazy data, a shared map builder, a
print theme and pin kit, an `arrivalLeg()` inside `journeyLayer()`, verification
diagnostics, and a fixture-backed scene test.

For the reference tables see [authoring.md](authoring.md) and the runnable
[examples](../examples/). For a shorter data-free starter, see the
[video project in `videos/map-starter`](../videos/map-starter/src/video.ts).

---

## 1. Create the project

From the repository root:

```bash
bun run new my-arrival --port 5178
bun install
bun run dev my-arrival
```

`bun run new` runs the project scaffolder (`packages/renderer/src/host/init.ts`),
which writes `videos/my-arrival/package.json`, `scenes.json`, and a starter
`src/video.ts`, and adds `my-arrival` to `videos.json` → `active`. We will replace
the starter with this shape:

```text
videos/my-arrival/
├── package.json            # @video/my-arrival, dev/build/still/render/verify scripts
├── scenes.json             # { "default": "video", "scenes": { "video": "src/video.ts" } }
├── assets/                 # gitignored: avatar image and narration audio
└── src/
    ├── video.ts            # scene definition: lazy data + synchronous build
    ├── map.ts              # pure layer builder (basemap, transit line, shared stop/view)
    ├── theme.ts            # static print map kit
    └── data/
        ├── basemap.ts      # loadBasemap(): cached OSM basemap
        └── line.ts         # loadLine(): cached OSM route + derived geometry
```

Each file listed in `scenes.json` is an independent scene video. It default-exports
either a `defineScene()` definition (when it loads data) or a plain `video()` spec
(data-free). `src/data/*.json` caches and `assets/` are gitignored; commit the loader
modules, not the fetched JSON.

---

## 2. Declare data lazily

All I/O belongs in `data` loaders, never at module top level. A scene module that
starts `const basemap = await loadOsmBasemap(...)` fetches on import, which breaks
fixture tests and makes importing any scene a network operation. Declare datasets
with `datasets(import.meta.url)` descriptors and populate the gitignored caches with
`bun run data:fetch my-arrival` (see the generated
[CLI reference](../docs/reference/cli.md)); the loaders below still work as legacy
auto-fetching helpers.

`src/data/basemap.ts`:

```ts
import {
  type BBox,
  dataFile,
  type GeoJSONFeatureCollection,
  loadOsmBasemap,
  type OsmLayer,
  type WithAttribution,
} from '@video/data';

const BBOX: BBox = [127.05, 37.64, 127.14, 37.71];
const LAYERS: readonly OsmLayer[] = [
  'ocean',
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
];

export type BasemapData = WithAttribution<GeoJSONFeatureCollection>;

export const loadBasemap = (): Promise<BasemapData> =>
  loadOsmBasemap(BBOX, {
    cache: dataFile('basemap.json', import.meta.url),
    layers: LAYERS,
    simplify: true,
  });
```

`src/data/line.ts`:

```ts
import { dataFile, loadOsmRoute, type LonLat, routeSegment, routeStation } from '@video/data';

export interface LineData {
  /** Eastbound track from Buramsan (409) to ByeollaeByeolgaram (408). */
  segment: LonLat[];
  origin: LonLat;
  arrival: LonLat;
}

export async function loadLine(): Promise<LineData> {
  const route = await loadOsmRoute(13938877, {
    cache: dataFile('route-13938877.json', import.meta.url),
  });
  return {
    segment: routeSegment(route, '409', '408').path,
    origin: routeStation(route, '409'),
    arrival: routeStation(route, '408'),
  };
}
```

Why this shape:

- **`dataFile(name, import.meta.url)`** resolves `src/data/<name>` from any module
  under the project's `src/` tree. Use `dataDir(import.meta.url)` with the batch
  loaders (`loadOsmRoutes({ line: 13938877 }, { dir: dataDir(import.meta.url) })`,
  `loadOsmBasemaps(...)`) when one module loads several caches; `joinRoutes()`
  stitches route segments and preserves credits.
- **Caches are self-describing.** Each JSON file wraps its payload in a metadata
  envelope (`{ cache: { format, version, kind, params }, data }`). Changing the
  bbox, layer set, relation id, simplify options, or precision triggers a refetch in
  Bun (or a stale refresh in the browser preview). Legacy files without metadata
  load after validation with a one-time warning; resolved loads are memoized
  (`clearCacheMemo()` resets).
- **Browser preview serves `src/data/` at `/src/data/<file>`**, so no `url` option is
  needed. Static builds copy the JSON into `dist/src/data/`.
- **Credits travel with the data.** `loadOsmBasemap()` returns a FeatureCollection
  with `attribution`; `routeSegment(...).path` is tagged non-enumerably with the
  route's OSM credits. Drawing through `basemapLayer()`/`transitLine()` credits them
  automatically — no manual attribution list.
- **No top-level `await`**: the loaders run only when `resolveScene()` resolves the
  scene definition (or when a test calls `captureScene()`), so importing the module
  is side-effect free and tests can pass fixture data instead.

Use `simplify: true` for basemaps that are only drawn. Leave it off when `walkPath()`
solves a route over the same data, since aggressive simplification can disconnect
paths. Need a relation id? `searchOsmRoutes({ bbox, query: '경부선' })` searches live
Overpass by name.

---

## 3. Theme and kit

`src/theme.ts` is static: no data, no avatar, no network. `printMapKit()` returns
the light print theme overrides (including `mapVariant: 'light'` and
`mapStyles`), the station badge style, ground/flight pin styles, and
`basemapOptions` for frame-less baked basemaps.

```ts
import { lightPrintPalette, printMapKit } from '@video/renderer';

export const lineColor = lightPrintPalette.accent;

export const { theme, stationStyle, basemapOptions } = printMapKit();
```

Load the avatar lazily in the scene definition with `loadPrintPinKit()` so
importing `theme.ts` or the scene never touches the filesystem:

```ts
import { defineScene, loadPrintPinKit } from '@video/renderer';

export default defineScene({
  name: 'my-arrival',
  data: { map: loadMap, pins: () => loadPrintPinKit('avatar.jpg', import.meta.url) },
  build: ({ map, pins }) => buildVideo(map, pins),
});
```

Put the image in `videos/my-arrival/assets/avatar.jpg` (the folder is gitignored).
`loadPrintPinKit()` composes `loadProjectImage()` and `printPinKit({ avatar })`;
it resolves `/assets/<name>` in the browser preview and `../assets/<name>`
headless. When the asset is absent it warns once and returns pin styles without an
avatar, and the pin renders without one. Other split helpers: `printTheme()`
(theme only), `printStationStyle`, `printPinStyle`.

---

## 4. Shared map layers

`src/map.ts` is a pure builder over loaded data. It never imports data modules at
module scope and never clears the canvas: `renderFrame()` clears to
`theme.background` once per frame, and `basemapLayer()` draws in world space without
clearing. Add `(f) => f.clear(f.theme.water)` as an earlier layer when you want a
water backdrop behind the map.

```ts
import { basemapLayer, type BBox, type Draw, stationStop, transitLine } from '@video/renderer';

import type { BasemapData } from './data/basemap.ts';
import type { LineData } from './data/line.ts';
import { lineColor } from './theme.ts';

/** Arrival camera framing. */
export const arrivalView: BBox = [127.098, 37.663, 127.124, 37.675, 0.1];

/** ByeollaeByeolgaram (408) stop shared by the arrival leg and any walk scene. */
export const arrivalStop = stationStop({
  code: '408',
  label: { primary: '별내별가람', secondary: 'Byeollae Byeolgaram' },
});

export interface ArrivalMapData {
  basemap: BasemapData;
  line: LineData;
}

/** Build the basemap and transit line layers from loaded data. */
export function createMapLayers({ basemap, line }: ArrivalMapData): {
  basemap: Draw;
  line: Draw;
} {
  return {
    basemap: basemapLayer(basemap), // theme.mapVariant/mapStyles drive the light palette
    line: transitLine({
      points: line.segment,
      color: lineColor,
      width: 12,
      casing: { color: '#ffffff', width: 18 },
      stations: [
        {
          at: line.origin,
          code: '409',
          label: { primary: '불암산', secondary: 'Buramsan' },
        },
        {
          at: line.arrival,
          code: '408',
          label: { primary: '별내별가람', secondary: 'Byeollae Byeolgaram' },
          alpha: 0.9,
        },
      ],
    }),
  };
}
```

Notes:

- `transitLine()` stations are `StationSpec & { at, label }` — set `code` and pass
  `label` (a string or `{ primary, secondary }` frosted plate). There are no
  `name`/`style` bags. Badge fields default to `printStationStyle`; override fields
  directly. The unified `drawLabel()` auto-places labels above badges in screen
  pixels unless you pass `labelOffset` (screen pixels by default; `labelSpace: 'map'`
  opts into map-scaled spacing).
- `stationStop()` builds the shared `JourneyStop` used by `arrivalLeg()`. It hoists
  `alpha`/`label`/`labelOffset`/`labelSpace`/`labelReveal` onto the stop and puts the
  badge style (defaulting to `printStationStyle`) and `code` under `stop.station`.
- Both layers expose `.sources` for diagnostics; because the data is attributed, both
  credit themselves when drawn.

---

## 5. The scene definition

`src/video.ts` declares the lazy data loaders and builds the video synchronously:

```ts
import {
  arrivalLeg,
  defineScene,
  journeyLayer,
  loadPrintPinKit,
  lonLatBounds,
  timeline,
  video,
} from '@video/renderer';

import { loadBasemap } from './data/basemap.ts';
import { loadLine } from './data/line.ts';
import { arrivalStop, arrivalView, createMapLayers } from './map.ts';
import { theme } from './theme.ts';

const cues = timeline({
  trainApproach: 0.15,
  trainArrives: ['trainApproach', 6.4],
});

export default defineScene({
  name: 'my-arrival',
  data: {
    map: async () => ({ basemap: await loadBasemap(), line: await loadLine() }),
    pins: () => loadPrintPinKit('avatar.jpg', import.meta.url),
  },
  build: ({ map, pins }) => {
    const layers = createMapLayers(map);
    const arrival = arrivalLeg({
      points: map.line.segment,
      start: 'trainApproach',
      end: 'trainArrives',
      from: 0.58,
      marker: { pin: pins.pinStyle },
      stop: arrivalStop,
    });
    return video({
      name: 'my-arrival',
      duration: cues.end(1.4), // 6.55s + 1.4s tail
      markers: cues,
      theme,
      camera: [
        [0, lonLatBounds(map.line.segment, 0.13)],
        ['trainArrives', arrivalView],
      ],
      render: [layers.basemap, layers.line, journeyLayer(arrival)],
    });
  },
});
```

Why each part:

- **`data` keys are grouped** (`map`, `pins`): one loader per fixture override. A
  test can replace either key without touching the other, and `describeScene()`
  reports the keys (`['map', 'pins']`).
- **`build` is synchronous and pure.** It receives resolved data, constructs layers,
  and returns a `VideoSpec`. `resolveScene()` runs the loaders in parallel, wraps
  loader errors with the key/name/context, collects build-time diagnostics, and
  memoizes the result per definition (data overrides bypass the memo; failed
  promises are evicted).
- **`arrivalLeg()` is stop-only**: `marker: { pin }` (default `'pin'`) and
  `stop: JourneyStop` (default `{ station: {} }`), with default ease `MOTION_EASE`.
  Use `stationStop()` for station stops; `arrivalLeg()` hides the approach path by
  default (`path: false`) and draws the stop + pulse at the end.
- **Timing comes from markers**: `duration: cues.end(1.4)` derives the duration from
  the last marker plus a tail, and camera keys reference marker names. `video()`
  validates markers, camera keys, scene windows, and timed layer ends at construction
  and throws an actionable error if a marker is unknown or past the duration.
- **Credits are automatic**: `basemapLayer` and `transitLine` credit the OSM data
  they draw. There is no `attribution: [...]` list. Add non-data extras with
  `video.attribution` or `f.credit(...)`; pass `attribution: false` to disable all
  credits and keep the 40px safe bottom (otherwise the attribution strip reserves
  60px).
- **Render order** is `[basemap, line, journey]`. The journey layer is callable as a
  `Draw` and also exposes `.state(frame)`, `.stateAt(time, markers)`, `.timing()`,
  `.end()`, and `.spec`.

Prefer a follow-camera? Replace the key array with
`camera: journeyCamera(arrival, { span: 0.04, lookAhead: 0.1, markers: cues })` (or a
`JourneySpec` shared with the layer) and call `camera.at(time, viewport, markers)` in
tests.

---

## 6. Verify and read diagnostics

```bash
bun run verify my-arrival
bun run verify my-arrival --json
```

`bun run verify <project>` runs the CLI with `--check --sheet` for every scene in the
project:

1. **Static diagnostics** from `validateVideo(video)` — marker range/finiteness,
   camera keys (unknown markers, order, range, finiteness), scene windows, timed
   layers, journey/geology audits, and build-time diagnostics captured by
   `resolveScene()`.
2. **One recorded render pass** through the browser host — time-ref uses inside draw
   callbacks (`tween-out-of-range`), resolved camera finiteness, label checks
   (`label-offscreen`, `label-clipped`, `label-safe-area`, `label-overlap` for
   plate/station pairs), and attribution checks (`attribution-missing` when a layer
   exposes `.sources` whose credit was not drawn).
3. **Determinism, blank-frame, and start-motion checks** — frames are rendered twice
   and compared; uniform frames warn (`blank`); a frozen opening fails
   (`no-motion-start`).

Warnings are advisory and do not fail verification; errors do. The summary line
includes the contact-sheet path (`videos/my-arrival/output/contact-sheet.png` for a
single-scene project, or `output/contact-sheet-<scene>.png` for multi-scene
projects). Always open the sheet. Use `--still 3.2` (or
`bun run still my-arrival --still 3.2`) to inspect one moment.

Common diagnostics and fixes:

| Diagnostic kind                                    | What it means                                                                   | Fix                                                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `marker-out-of-range`                              | A marker sits after the video duration                                          | Raise `duration` (`cues.end(tail)`) or move the marker earlier                                                   |
| `marker-at-end`                                    | A marker is at the final frame, so its end state is never held                  | Add a tail (`cues.end(0.8)`)                                                                                     |
| `unknown-marker`                                   | A camera key, window, tween, or journey names a marker that is not in `markers` | Declare it in `timeline()` or use one of the available names                                                     |
| `camera-key-order` / `camera-key-out-of-range`     | Camera keys are out of order or past the duration                               | Reorder keys or raise `duration`                                                                                 |
| `scene-window-order` / `scene-window-out-of-range` | A scene window ends before it starts or past the duration                       | Fix `in`/`out` or raise `duration`                                                                               |
| `tween-out-of-range`                               | `f.tween`/`f.stagger`/`f.fade`/`f.enter` finishes after the duration            | Shorten the duration or raise `duration`                                                                         |
| `journey-out-of-range`                             | A journey leg starts/ends after the duration or is inverted                     | Raise `duration` or fix `start`/`end`                                                                            |
| `journey-empty-path`                               | A leg has fewer than two points (often a `require: false` `walkPath()` miss)    | Add the missing road/path layer, fix endpoints, or let `walkPath()` throw                                        |
| `journey-stop-label-out-of-range`                  | `labelReveal` pushes a stop label past the duration                             | Use a negative `labelReveal` or raise `duration`                                                                 |
| `walkPath` throws                                  | `No connected route from […] to […] over layers …`                              | Add the missing road/path layer or check endpoints; pass `require: false` only for intentionally optional routes |
| `label-offscreen` / `label-clipped`                | A drawn label leaves the canvas or is clipped                                   | Move the label (`labelOffset` is screen pixels by default; `labelSpace: 'map'` scales with the map)              |
| `label-safe-area`                                  | A label intrudes on the reserved attribution strip or safe inset                | Move it clear of the bottom strip                                                                                |
| `label-overlap`                                    | Two plate/station labels overlap by more than 25% of the smaller label          | Offset one label or shorten its text                                                                             |
| `attribution-missing`                              | A layer with `.sources` drew attributed data without crediting it               | Draw through an auto-crediting primitive, call `f.credit(data)`, or add it to `video.attribution`                |
| `non-finite` / `nondeterministic` / `render-error` | A runtime drawing problem                                                       | Fix the NaN/state/error; verify names the frame time                                                             |
| `no-motion-start`                                  | Every frame in the opening window is identical                                  | Animate at `t=0`; `startMotionWindow: 0` disables the check in custom verifies                                   |

The browser preview (`bun run dev my-arrival`) shows the same **static**
`validateVideo()` diagnostics in a panel under the stage (it does not render
sampled frames). `labels: false` / `diagnostics: false` on `verifyVideo()` opt out of
the runtime label checks or all diagnostics temporarily.

---

## 7. Test the scene

Tests use the browser-safe `@video/renderer/testing` entry — no native canvas, no
exporting internals from the scene. First add a small typed fixture (synthetic test
data, not a regenerable cache) at `tests/fixtures/my-arrival.ts`:

```ts
import type { GeoJSONFeatureCollection } from '@video/data';
import { printPinStyle, type PrintPinStyles } from '@video/renderer';

import type { LineData } from '../../videos/my-arrival/src/data/line.ts';

export interface ArrivalFixture {
  map: { basemap: GeoJSONFeatureCollection; line: LineData };
  pins: PrintPinStyles;
}

export const arrivalFixture: ArrivalFixture = {
  map: {
    basemap: { type: 'FeatureCollection', features: [] },
    line: {
      segment: [
        [127.105, 37.668],
        [127.112, 37.671],
      ],
      origin: [127.105, 37.668],
      arrival: [127.112, 37.671],
    },
  },
  pins: { pinStyle: { ...printPinStyle, metres: 160 }, flightPinStyle: printPinStyle },
};
```

Then `tests/my-arrival.test.ts`:

```ts
import { describe, expect, test } from 'bun:test';

import { validateVideo } from '@video/renderer';
import {
  captureFrame,
  captureScene,
  describeScene,
  frameAt,
  pinTip,
  resolveScene,
  sceneCameraAt,
} from '@video/renderer/testing';

import arrivalScene from '../videos/my-arrival/src/video.ts';
import { arrivalFixture } from './fixtures/my-arrival.ts';
import { hasVideoCaches } from './helpers/scene-data.ts';

describe('my-arrival scene (fixtures)', () => {
  test('declares lazy data keys matching the fixture', () => {
    expect(describeScene(arrivalScene).dataKeys).toEqual(['map', 'pins']);
  });

  test('validates with no error diagnostics and builds deterministically', async () => {
    const video = await resolveScene(arrivalScene, { data: arrivalFixture });
    expect(validateVideo(video).filter((d) => d.severity === 'error')).toEqual([]);
    const a = captureFrame(video, 0);
    const b = captureFrame(video, 0);
    expect(a.texts).toEqual(b.texts);
  });

  test('labels the departure and arrival stops', async () => {
    const video = await resolveScene(arrivalScene, { data: arrivalFixture });
    expect(captureFrame(video, 0).text).toContain('불암산');
    const end = captureFrame(video, video.duration - 0.2);
    expect(end.text).toContain('별내별가람');
    expect(end.text).toContain('Byeollae Byeolgaram');
  });

  test('resolves the arrival camera and pin position', async () => {
    const video = await resolveScene(arrivalScene, { data: arrivalFixture });
    expect(sceneCameraAt(video, 1)).toBeDefined();
    expect(frameAt(video, 1).camera.zoom).toBeGreaterThan(0);
    const capture = await captureScene(arrivalScene, video.duration - 0.2, {
      data: arrivalFixture,
    });
    const [x, y] = pinTip(capture.calls);
    expect(x).toBeGreaterThan(0);
    expect(y).toBeGreaterThan(0);
  });
});

describe.skipIf(!hasVideoCaches('my-arrival', ['basemap.json', 'route-13938877.json']))(
  'my-arrival scene (cached data)',
  () => {
    test('renders the real basemap with credits', async () => {
      const capture = await captureScene(arrivalScene, 0);
      expect(capture.text).toContain('불암산');
      expect(capture.text).toContain('OpenStreetMap');
    });
  },
);
```

Helper notes:

- `resolveScene(source, { data })` resolves a definition (or module namespace or
  plain spec); `captureScene(source, time, { data, record })` resolves and draws one
  frame through the mock context; `captureFrame(video, time, { record })` draws an
  already-resolved spec.
- `createMockContext()` records Canvas2D calls and property writes; `drawnTexts()`
  extracts `fillText`/`strokeText` strings; `pinTip()` returns the last pin/traveller
  anchor from recorded calls.
- `frameAt(video, time, ctx?)` builds a `Frame` with the resolved camera for
  projection queries; `sceneCameraAt(video, time, viewport?)` resolves key arrays and
  `JourneyCamera.at`. For an arbitrary `(frame) => Camera` function, pass a frame to
  `cameraAt(video, time, { frame })` (or use `frameAt`/`sceneCameraAt`, which build
  one on a mock context).
- `captureFrame(..., { record: true })` exposes `frame.timeUses`, `frame.labels`, and
  `frame.credits` for diagnostics-style assertions.
- Fixture tests run in the GitHub tier (`ci:github`) without caches or network. Data-backed
  integration tests are gated with `hasVideoCaches(project, files)` from
  `tests/helpers/scene-data.ts` and skip cleanly when caches are absent. `tests/helpers/mock-ctx.ts`
  re-exports `createMockContext` as `createMockCtx` for older tests.

---

## 8. Render

```bash
bun run render my-arrival
```

This exports `videos/my-arrival/output/my-arrival.mp4` (multi-scene projects write
`output/<scene>.mp4` per scene). Add narration with `audio: 'assets/audio.m4a'` in
`video()` or `--audio assets/audio.m4a` on the CLI; `renderVideo()` muxes the audio
when present and otherwise renders silently with a warning.

Final checklist:

- [ ] `bun run typecheck` passes.
- [ ] `bun run verify my-arrival` reports 0 errors and no actionable warnings.
- [ ] `videos/my-arrival/output/contact-sheet.png` shows the expected labels, pin
      position, framing, and credit line.
- [ ] `bun test tests/my-arrival.test.ts` passes without caches.
- [ ] No data caches or `assets/` files are staged in git.
- [ ] Commit the loader modules, scene files, map/theme/pins, and test fixture.

---

## 9. What not to write

- **No top-level `await load…()`** in scene or data modules. Use `defineScene()` and
  loader thunks so importing a scene never fetches.
- **No manual projection or bake math**: use `f.screen(lonLat)`,
  `f.worldToScreen(worldPoint)`, `cameraForSpan`, `lonLatBounds`, and callable
  `createBakedBasemap(bbox, data, { ...basemapOptions, span, viewport, oversample })`
  instead of `lonLatToWorld`/`width`/`targetZoom` arithmetic or `f.worldImage` by
  hand.
- **No manual credit lists**: data drawn through `basemapLayer`, `worldLayer`,
  `transitLine`, `journeyLayer`, `createBakedBasemap`, `f.osm`, `f.geo`, or
  `f.geology` credits itself. Use `video.attribution`/`f.credit()` only for non-data
  extras (e.g. flight tracks, terrain raster).
- **No test-only exports**: tests use `resolveScene`/`captureScene`/`captureFrame`
  and fixtures, not exported `world`/`story`/`layers` singletons.
- **No legacy one-call helpers in new scenes**: prefer `arrivalLeg()` +
  `journeyLayer()` over `drawArrival`/`f.arrival`, `transitLine()` over `f.track()` +
  `f.station()` loops, `stationStop()` over hand-built stop objects, and
  `journeyCamera()` over hand-written follow-camera functions. The legacy primitives
  remain exported and tested for custom drawing; see the legacy table in
  [authoring.md](authoring.md#13-legacy-and-low-level-api).
- **No removed APIs**: `f.walkPath` and `f.toScreen` are gone; use top-level
  `walkPath()` (throws by default when disconnected; `require: false` for optional
  routes) and `f.screen`/`f.worldToScreen`. `StationOptions.size` is gone (use
  `radius`); `basemapLayer`/`worldLayer` never clear.
