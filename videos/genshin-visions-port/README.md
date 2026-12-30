# genshin-visions-port — Motion Canvas scenes ported to `@video/renderer`

A faithful port of the archived Motion Canvas project [`videos/genshin-visions`](../genshin-visions)
onto the custom renderer, kept as a **library gauge**: it exercises a different visual language
(typographic scenes, code typing, geometric diagrams, point clouds, distance demos) than the map
videos. It is **not** an active video: the folder is absent from `videos.json`, so the root
`build`/`dev`/`verify` scripts skip it, but it is a bun workspace (`@video/genshin-visions-port`)
so `bun run --filter @video/genshin-visions-port <script>` works from the repo root. The archived
original stays untouched.

## Running

```bash
bun run --filter @video/genshin-visions-port dev        # preview (port 5177)
bun run --filter @video/genshin-visions-port still
bun run --filter @video/genshin-visions-port verify
cd videos/genshin-visions-port
bun ../../packages/renderer/src/host/cli.ts --duration 2 --scale 0.5 --out output/draft.mp4
```

## What moved where

| Original scene        | Port file                    | Duration | Notes                                                                                              |
| --------------------- | ---------------------------- | -------- | -------------------------------------------------------------------------------------------------- |
| `wait`                | `src/wait.ts`                | 6.0s     | Same deliberately silent black hold.                                                               |
| `vision_graph`        | `src/vision_graph.ts`        | 4.6s     | `beginHide` marker preserved at 3.2444s.                                                           |
| `new_vision_grant`    | `src/new_vision_grant.ts`    | 6.7s     | Holder slides to the Cryo cloud and recolours while clouds hide.                                   |
| `whats_a_personality` | `src/whats_a_personality.ts` | 8.9s     | `trigger1` (2.9174s) and `beginDisplayingFactors` (5.3765s) preserved; five factors ring-laid out. |
| `unified_framework`   | `src/unified_framework.ts`   | 7.4s     | `reveal` marker preserved at 4.7737s.                                                              |
| `grading_system`      | `src/grading_system.ts`      | 3.6s     | Title at `[-650, -400]`; six items in a 3×2 grid (was a wrapping flex layout).                     |
| `grade_array`         | `src/grade_array.ts`         | 7.3s     | Code typed, rewritten as `new Vector12([...])`, then cleared.                                      |
| `pythag_explainer`    | `src/pythag_explainer.ts`    | 6.0s     | Right triangle drawn/undrawn beside `a² + b² = c²`.                                                |
| `distance_demo`       | `src/distance_demo.ts`       | 11.2s    | Two dots, dashed measure line, live distance label, six moves.                                     |
| `vision_choosing`     | `src/vision_choosing.ts`     | 16.3s    | Element circles, live distance line/label, Geo settles and scales.                                 |

Shared helpers live in `src/helpers.ts` (center→frame coordinate conversion, easing, colour mixing,
polyline slicing) and `src/cloud.ts` (seeded point cloud). Everything is a pure function of
`frame.time`; no `Math.random()` is used at render time.

## How the port was reconstructed

The legacy project only stores the scene scripts and `.meta` timeline markers (no rendered
output), so timings follow the original `yield*` sequence plus the recorded marker times. The
Motion Canvas components from `concise-motion-core` (`PointCloud`, `Spawner`, `shapeDefaults`,
`fadeInFrom`, …) were not vendored and are recreated locally:

- **PointCloud** — 96 seeded dots within the radius plus a coloured label beneath; `show`/`hide`
  scale and fade the cloud.
- **Spawner** — five labels spawn from the centre out to a 400px ring; collapse pulls them back in.
- **fadeInFrom('bottom')** — an eased rise+fade entrance helper (`enter()`).
- **CodeBlock** — the monospace typewriter now uses the renderer's `TextStyle.reveal` field with
  a block cursor positioned by `measureText`; the prefix replacement retypes the second line
  rather than animating a diff.
- **LaTeX** — rendered as italic serif text with Unicode superscripts.

## Library gauge

Primitives added to `@video/renderer` while porting (used by the scenes above):

- `TextStyle.fontStyle` (`'italic'` / `'oblique'`) and CSS font-style support in `fontString()`.
- `TextStyle.reveal` (0..1): draw a leading fraction of a string for typewriter reveals.
- `polylineLength()` and `slicePolyline()`: arc-length helpers for draw-on/undraw animations
  (used for the triangle).
- `f.dots(options)` / `drawDotCloud()` / `dotCloudPlacements()`: deterministic seeded dot clouds
  with radial `sqrt` scatter, per-dot size/opacity variation, and a hollow-center option.

Remaining friction/gaps:

- No LaTeX/math renderer; Unicode superscripts work as a fallback.
- No code-block primitive (syntax colours, edit diffs); the typewriter is still scene-local.
- No spawner / relative-layout containers. The original `Rect layout wrap` row becomes a
  hand-positioned 3×2 grid, and every element is drawn with absolute coordinates.
- No scene-graph transform inheritance: scaling the Geo circle (label offset/text size) has to be
  recomputed along with the circle radius.
- Screen coordinates are top-left origin while the legacy Motion Canvas scenes use a centered
  origin; every scene maps through `at(x, y)` (a general frame-center option could help).
- `--check` treats the intentionally empty `wait` scene as `no-motion-start` (plus blank-frame
  warnings on scene in/out holds), so `verify` exits non-zero for the project because of `wait`
  alone; this is the documented intentional verify exception (no opt-out flag), and every other
  scene verifies with 0 errors.
- Rendering all ten scenes with `--check --sheet` is fast (~4.5s headless, including contact
  sheets), so the renderer handled this content without performance work.
