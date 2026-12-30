/** @layout Generates the comprehensive API reference from renderer JSDoc */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  type ClassDoc,
  type CliFlagDoc,
  type DocBlock,
  type ExportDoc,
  parseCliFlagArray,
  type ParsedModule,
  parseModule,
} from './api-docs/parse.ts';
import {
  DocBuilder,
  type EntryPointRow,
  type FrameGroup,
  renderCliFlagsTable,
  renderEntryPointsTable,
  renderExport,
  renderFrameExport,
  renderModuleHeader,
  signatureLines,
} from './api-docs/render.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = 'docs/api';
const LEGACY_OUT = 'docs/api.md';
const CLI_FLAGS_FILE = 'packages/renderer/src/host/cli-flags.ts';

interface SectionSpec {
  title: string;
  intro: string;
  files: string[];
  frameGroups?: FrameGroup[];
}

interface PageSpec {
  slug: string;
  title: string;
  summary: string;
  sections: string[];
  quickStart?: boolean;
  cli?: string[];
  /** Host/CLI/benchmark page; signatures go into host-cheatsheet.md instead of cheatsheet.md. */
  host?: boolean;
}

const FRAME_GROUPS: FrameGroup[] = [
  {
    title: 'Frame state and transforms',
    methods: [
      'clear',
      'withAlpha',
      'withCamera',
      'withTransform',
      'withClip',
      'withBlend',
      'worldToScreen',
      'worldRect',
      'child',
    ],
  },
  {
    title: 'Frame shapes and plates',
    methods: [
      'rect',
      'roundedRect',
      'circle',
      'ellipse',
      'line',
      'polyline',
      'polygon',
      'arrow',
      'dots',
      'plate',
      'placeLabel',
    ],
  },
  {
    title: 'Frame text, images, and credits',
    methods: ['text', 'measureText', 'image', 'worldImage', 'attribution', 'credit', 'drawCredits'],
  },
  {
    title: 'Frame time and animation',
    methods: ['at', 'tween', 'stagger', 'pulse', 'fade', 'enter'],
  },
  {
    title: 'Frame map overlays',
    methods: [
      'geo',
      'osm',
      'points',
      'grid',
      'screen',
      'route',
      'marker',
      'callout',
      'chip',
      'peakMarker',
      'pin',
      'track',
      'station',
      'train',
      'arrival',
      'bus',
      'busStop',
      'journey',
    ],
  },
  {
    title: 'Frame 3D camera and geology',
    methods: [
      'withCamera3d',
      'toScreen3d',
      'screen3d',
      'scale3d',
      'toScale3d',
      'camera3dAt',
      'groundLabels',
      'geology',
      'geologyLegend',
      'bokeh',
    ],
  },
  {
    title: 'Frame diagnostics and recording',
    methods: ['recordTimeUse', 'noteLabel'],
  },
];

