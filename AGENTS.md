<!-- @layout Agent guide: workflow, rules, and pointers to generated reference -->

# Agents Guide — `video`

Bun workspace monorepo for YouTube visualisations: a custom Canvas2D renderer
(`@video/renderer`), a data library (`@video/data`), demo scenes in `demos/`, and each
video as its own project in `videos/`.

**Reference:** `bun run help` lists root scripts, workflow commands, and CLI `--help`
paths. [docs/index.md](docs/index.md) is generated from code and examples — commands, CLI
flags, API signatures, OSM layers, and the layout tree. Never hand-edit `docs/`;
regenerate with `bun run docs`.

## Layout

- `packages/renderer` — drawing, animation, camera, maps, charts, preview and export hosts.
- `packages/data` — datasets, OSM, geology, terrain, world map, data CLI.
- `demos/` — one `@video/demos` project with every demo scene in `demos/scenes.json`.
- `videos/<name>` — independent video projects; `videos.json` lists the active ones.
  `videos/genshin-visions` is a frozen Motion Canvas archive; `videos/map-starter` is the
  reference scene.
- `examples/` — runnable feature scenes that generate `docs/examples/`.
- `tests/`, `scripts/`, `docs/` (generated).

## Commands

- `bun run verify [target...] [--changed [base]]` — the default gate: lint, typecheck,
  tests, then render smoke on affected scenes. CI runs cheap gates only (`ci:github`).
- `bun run dev|still|render <project>` and `demo:dev|demo:still|demo:render [scene]` —
  project workflow; root scripts touch only `videos.json`'s `active` projects unless
  given a target or `--all`.
- `bun run data:fetch <project>` populates declared datasets; `data:status`, `data:adapt`,
  `data:clean`, `data:cache` manage caches. Renders read cache only.
- `bun run bench --video <entry>` measures the browser host; run `bun run bench:suite`
  when quiet before main moves (representative demos must hold >=60 fps).
- `bun run new <name>` scaffolds a video project.

## Rules

- **One draw path, pure function of time**: `render(frame)` draws from `frame.time`
  statelessly; no `Math.random()` at render time.
- **Compact API**: `defineScene({ name, data, build })` keeps loaders lazy; `video({ ... })`
  describes a scene. See `examples/` and [docs/reference/api.md](docs/reference/api.md).
- **Change the renderer directly** when a video needs a capability — the API needn't stay
  stable (clone-the-repo); rewriting is free. Video-specific logic stays in the video;
  capabilities two or more videos need go in `packages/renderer/src/` or
  `packages/data/src/` with tests and an example.
- **Scenes** are independent videos (one file each, never concatenated).
- **No docstrings/JSDoc**: encode decisions in types, tests, and runnable `examples/`.
- **Never commit image assets or regenerable data** (`assets/`, `src/data/*.json`);
  `.gitignore` covers them and `lint:rules` rejects tracked ones.
- **Keep renderer browser-safe** (no Node imports outside `src/host/`, no `@video/data`
  import) and deterministic; use `draw/shapes.ts` helpers instead of `ctx.roundRect`.
- **Refactor over `eslint-disable` / `@ts-ignore` / `@deprecated` shims**; delete dead code
  instead of keeping compatibility aliases.

`lint:rules` enforces the mechanical rules above (layout headers, browser safety,
determinism, banned patterns, tracked caches); `bunfig.toml` holds the lint/format rules
(Power of 10 in spirit: `curly`, `no-else-return`, `eqeqeq`, `max-params` 4,
`max-lines-per-function` 39, `complexity` 8). Prefer moving new rules from prose into a
check.

## Git workflow

- Commit directly to main; no pull requests unless Joel asks.
- Make regular, scoped commits at logical milestones, conventional-style (`feat(renderer): ...`,
  `fix(map): ...`, `docs: ...`, `chore: ...`), imperative mood.
- Stage only intentional files; never commit `node_modules/`, `output/`, `dist/`,
  `.DS_Store`, or temporary files. Only add co-author trailers for tools that contributed.
- Before committing, run `bun install` if dependencies changed and `bun run verify --changed <base>`.
