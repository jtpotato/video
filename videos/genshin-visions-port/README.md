# genshin-visions-port — Motion Canvas scenes ported to `@video/renderer`

A faithful port of the archived Motion Canvas project [`videos/genshin-visions`](../genshin-visions)
onto the custom renderer, kept as a **library gauge**: it exercises a different visual language
(typographic scenes, code typing, geometric diagrams, point clouds, distance demos) than the map
videos. It is **not** an active video: the folder is excluded from `videos.json` and from the bun
workspaces, and it has its own package name, `@video/genshin-visions-port`. The archived original
stays untouched.

## Running

```bash
cd videos/genshin-visions-port
bun ../../packages/renderer/src/host/dev.ts          # preview (port 5177)
bun ../../packages/renderer/src/host/cli.ts --still 8
bun ../../packages/renderer/src/host/cli.ts --check --sheet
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
- **CodeBlock** — a monospace typewriter with a block cursor; the prefix replacement becomes a
  retype of the second line rather than a diff animation.
- **LaTeX** — rendered as plain serif text with Unicode superscripts.

## Library gauge findings (as of this port)

- No LaTeX/math text renderer; Unicode superscripts work as a fallback.
- No code-block or typewriter primitive; a scene-local monospace cursor sequence is required.
- No point-cloud / spawner / relative-layout containers. The original `Rect layout wrap` row
  becomes a hand-positioned 3×2 grid, and every element is drawn with absolute coordinates.
- No scene-graph transform inheritance: scaling the Geo circle (label offset/text size) has to be
  recomputed along with the circle radius.
- No text italic style; the equation uses a serif font stack instead.
- `--check` treats the intentionally empty `wait` scene as `no-motion-start` (plus blank-frame
  warnings on scene in/out holds); every other scene verifies clean.
- Rendering all ten scenes with `--check --sheet` is fast (~3.5s headless, including contact
  sheets), so the renderer handled this content without any engine changes.