const SECTIONS: SectionSpec[] = [
  {
    title: 'video() and VideoSpec',
    intro:
      'The compact entry point: `video()` fills 1920×1080 @ 60fps defaults, validates markers/camera/windows at construction, and returns a `VideoSpec`; `renderFrame()` draws one frame as a pure function of time; `cameraAt()`/`camera3dAt()` query the resolved camera at any time without rendering.',
    files: ['packages/renderer/src/core/video.ts'],
  },
  {
    title: 'Frame',
    intro:
      'The drawing surface passed to every layer. Properties are listed first, then methods grouped by area. All methods delegate to Canvas2D, so the same video code runs in the browser preview and in headless Skia rendering. Credits are collected on every frame and drawn after render layers unless `video.attribution` is `false`.',
    files: ['packages/renderer/src/core/frame.ts'],
    frameGroups: FRAME_GROUPS,
  },
  {
    title: 'Timeline markers',
    intro:
      'Declare named narration cues in code with `timeline()`: absolute seconds or offsets relative to another marker, referenced by name from timing helpers, scene windows, camera keys, and journeys. `TimeRef`/`DurationRef`/`MarkerSource` type those references everywhere.',
    files: ['packages/renderer/src/core/timeline.ts'],
  },
  {
    title: 'Scenes and composition',
    intro:
      'Scene windows, `sequence()`, `reveal()`, and the render-tree walkers used by validation fade layers in and out on narration cues. Times accept seconds, marker names, or `[name, offset]` references. For lazy scene modules (`defineScene`) see the [Scene definitions](scene-definitions.md) page.',
    files: ['packages/renderer/src/core/scene.ts'],
  },
  {
    title: 'Declarative layers',
    intro:
      'Declarative layer descriptors: element layers, `group()` containers with stagger/style/camera, enter/exit transitions, `compileLayer()`, and the layer factory modules (primitives, map, typography, effects, charts, particles, globe, terminator, extrude, camera, audio).',
    files: [
      'packages/renderer/src/core/layer.ts',
      'packages/renderer/src/layers/primitives.ts',
      'packages/renderer/src/layers/map.ts',
      'packages/renderer/src/layers/typography.ts',
      'packages/renderer/src/layers/transition.ts',
      'packages/renderer/src/layers/effects.ts',
      'packages/renderer/src/layers/chart.ts',
      'packages/renderer/src/layers/particles.ts',
      'packages/renderer/src/layers/globe.ts',
      'packages/renderer/src/layers/terminator.ts',
      'packages/renderer/src/layers/extrude.ts',
      'packages/renderer/src/layers/camera.ts',
      'packages/renderer/src/layers/audio.ts',
    ],
  },
  {
    title: 'Scene definitions',
    intro:
      'Lazy scene definitions: `defineScene({ name?, data, build })` declares named data loaders plus a synchronous `build(data) => VideoSpec`; `resolveScene()` runs loaders in parallel, applies fixture overrides, and validates the built spec. Importing a scene module never fetches or awaits data.',
    files: ['packages/renderer/src/core/scene-definition.ts'],
  },
  {
    title: 'Diagnostics',
    intro:
      'One authoring diagnostic vocabulary shared by `validateVideo()`, verify, dev/preview, and tests: `Diagnostic` kinds, `validateVideo()` static checks (markers, camera keys, scene windows, timed layers, layer/video audits), build-time diagnostic capture, and `formatDiagnostic()`.',
    files: ['packages/renderer/src/core/diagnostics.ts'],
  },
  {
    title: 'Testing helpers',
    intro:
      'Browser-safe scene testing entry `@video/renderer/testing`: a recording mock Canvas2D context, `captureFrame()`/`captureScene()` frame captures, `frameAt()`/`sceneCameraAt()` camera queries, and text/pin assertions — no native canvas or test framework required.',
    files: ['packages/renderer/src/testing/index.ts'],
  },
  {
    title: 'Animation and easing',
    intro:
      'Pure easing, tween, keyframe, fade, stagger, and pulse helpers. `Frame` wraps the time-bound ones as methods. `MOTION_EASE` and `FADE_EASE` are the shared defaults for motion and fades.',
    files: ['packages/renderer/src/core/animation.ts'],
  },
  {
    title: 'Animatable values',
    intro:
      'Declarative animation values: `progress()`, `keys()`, `spring()`, and `mix()` return pure `ValueTrack`s resolved by `resolveAnimatable()`, and `mixValue()` interpolates numbers, colors, vectors, rects, point arrays, cameras, and plain objects.',
    files: [
      'packages/renderer/src/core/animatable.ts',
      'packages/renderer/src/core/interpolate.ts',
    ],
  },
  {
    title: 'Camera',
    intro:
      'World-space camera, keyframe interpolation, and world/screen transforms. Zoom interpolates geometrically to avoid jarring speed changes.',
    files: ['packages/renderer/src/core/camera.ts'],
  },
  {
    title: 'Camera 3D',
    intro:
      'Perspective 3D camera orbiting a lon/lat target: pitch (tilt), heading, zoom, and field of view, with keyframe interpolation and projection of 3D world points. Use `camera3d` in a `VideoSpec` (or `f.camera3dAt`) to animate an oblique map view and extrude regions vertically.',
    files: ['packages/renderer/src/core/camera3d.ts'],
  },
  {
    title: 'Bokeh and depth of field',
    intro:
      'Fast depth-of-field compositing for the 3D camera: scene content blurs away from a focus depth or focus location on both the near and far sides, using a downscaled mip pyramid and smooth low-resolution depth masks (no canvas filter dependency).',
    files: ['packages/renderer/src/draw/bokeh.ts'],
  },
  {
    title: 'Theme',
    intro:
      'Theme colors, font stacks, type scale, and `mapVariant`/`mapStyles` for basemaps. Pass partial overrides via `video({ theme })` or `createTheme()`. Presets and kits: `printTheme()`, `printStationStyle`, `printPinStyle`, `printPinKit({ avatar })`, `loadPrintPinKit(asset, import.meta.url)` (lazy project avatar to pin styles), and `printMapKit()` (theme, station style, pins, and `basemapOptions`).',
    files: ['packages/renderer/src/draw/theme.ts', 'packages/renderer/src/draw/theme-presets.ts'],
  },
  {
    title: 'Shapes',
    intro:
      'Shape styles, rectangle normalization, path tracing, and arrow drawing. `Frame` wraps these as methods.',
    files: ['packages/renderer/src/draw/shapes.ts'],
  },
  {
    title: 'Dot clouds',
    intro:
      'Deterministic seeded scatter of dots inside a circle for decorative point clouds and particle fields.',
    files: ['packages/renderer/src/draw/dots.ts'],
  },
  {
    title: 'Text',
    intro:
      'Text style resolution, font strings, wrapping, drawing, and measurement. `Frame.text()` and `Frame.measureText()` apply the theme font and colors.',
    files: ['packages/renderer/src/draw/text.ts'],
  },
  {
    title: 'Plates and place labels',
    intro:
      'Frosted-glass plate backdrop for labels and callouts, with a translucent fill fallback when backdrop blur is unavailable, stacked frosted-plate place labels, 3D ground labels, and the unified `drawLabel()` placement helper used by stations, stops, markers, and pins (screen-pixel offsets by default; auto placement above the symbol).',
    files: [
      'packages/renderer/src/draw/plate.ts',
      'packages/renderer/src/draw/place-label.ts',
      'packages/renderer/src/draw/label.ts',
      'packages/renderer/src/draw/ground-labels.ts',
    ],
  },
  {
    title: 'Attributions',
    intro:
      'Source credit metadata (`Attribution`), automatic credits collected through `Frame.credit()`/`frame.credits` whenever attributed data is drawn, `.sources` on layer factories for diagnostics, and the corner credit line drawn once after render layers. `video.attribution` adds manual extras or disables credits with `false`.',
    files: ['packages/renderer/src/draw/attribution.ts'],
  },
  {
    title: 'Images',
    intro: 'Host-agnostic image loading for browser preview and headless Skia.',
    files: ['packages/renderer/src/core/image.ts'],
  },
  {
    title: 'Caching and platform',
    intro:
      'Path2D, gradient/pattern, and offscreen static-layer caches shared by the browser preview and headless Skia. Hosts register their Path2D and canvas factories via `registerCanvasPlatform()`.',
    files: [
      'packages/renderer/src/core/platform.ts',
      'packages/renderer/src/draw/cache.ts',
      'packages/renderer/src/draw/layer-cache.ts',
    ],
  },
  {
    title: 'Map projection and GeoJSON',
    intro:
      'Web Mercator projection (`WORLD_SIZE = 4096`), `BBox`/`GeoBounds` geographic bounds, camera fitting, GeoJSON drawing and basemap simplification, graticules, `basemapLayer()`/`worldLayer()` scene layers, and great-circle arc sampling. GeoJSON stroke widths are screen pixels.',
    files: [
      'packages/renderer/src/map/projection.ts',
      'packages/renderer/src/map/geodesic.ts',
      'packages/renderer/src/map/geojson.ts',
      'packages/renderer/src/map/simplify.ts',
      'packages/renderer/src/map/layers.ts',
    ],
  },
  {
    title: 'Terrain hillshade',
    intro:
      'Terrain elevation grids rasterised as a paper-style hillshade: lazy memoized offscreen rasters positioned in world space (`createHillshade()`), a per-frame-alpha render layer (`terrainLayer()`), automatic terrain attribution, and the shared `TerrainGrid` type re-exported by `@video/data`.',
    files: ['packages/renderer/src/map/terrain.ts'],
  },
  {
    title: 'Geology layer',
    intro:
      'Categorized GeoJSON geology units with a palette and legend, per-unit highlights (dim others, emphasize the selected unit), optional metric elevation extrusion with shaded side walls and painter depth sorting, and bounds helpers that measure the extent of selected units from the data.',
    files: ['packages/renderer/src/map/geology.ts'],
  },
  {
    title: 'Geology stories',
    intro:
      'Declarative geology scenes: declare categories, highlighted targets, labels, and legend options; `geologyStory()` derives bounds, camera keys, highlight fades, automatic bokeh focus, and the emphasized legend entry. `geologyVideo()` wraps a story in a `VideoSpec` with underlays/overlays, and `@video/data` `kigamStoryData()` supplies the KIGAM data/categories/classifier/attribution preset.',
    files: ['packages/renderer/src/map/geology-story.ts'],
  },
  {
    title: 'OSM basemaps and points',
    intro:
      'Fixed OSM layer taxonomy, built-in dark/light palettes, theme-driven basemap drawing, callable baked basemaps with live fallback, and screen-constant point lists. `basemapLayer()` never clears; `renderFrame()` clears to `theme.background`. See [docs/osm.md](../osm.md) for the fetch workflow and layer table.',
    files: ['packages/renderer/src/map/osm.ts'],
  },
  {
    title: 'Overlays: routes, markers, pins, and callouts',
    intro:
      'Screen-space overlays anchored to lon/lat locations: routes, markers, location pins, and callouts.',
    files: ['packages/renderer/src/map/overlay.ts'],
  },
  {
    title: 'Path sampling and pathfinding',
    intro:
      'Arc-length sampling and trimming for projected polylines, plus a walkable graph and shortest-path solver over GeoJSON line features. `walkPath()` throws a descriptive error when disconnected by default; pass `require: false` for intentionally optional routes.',
    files: ['packages/renderer/src/map/path.ts', 'packages/renderer/src/map/pathfind.ts'],
  },
  {
    title: 'Transit: tracks, stations, trains, buses, and arrivals',
    intro:
      'Rail tracks, station badges, top-down trains, bus markers and stops, and one-call arrivals along lon/lat paths. `transitLine()` stations are `StationSpec & { at, label }`; the unified `drawLabel()` places labels above badges by default. The legacy draw helpers remain exported for custom drawing.',
    files: ['packages/renderer/src/map/transit.ts'],
  },
  {
    title: 'Journeys: multi-leg travel',
    intro:
      'Ordered travel legs across rail, walk, flight, and bus modes: progressive path reveal, a travelling pin, train, or bus that hands over at stops, pauses, arrival pulses, and stop labels. `arrivalLeg()` is a thin `JourneyLeg` wrapper (`marker`/`stop`, default `MOTION_EASE`); `stationStop()` builds station stops; `journeyLayer()` and `journeyCamera()` share a `JourneySpec` and expose state/timing queries.',
    files: [
      'packages/renderer/src/map/stop.ts',
      'packages/renderer/src/map/journey-spec.ts',
      'packages/renderer/src/map/journey-camera.ts',
      'packages/renderer/src/map/journey-draw.ts',
      'packages/renderer/src/map/journey.ts',
    ],
  },
  {
    title: 'Host: preview',
    intro:
      'Browser preview host: `mountPreview()` adds playback controls, marker buttons, Render/Still buttons, keyboard shortcuts, audio sync, a static authoring diagnostics panel, and a live browser-measured fps/frame-time readout to a canvas; `mountPreviewScenes()` adds a scene switcher and URL `?scene=` sync for multi-scene projects. Lazy `defineScene()` definitions resolve through the host before mounting.',
    files: ['packages/renderer/src/host/preview.ts'],
  },
  {
    title: 'Host: scenes',
    intro:
      'Project scene registry (`scenes.json`) with `SceneEntry`/`ResolvedSceneEntry`, lazy scene resolution (`importSceneEntry()`, `prefetchScenes()` with static diagnostics), CLI scene resolution, per-scene output paths, and the new-project scaffolder. The root `SceneDefinition` type is the lazy `defineScene()` wrapper; `SceneEntry` is a registry row.',
    files: ['packages/renderer/src/host/scenes.ts', 'packages/renderer/src/host/init.ts'],
  },
  {
    title: 'Host: render',
    intro: 'Headless Skia + ffmpeg MP4 export.',
    files: ['packages/renderer/src/host/render.ts'],
  },
  {
    title: 'Host: verify',
    intro:
      'Frame verification and labeled contact-sheet generation: static `validateVideo()` diagnostics plus one recorded render pass (time-ref bounds, camera finiteness, label placement/overlap, attribution) and determinism/blank-frame/start-motion checks. Warnings are advisory; errors fail verification.',
    files: ['packages/renderer/src/host/verify.ts'],
  },
  {
    title: 'Host: benchmark',
    intro:
      'Renderer performance benchmarks, statistics, baseline comparison, and built-in synthetic workloads.',
    files: [
      'packages/renderer/src/host/benchmark.ts',
      'packages/renderer/src/host/benchmark-cases.ts',
    ],
  },
  {
    title: 'Data: attribution',
    intro:
      'Source attribution constants and `WithAttribution`/`attachAttribution` helpers attached non-enumerably to data returned by loaders (arrays included, so route paths and world/geology collections carry credits).',
    files: ['packages/data/src/attribution.ts'],
  },
  {
    title: 'Data: caching',
    intro:
      'Shared JSON cache used by every data loader: reads a local file in Bun, writes missing caches, and fetches the cached JSON URL in the browser preview. `dataFile()`/`dataDir()` resolve `src/data/` locations from `import.meta.url`; cache envelopes record request metadata.',
    files: ['packages/data/src/cache.ts'],
  },
  {
    title: 'Data: datasets',
    intro:
      'Callable lazy dataset descriptors (`datasets(import.meta.url)`), provenance and cache policy, building height helpers, and test fixtures (`@video/data/testing`).',
    files: [
      'packages/data/src/dataset.ts',
      'packages/data/src/http.ts',
      'packages/data/src/osm/buildings.ts',
      'packages/data/src/testing.ts',
    ],
  },
  {
    title: 'Data: bounds',
    intro:
      'Bounds normalization shared by the data loaders and fetch CLI (`BBox`/`GeoBounds` are canonical in `@video/renderer` and re-exported from `@video/data`). This internal helper module is not re-exported from `@video/data`.',
    files: ['packages/data/src/bounds.ts'],
  },
  {
    title: 'Data: OSM loading',
    intro:
      'Auto-fetching cached OSM basemap and route loaders plus route helpers. `loadOsmBasemap()`/`loadOsmRoute()` read a local JSON cache when present, otherwise fetch from Overpass, write the cache, and continue; batch variants `loadOsmBasemaps()`/`loadOsmRoutes()` share a `dataDir()`. `routeStation()`/`routeSegment()`/`joinRoutes()`/`routeStops()` derive geometry and tagged paths from parsed routes.',
    files: ['packages/data/src/osm/load.ts', 'packages/data/src/osm/route.ts'],
  },
  {
    title: 'Data: Overpass fetch',
    intro:
      'Overpass queries, GeoJSON conversion, route parsing, and route slicing. See [docs/osm.md](../osm.md) for the CLI workflow, auto-fetch cache, and layer table.',
    files: ['packages/data/src/osm/fetch.ts', 'packages/data/src/osm/coastline.ts'],
  },
  {
    title: 'Data: geology',
    intro:
      'KIGAM 1:50,000 digital geologic map via the Geo Big Data Open Platform WFS: compact lithology polygons and faults, simplification, granite unit set, unit summarisation, the spreadable `kigamStoryData()` preset, and cached loading with attribution. See [docs/geology-terrain.md](../geology-terrain.md).',
    files: [
      'packages/data/src/geology/fetch.ts',
      'packages/data/src/geology/load.ts',
      'packages/data/src/geology/units.ts',
      'packages/data/src/geology/categories.ts',
      'packages/data/src/geology/story-data.ts',
    ],
  },
  {
    title: 'Data: terrain',
    intro:
      'Terrain elevation grids from Mapzen/AWS terrarium tiles: minimal PNG decoding, grid resampling, bilinear sampling, and cached loading with attribution.',
    files: [
      'packages/data/src/terrain/fetch.ts',
      'packages/data/src/terrain/grid.ts',
      'packages/data/src/terrain/load.ts',
      'packages/data/src/terrain/png.ts',
    ],
  },
  {
    title: 'Data: world map',
    intro:
      'Bundled world-atlas TopoJSON decoded with topojson-client into countries, shared borders, and land for `f.geo()`.',
    files: ['packages/data/src/world.ts'],
  },
  {
    title: 'Host: fonts',
    intro: 'Bundled Noto font metadata and Skia registration.',
    files: ['packages/renderer/src/host/fonts.ts'],
  },
  {
    title: 'Host: platform',
    intro: 'Headless Skia registration for Path2D and offscreen canvas factories.',
    files: ['packages/renderer/src/host/platform.ts'],
  },
  {
    title: 'Host: preview page',
    intro: 'Generated multi-scene preview page resolution used by the dev server and static build.',
    files: ['packages/renderer/src/host/page.ts'],
  },
];

const CLI_FILES = [
  'packages/renderer/src/host/cli.ts',
  'packages/renderer/src/host/dev.ts',
  'packages/renderer/src/host/build.ts',
  'packages/renderer/src/host/bench-cli.ts',
  'packages/data/src/host/cli.ts',
];

const PAGES: PageSpec[] = [
  {
    slug: 'video-and-spec',
    title: 'video() and VideoSpec',
    summary: 'Quick-start example, conventions, `video()`, `renderFrame()`, and camera queries.',
    sections: ['video() and VideoSpec'],
    quickStart: true,
  },
  {
    slug: 'frame',
    title: 'Frame',
    summary:
      'The drawing surface: transforms, shapes, text, credits, time helpers, overlays, and recording.',
    sections: ['Frame'],
  },
  {
    slug: 'scenes',
    title: 'Timeline, scenes and composition',
    summary:
      '`timeline()` markers, scene windows, `scene()`, `sequence()`, `reveal()`, and tree walkers.',
    sections: ['Timeline markers', 'Scenes and composition'],
  },
  {
    slug: 'layers',
    title: 'Declarative layers',
    summary:
      'Declarative layer descriptors, `group()`, enter/exit transitions, `compileLayer()`, and the layer factories.',
    sections: ['Declarative layers'],
  },
  {
    slug: 'scene-definitions',
    title: 'Scene definitions',
    summary:
      'Lazy `defineScene()` modules: data loaders, synchronous `build`, `resolveScene()`, and `describeScene()`.',
    sections: ['Scene definitions'],
  },
  {
    slug: 'diagnostics',
    title: 'Diagnostics',
    summary:
      '`Diagnostic` kinds, `validateVideo()` static checks, audits, and `formatDiagnostic()`.',
    sections: ['Diagnostics'],
  },
  {
    slug: 'testing',
    host: true,
    title: 'Testing helpers',
    summary:
      '`@video/renderer/testing`: mock context, frame/scene captures, camera queries, and assertions.',
    sections: ['Testing helpers', 'Data: datasets'],
  },
  {
    slug: 'animation-and-camera',
    title: 'Animation and camera',
    summary:
      'Easing, tween, keyframe, fade, stagger, pulse, animatable tracks, and the world-space camera.',
    sections: ['Animation and easing', 'Animatable values', 'Camera'],
  },
  {
    slug: 'camera-3d-and-geology',
    title: '3D camera and geology',
    summary: '3D camera keyframes, categorized geology, highlights, extrusion, and legend.',
    sections: ['Camera 3D', 'Geology layer', 'Bokeh and depth of field'],
  },
  {
    slug: 'geology-stories',
    title: 'Geology stories',
    summary: 'Declarative geology stories: targets, labels, legend, bokeh, and `geologyVideo()`.',
    sections: ['Geology stories'],
  },
  {
    slug: 'theme',
    title: 'Theme',
    summary: 'Theme colors, fonts, type scale, basemap palette, print presets, and the map kit.',
    sections: ['Theme'],
  },
  {
    slug: 'shapes-and-plates',
    title: 'Shapes and plates',
    summary: 'Shape styles, plates, place labels, `drawLabel()`, attributions, and image loading.',
    sections: ['Shapes', 'Dot clouds', 'Plates and place labels', 'Attributions', 'Images'],
  },
  {
    slug: 'text',
    title: 'Text',
    summary: 'Text style resolution, font strings, wrapping, drawing, and measurement.',
    sections: ['Text'],
  },
  {
    slug: 'caching-and-platform',
    title: 'Caching and platform',
    summary: 'Path2D, gradient, and layer caches, plus host canvas platform registration.',
    sections: ['Caching and platform', 'Host: platform'],
  },
  {
    slug: 'map-and-geo',
    title: 'Map and GeoJSON',
    summary:
      'Projection, `BBox`/`GeoBounds`, GeoJSON, basemap/world layers, terrain hillshade, paths, and pathfinding.',
    sections: ['Map projection and GeoJSON', 'Terrain hillshade', 'Path sampling and pathfinding'],
  },
  {
    slug: 'osm',
    title: 'OSM basemaps and points',
    summary: 'OSM layers, palettes, theme-driven basemaps, baked basemaps, and points.',
    sections: ['OSM basemaps and points'],
  },
  {
    slug: 'data',
    title: 'Data library',
    summary:
      '`@video/data`: cached OSM/world loaders, attribution, route helpers, bounds, and CLI.',
    sections: [
      'Data: attribution',
      'Data: caching',
      'Data: bounds',
      'Data: OSM loading',
      'Data: Overpass fetch',
      'Data: world map',
    ],
    cli: ['OSM fetch CLI'],
  },
  {
    slug: 'data-geology',
    title: 'Geology and terrain data',
    summary:
      '`@video/data`: KIGAM geology and terrain loaders, granite helpers, and `kigamStoryData()`.',
    sections: ['Data: geology', 'Data: terrain'],
  },
  {
    slug: 'transit-and-pins',
    title: 'Transit, pins, and overlays',
    summary:
      'Routes, markers, pins, callouts, tracks, station badges, trains, buses, and arrivals.',
    sections: [
      'Overlays: routes, markers, pins, and callouts',
      'Transit: tracks, stations, trains, buses, and arrivals',
    ],
  },
  {
    slug: 'journeys',
    title: 'Journeys',
    summary:
      'Multi-leg journeys: `arrivalLeg()`, `stationStop()`, `journeyLayer()`, and `journeyCamera()`.',
    sections: ['Journeys: multi-leg travel'],
  },
  {
    slug: 'host-preview',
    host: true,
    title: 'Host: preview',
    summary: 'Preview controls, diagnostics panel, scene switcher, lazy registry, page, and fonts.',
    sections: ['Host: preview', 'Host: scenes', 'Host: preview page', 'Host: fonts'],
  },
  {
    slug: 'host-cli',
    host: true,
    title: 'Host: render, verify, and CLI',
    summary: 'MP4 export, verification with diagnostics and contact sheets, and renderer CLIs.',
    sections: ['Host: render', 'Host: verify'],
    cli: ['Video renderer CLI', 'Project scaffolder', 'Dev server', 'Static preview build'],
  },
  {
    slug: 'benchmark',
    host: true,
    title: 'Host: benchmark',
    summary: 'Renderer benchmarks, statistics, baseline comparison, and the benchmark CLI.',
    sections: ['Host: benchmark'],
    cli: ['Benchmark CLI'],
  },
];

const PACKAGES: Array<{ dir: string; name: string; pages: Record<string, string> }> = [
  {
    dir: 'packages/renderer',
    name: '@video/renderer',
    pages: {
      '.': 'video-and-spec',
      './preview': 'host-preview',
      './render': 'host-cli',
      './verify': 'host-cli',
      './cli': 'host-cli',
      './dev': 'host-cli',
      './build': 'host-cli',
      './init': 'host-cli',
      './benchmark': 'benchmark',
      './testing': 'testing',
    },
  },
  {
    dir: 'packages/data',
    name: '@video/data',
    pages: {
      '.': 'data',
      './osm': 'data',
      './world': 'data',
      './cli': 'data',
      './testing': 'testing',
    },
  },
];

const QUICK_START = `
A video is a default-exported \`VideoSpec\` or \`defineScene()\` definition in \`videos/<name>/src/video.ts\`. The compact API uses one import and a single \`f\` frame argument:

\`\`\`ts
import { scene, timeline, video } from '@video/renderer';

const cues = timeline({
  intro: 0,
  zoomEurope: 2.4,
  drawRoute: 5.0,
  outro: ['drawRoute', 5.2], // offsets relative to another marker
});

export default video({
  duration: cues.end(0.8), // defaults: name 'video', width 1920, height 1080, fps 60
  markers: cues,
  theme: { accent: '#58d5ff' }, // partial Theme override
  audio: 'assets/audio.m4a', // optional; relative to the video project directory
  camera: [
    // [time, value, ease?]; value = partial Camera | bbox | bounds
    [0, [-170, -60, 170, 75, 0.04]], // [west, south, east, north, padding?]
    ['zoomEurope', { x: 900, y: 400, zoom: 2 }],
  ],
  render: [
    (f) => f.clear(), // always-on layer
    scene({ in: 0.2, out: 'outro', fadeIn: 0.8 }, (f) => f.text('Title', 90, 110, 68)),
    ['drawRoute', (f) => f.route(route, { progress: f.tween('drawRoute', 2.6) })],
  ],
});
\`\`\`

When a scene loads data (OSM, routes, geology, images), export \`defineScene({ name, data, build })\` instead so importing the module never fetches or awaits data. \`build(data)\` is synchronous; every loader is a lazy thunk:

\`\`\`ts
import { basemapLayer, defineScene, timeline, video } from '@video/renderer';
import { dataFile, loadOsmBasemap } from '@video/data';

const cues = timeline({ arrive: 6.4 });
const bbox = [127.05, 37.64, 127.14, 37.71] as const;

export default defineScene({
  name: 'arrival',
  data: {
    basemap: () => loadOsmBasemap(bbox, { cache: dataFile('basemap.json', import.meta.url) }),
  },
  build: ({ basemap }) =>
    video({ name: 'arrival', duration: cues.end(0.8), markers: cues, render: [basemapLayer(basemap)] }),
});
\`\`\`
`;

const CONVENTIONS = `
- **Pure function of time**: \`render(frame)\` draws everything from \`frame.time\`; never accumulate state or call \`Math.random()\` at render time.
- **Times**: \`camera\`, scene windows, \`f.at\`, \`f.tween\`, \`f.stagger\`, \`f.fade\`, \`f.enter\`, and journeys accept seconds, timeline marker names, or \`[name, offset]\` references. Declare markers in code with \`timeline({ name: seconds })\` and pass the result as \`video({ markers })\`; derive \`duration\` with \`cues.end(tail)\`. Unknown names throw at construction for \`video()\` and are diagnostics for raw specs.
- **Scene windows**: \`(f) => ...\` is always on; \`[in, draw]\` fades in at \`in\`; \`[in, out, draw]\` fades out starting at \`out\`; \`[in, out, draw, [fadeIn, fadeOut]]\` sets explicit fades. \`scene()\`, \`sequence()\`, and \`reveal()\` are also exported.
- **Scene definitions and data**: use \`defineScene({ name?, data, build })\` whenever a scene loads data; all I/O lives in the \`data\` loaders, \`build\` is synchronous and pure, and \`resolveScene()\` runs loaders in parallel (accepting fixture overrides). \`@video/data\` loaders auto-fetch/cache under \`src/data/\` via \`dataFile()\`/\`dataDir()\`.
- **Credits**: drawn data credits itself (\`basemapLayer\`, \`worldLayer\`, \`transitLine\`, \`journeyLayer\`, \`createBakedBasemap\`, \`f.osm\`/\`f.geo\`/\`f.geology\`); add non-data extras with \`video.attribution\` or \`f.credit()\`. \`attribution: false\` disables credits and keeps the 40px safe bottom; otherwise the attribution strip reserves 60px.
- **Labels**: \`labelOffset\` and \`PlaceLabelOptions.offset\` are screen pixels by default (\`labelSpace: 'map'\`/\`offsetSpace: 'map'\` opt into map-scaled offsets); omit the offset to auto-place above the symbol (\`LABEL_GAP = 12\`).
- **Style shorthands**: a bare color string is a fill for closed shapes and a stroke for paths; \`rect\`/\`roundedRect\` accept \`[x, y, width, height]\`; \`f.text(str, x, y, 68)\` sets font size and \`f.text(str, x, y, '#fff')\` sets color.
- **Screen-pixel widths**: GeoJSON, OSM, route, track, and marker stroke widths are screen pixels, independent of camera zoom.
- **Diagnostics and testing**: \`validateVideo(video)\` runs static authoring checks; \`bun run verify <project>\` adds one recorded pass (time refs, camera, labels, credits) plus determinism/blank checks; \`@video/renderer/testing\` provides \`resolveScene\`, \`captureScene\`, \`captureFrame\`, \`createMockContext\`, \`frameAt\`, and \`sceneCameraAt\`.
- **Two hosts, one draw path**: \`@video/renderer\` core is browser-safe; Node and Skia imports live only in \`src/host/\`.
`;

function allSectionFiles(): string[] {
  return SECTIONS.flatMap((section) => section.files);
}

function requireDescription(file: string, name: string, doc: DocBlock): void {
  if (!doc.description.trim()) {
    throw new Error(`Missing JSDoc description for ${file} export ${name}`);
  }
}

function validateExport(file: string, doc: ExportDoc): void {
  if (doc.kind === 'reexport') {
    return;
  }
  requireDescription(file, doc.name, doc.doc);
  if (doc.kind === 'interface') {
    for (const field of doc.fields) {
      requireDescription(file, `${doc.name}.${field.name}`, field.doc);
    }
  }
  if (doc.kind === 'class') {
    for (const property of doc.properties) {
      requireDescription(file, `${doc.name}.${property.name}`, property.doc);
    }
    for (const method of doc.methods) {
      requireDescription(file, `${doc.name}.${method.name}`, method.doc);
    }
  }
}

function validateModule(file: string, mod: ParsedModule): void {
  for (const doc of mod.exports) {
    validateExport(file, doc);
  }
}

function parseFile(file: string): ParsedModule {
  return parseModule(readFileSync(resolve(ROOT, file), 'utf8'));
}

function loadModules(): Map<string, ParsedModule> {
  const modules = new Map<string, ParsedModule>();
  const files = [
    ...allSectionFiles(),
    ...CLI_FILES,
    CLI_FLAGS_FILE,
    'packages/data/src/host/cli-flags.ts',
  ];
  for (const file of files) {
    const mod = parseFile(file);
    validateModule(file, mod);
    modules.set(file, mod);
  }
  return modules;
}

function expandsToCovered(file: string, covered: Set<string>): boolean {
  if (covered.has(file)) {
    return true;
  }
  if (!file.endsWith('/index.ts') || !existsSync(resolve(ROOT, file))) {
    return false;
  }
  const source = readFileSync(resolve(ROOT, file), 'utf8');
  const dir = file.slice(0, -'/index.ts'.length);
  const targets = [...source.matchAll(/export (?:type )?\* from '\.\/(.+?)';/g)].map(
    (match) => `${dir}/${match[1]}`,
  );
  return targets.length > 0 && targets.every((target) => expandsToCovered(target, covered));
}

function checkIndexCoverage(pkg: { dir: string }): void {
  const source = readFileSync(resolve(ROOT, `${pkg.dir}/src/index.ts`), 'utf8');
  const covered = new Set(allSectionFiles());
  for (const match of source.matchAll(/export \* from '\.\/(.+?)';/g)) {
    const file = `${pkg.dir}/src/${match[1]}`;
    if (!expandsToCovered(file, covered)) {
      throw new Error(`${pkg.dir}/src/index.ts re-exports ${file}, not covered by docs sections`);
    }
  }
}

function checkPackageExportsCoverage(pkgSpec: (typeof PACKAGES)[number]): void {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, `${pkgSpec.dir}/package.json`), 'utf8')) as {
    exports: Record<string, { bun?: string } | string>;
  };
  const covered = new Set([...allSectionFiles(), ...CLI_FILES]);
  for (const [entry, target] of Object.entries(pkg.exports)) {
    if (entry === './package.json') {
      continue;
    }
    const bun = typeof target === 'string' ? target : target.bun;
    if (!bun) {
      continue;
    }
    const file = `${pkgSpec.dir}/${bun.replace(/^\.\//, '')}`;
    if (!expandsToCovered(file, covered)) {
      throw new Error(`package.json export ${entry} (${file}) is not covered by the API docs`);
    }
  }
}

function findPage(slug: string): PageSpec {
  const page = PAGES.find((candidate) => candidate.slug === slug);
  if (!page) {
    throw new Error(`Missing docs page: ${slug}`);
  }
  return page;
}

function findSection(title: string): SectionSpec {
  const section = SECTIONS.find((candidate) => candidate.title === title);
  if (!section) {
    throw new Error(`Unknown docs section: ${title}`);
  }
  return section;
}

function findCliSpec(title: string): CliSpec {
  const spec = CLI_SPECS.find((candidate) => candidate.title === title);
  if (!spec) {
    throw new Error(`Unknown CLI spec: ${title}`);
  }
  return spec;
}

function entryPointRows(): EntryPointRow[] {
  const rows: EntryPointRow[] = [];
  for (const pkgSpec of PACKAGES) {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, `${pkgSpec.dir}/package.json`), 'utf8')) as {
      exports: Record<string, { bun?: string } | string>;
    };
    for (const [entry, target] of Object.entries(pkg.exports)) {
      if (entry === './package.json') {
        continue;
      }
      const bun = typeof target === 'string' ? target : target.bun;
      if (!bun) {
        continue;
      }
      const source = `${pkgSpec.dir}/${bun.replace(/^\.\//, '')}`;
      const slug = pkgSpec.pages[entry] ?? 'index';
      const page = findPage(slug);
      const label = entry === '.' ? pkgSpec.name : `${pkgSpec.name}/${entry.slice(2)}`;
      rows.push({ entry: label, source, title: page.title, page: page.slug });
    }
  }
  return rows;
}

function getModule(modules: Map<string, ParsedModule>, file: string): ParsedModule {
  const mod = modules.get(file);
  if (!mod) {
    throw new Error(`Missing parsed module: ${file}`);
  }
  return mod;
}

function renderFrameClasses(builder: DocBuilder, mods: ParsedModule[], groups: FrameGroup[]): void {
  for (const mod of mods) {
    for (const doc of mod.exports) {
      if (doc.kind === 'class' && doc.name === 'Frame') {
        renderFrameExport(builder, doc as ClassDoc, groups);
      }
    }
  }
}

function renderSection(
  builder: DocBuilder,
  section: SectionSpec,
  modules: Map<string, ParsedModule>,
  withHeading: boolean,
): void {
  if (withHeading) {
    builder.heading(2, section.title);
  }
  builder.paragraph(section.intro);
  builder.paragraph(`Source: ${section.files.map((file) => `\`${file}\``).join(', ')}`);
  const mods = section.files.map((file) => getModule(modules, file));
  if (section.frameGroups) {
    renderFrameClasses(builder, mods, section.frameGroups);
  }
  for (const mod of mods) {
    for (const doc of mod.exports) {
      if (section.frameGroups && doc.kind === 'class' && doc.name === 'Frame') {
        continue;
      }
      renderExport(builder, doc);
    }
  }
}

function extractCliFlags(mods: ParsedModule[]): Map<string, CliFlagDoc[]> {
  const flags = new Map<string, CliFlagDoc[]>();
  for (const mod of mods) {
    for (const doc of mod.exports) {
      if (doc.kind === 'const' && doc.name.endsWith('_CLI_FLAGS')) {
        flags.set(doc.name, parseCliFlagArray(doc.value));
      }
    }
  }
  return flags;
}

interface CliSpec {
  title: string;
  file: string;
  flags: string;
  note: string;
}

const CLI_SPECS: CliSpec[] = [
  {
    title: 'Video renderer CLI',
    file: 'packages/renderer/src/host/cli.ts',
    flags: 'VIDEO_CLI_FLAGS',
    note: "Usage: `bun packages/renderer/src/host/cli.ts [video.ts ...] [flags]` or `bunx video-renderer [video.ts ...] [flags]`. With no entry, runs every scene in the project's `scenes.json` (or `src/video.ts`).",
  },
  {
    title: 'Project scaffolder',
    file: 'packages/renderer/src/host/init.ts',
    flags: 'INIT_CLI_FLAGS',
    note: 'Usage: `bun packages/renderer/src/host/cli.ts init <name> [--port n]` or `bun run new <name>`. Creates `videos/<name>/` with a package, scene registry, and starter scene, and adds the project to `videos.json`.',
  },
  {
    title: 'OSM fetch CLI',
    file: 'packages/data/src/host/cli.ts',
    flags: 'OSM_CLI_FLAGS',
    note: 'Usage: `bun packages/data/src/host/cli.ts osm --bbox w,s,e,n --out path` or `--route <relationId> --out path` (also `video-data osm ...` after building). See [docs/osm.md](../osm.md).',
  },
  {
    title: 'Benchmark CLI',
    file: 'packages/renderer/src/host/bench-cli.ts',
    flags: 'BENCH_CLI_FLAGS',
    note: 'Usage: `bun packages/renderer/src/host/bench-cli.ts [flags]` or `bun run bench -- [flags]`.',
  },
  {
    title: 'Dev server',
    file: 'packages/renderer/src/host/dev.ts',
    flags: 'DEV_CLI_FLAGS',
    note: "Usage: `bun packages/renderer/src/host/dev.ts [--port n]`. Serves one preview page with a scene switcher for the project's `scenes.json`.",
  },
  {
    title: 'Static preview build',
    file: 'packages/renderer/src/host/build.ts',
    flags: 'BUILD_CLI_FLAGS',
    note: "Usage: `bun packages/renderer/src/host/build.ts [--outdir dir]`. Builds the project's multi-scene preview page.",
  },
];

function renderCliSpec(
  builder: DocBuilder,
  spec: CliSpec,
  modules: Map<string, ParsedModule>,
  cliFlags: Map<string, CliFlagDoc[]>,
): void {
  builder.heading(3, spec.title);
  const mod = modules.get(spec.file);
  if (mod) {
    renderModuleHeader(builder, mod.header);
  }
  builder.paragraph(spec.note);
  const flags = cliFlags.get(spec.flags);
  if (!flags) {
    throw new Error(`Missing CLI flag metadata: ${spec.flags}`);
  }
  renderCliFlagsTable(builder, flags);
}

function renderCliReference(
  builder: DocBuilder,
  modules: Map<string, ParsedModule>,
  cliFlags: Map<string, CliFlagDoc[]>,
  titles: string[],
): void {
  builder.heading(2, 'CLI reference');
  builder.paragraph(
    'Host scripts accept the flags below. Run them from a video project directory (or pass the video entry path).',
  );
  for (const title of titles) {
    renderCliSpec(builder, findCliSpec(title), modules, cliFlags);
  }
}

function renderPageBody(
  page: PageSpec,
  modules: Map<string, ParsedModule>,
  cliFlags: Map<string, CliFlagDoc[]>,
): DocBuilder {
  const builder = new DocBuilder();
  if (page.quickStart) {
    builder.heading(2, 'Quick start');
    builder.raw(QUICK_START);
    builder.heading(3, 'Conventions');
    builder.raw(CONVENTIONS);
  }
  for (const title of page.sections) {
    renderSection(builder, findSection(title), modules, title !== page.title);
  }
  if (page.cli) {
    renderCliReference(builder, modules, cliFlags, page.cli);
  }
  return builder;
}

const PAGE_MARKER =
  '<!-- @layout Generated API reference page from renderer JSDoc (do not edit by hand) -->';
const CHEATSHEET_MARKER =
  '<!-- @layout Generated signature-only API cheat sheet from renderer JSDoc (do not edit by hand) -->';
const GENERATED_MARKER =
  '<!-- Generated by scripts/generate-api-docs.ts — do not edit by hand. -->';

function pageContent(page: PageSpec, body: DocBuilder): string {
  const header = [
    `# ${page.title}`,
    '',
    PAGE_MARKER,
    GENERATED_MARKER,
    '',
    page.summary,
    '',
    'Back to the [API reference index](index.md) — regenerate with `bun run docs:api`.',
    '',
  ].join('\n');
  return `${header}\n${body.content()}`;
}

function renderIndex(): string {
  const builder = new DocBuilder();
  builder.heading(2, 'Pages');
  builder.table(
    ['Page', 'Covers'],
    PAGES.map((page) => [`[${page.title}](${page.slug}.md)`, page.summary]),
  );
  builder.heading(2, 'Package entry points');
  renderEntryPointsTable(builder, entryPointRows());
  const header = [
    '# API reference — `@video/renderer` and `@video/data`',
    '',
    PAGE_MARKER,
    GENERATED_MARKER,
    '',
    'Comprehensive reference for the public API of `@video/renderer` and `@video/data` plus their host entry points, generated from the TypeScript source and JSDoc in `packages/*/src/`. Each area is its own page so you can read only what you need; [cheatsheet.md](cheatsheet.md) and [host-cheatsheet.md](host-cheatsheet.md) list signatures only.',
    '',
    'Regenerate with `bun run docs:api`; `bun run lint:api` fails when a page is stale.',
    '',
  ].join('\n');
  return `${header}\n${builder.content()}`;
}

function sectionSignatures(section: SectionSpec, modules: Map<string, ParsedModule>): string[] {
  const lines: string[] = [];
  for (const file of section.files) {
    for (const doc of getModule(modules, file).exports) {
      lines.push(...signatureLines(doc));
    }
  }
  return lines;
}

function renderCheatsheet(modules: Map<string, ParsedModule>, host: boolean): string {
  const builder = new DocBuilder();
  for (const page of PAGES.filter((entry) => Boolean(entry.host) === host)) {
    const lines = page.sections.flatMap((title) => sectionSignatures(findSection(title), modules));
    if (lines.length === 0) {
      continue;
    }
    builder.heading(2, `[${page.title}](${page.slug}.md)`);
    builder.code('ts', lines.join('\n'));
  }
  const header = [
    host
      ? '# Host API cheat sheet — `@video/renderer` and `@video/data`'
      : '# API cheat sheet — `@video/renderer` and `@video/data`',
    '',
    CHEATSHEET_MARKER,
    GENERATED_MARKER,
    '',
    'Signatures only, no field docs or examples, grouped by area for quick lookup. Full docs per area: [API reference index](index.md).',
    '',
    'Regenerate with `bun run docs:api`.',
    '',
  ].join('\n');
  return `${header}\n${builder.content()}`;
}

function validateDocsConfig(): void {
  const assigned = PAGES.flatMap((page) => page.sections);
  for (const section of SECTIONS) {
    const count = assigned.filter((title) => title === section.title).length;
    if (count !== 1) {
      throw new Error(`Docs section "${section.title}" must be assigned to exactly one page`);
    }
  }
  const cliTitles = PAGES.flatMap((page) => page.cli ?? []);
  for (const spec of CLI_SPECS) {
    if (!cliTitles.includes(spec.title)) {
      throw new Error(`CLI spec "${spec.title}" is not assigned to a docs page`);
    }
  }
}

/** Render the API reference as Markdown files keyed by name under `docs/api/`. */
export function generateApiDocs(): Record<string, string> {
  validateDocsConfig();
  for (const pkgSpec of PACKAGES) {
    checkIndexCoverage(pkgSpec);
    checkPackageExportsCoverage(pkgSpec);
  }
  const modules = loadModules();
  const cliFlags = extractCliFlags([
    getModule(modules, CLI_FLAGS_FILE),
    getModule(modules, 'packages/data/src/host/cli-flags.ts'),
  ]);
  const files: Record<string, string> = { 'index.md': renderIndex() };
  for (const page of PAGES) {
    files[`${page.slug}.md`] = pageContent(page, renderPageBody(page, modules, cliFlags));
  }
  files['cheatsheet.md'] = renderCheatsheet(modules, false);
  files['host-cheatsheet.md'] = renderCheatsheet(modules, true);
  return files;
}

function checkPageFiles(files: Record<string, string>): string[] {
  const problems: string[] = [];
  for (const [name, expected] of Object.entries(files)) {
    const path = `${OUT_DIR}/${name}`;
    const full = resolve(ROOT, path);
    if (!existsSync(full)) {
      problems.push(`${path} is missing`);
    } else if (readFileSync(full, 'utf8') !== expected) {
      problems.push(`${path} is out of date`);
    }
  }
  return problems;
}

function checkStaleFiles(files: Record<string, string>): string[] {
  const dir = resolve(ROOT, OUT_DIR);
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((name) => name.endsWith('.md') && !(name in files))
    .map((name) => `${OUT_DIR}/${name} is not generated`);
}

function checkDocs(files: Record<string, string>): string[] {
  const problems = [...checkPageFiles(files), ...checkStaleFiles(files)];
  if (existsSync(resolve(ROOT, LEGACY_OUT))) {
    problems.push(`${LEGACY_OUT} is obsolete; the reference now lives in ${OUT_DIR}/`);
  }
  return problems;
}

function writeDocs(files: Record<string, string>): void {
  const dir = resolve(ROOT, OUT_DIR);
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.md') && !(name in files)) {
      rmSync(join(dir, name));
    }
  }
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content);
  }
  const legacy = resolve(ROOT, LEGACY_OUT);
  if (existsSync(legacy)) {
    rmSync(legacy);
  }
}

function main(): void {
  const files = generateApiDocs();
  if (process.argv.includes('--check')) {
    const problems = checkDocs(files);
    if (problems.length > 0) {
      console.error(
        [...problems, 'Run "bun run docs:api" to regenerate the API reference.'].join('\n'),
      );
      process.exit(1);
    }
    console.log(`${OUT_DIR}/: ${Object.keys(files).length} pages up to date`);
    return;
  }
  writeDocs(files);
  console.log(`Wrote ${Object.keys(files).length} pages to ${OUT_DIR}/`);
}

if (import.meta.main) {
  main();
}
