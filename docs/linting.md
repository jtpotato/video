# Linting and formatting

This repo uses Bun's built-in `bun lint` and `bun fmt` configured in
[bunfig.toml](../bunfig.toml). There is no separate lint/format dependency.

## Why Bun's built-in tools

The stack already runs on Bun (runtime, test runner, bundler, dev server, package
manager). Bun 1.5.0 added a built-in linter (1,000+ ESLint, typescript-eslint,
React, import, unicorn, and test rules) and a Prettier-compatible formatter that
also sorts imports. Using them removes `@biomejs/biome` from `devDependencies`
and keeps the whole toolchain in one binary.

### Benchmark

Measured on this repo's 28 active `.ts` files (excluding `videos/genshin-visions`,
`output`, `dist`), with equivalent Power-of-10-style rules configured for each
tool. Median wall time including process startup, 2 warmups + 7–9 runs, macOS
arm64, Bun 1.5.0, TypeScript 7.1.2, ESLint 10.17.0, oxlint 1.99.0,
Biome 2.6.12, Deno 2.8.3:

| Tool                                        | Median    |
| ------------------------------------------- | --------- |
| `bun lint` (built-in, Power-of-10 rules)    | 17 ms     |
| `bun fmt --check` (built-in formatter)      | 15 ms     |
| **`bun lint` + `bun fmt --check` (chosen)** | **30 ms** |
| `biome check` (previous setup)              | 66 ms     |
| `oxlint` (Power-of-10 rules)                | 53 ms     |
| `oxlint` + `oxfmt --check`                  | 105 ms    |
| `deno lint` (smaller rule set)              | 25 ms     |
| `bun lint --type-aware`                     | 58 ms     |
| `eslint` 10 + `typescript-eslint`           | 525 ms    |
| `eslint` + `prettier --check`               | 873 ms    |

`bun lint` and `bun fmt` are both faster than Biome, and together are about 2×
faster than `biome check` while covering the same lint + format + import-order job.
`deno lint` is faster on lint alone but has a smaller rule set and no formatter or
import sorting.

## Rules (Power of 10 in spirit)

The generic control-flow and size rules from `dev/budget`'s ESLint config were
originally ported to Biome and are now configured for Bun's linter in
`bunfig.toml`:

| Intent                             | `dev/budget` ESLint                               | Bun (`bunfig.toml`)                 |
| ---------------------------------- | ------------------------------------------------- | ----------------------------------- |
| Braces on all blocks               | `curly: ["error", "all"]`                         | `eslint/curly`                      |
| Strict equality, `== null` allowed | `eqeqeq: ["error", "always", { null: "ignore" }]` | `eslint/eqeqeq`                     |
| Short parameter lists              | `max-params: 4`                                   | `eslint/max-params: 4`              |
| No `else` after early return       | `no-else-return`                                  | `eslint/no-else-return`             |
| Throw real `Error` objects         | `no-throw-literal`                                | `eslint/no-throw-literal`           |
| Bounded complexity                 | `complexity: 8`                                   | `eslint/complexity: 8`              |
| Locally reviewable functions       | `function-length` (39 lines)                      | `eslint/max-lines-per-function: 39` |

Bun's default rules (ESLint + typescript-eslint recommended) stay enabled on top
of these. `videos/genshin-visions` is ignored in both `[lint]` and `[fmt]` because
it is a frozen legacy project outside the active workspace.

**Complexity difference:** `eslint/complexity` is cyclomatic complexity, whereas
Biome's `noExcessiveCognitiveComplexity` was cognitive complexity. Both set a cap
of 8, but they count nested branches differently. Migrating required four small
refactors (splitting `drawText`, `verifyFrame`, and two test `describe` blocks) to
satisfy Bun's counts. Prefer options objects over long positional parameter lists,
and prefer refactoring over `eslint-disable` comments.

## Commands

```bash
bun run ci:github       # GitHub tier: renderer/data build, lint, typecheck, fixture tests
bun run ci:local        # local/agent tier: build, lint, typecheck, tests, verify active videos
bun run lint            # lint:code + lint:agents + lint:layout + lint:api in parallel
bun run lint:code       # bun lint + bun fmt --check (source formatting and rules)
bun run lint:agents     # AGENTS.md line + token budget checks
bun run lint:layout     # verify docs/repository-layout.md is up to date
bun run lint:api        # verify docs/api/ pages match the JSDoc generator output
bun run docs:layout     # regenerate docs/repository-layout.md
bun run docs:api        # regenerate docs/api/ pages (including cheatsheets)
bun run lint:fix        # bun lint --fix, bun fmt, then regenerate layout + API docs
bun lint --type-aware   # additionally run type-checked lint rules (uses bun check)
bun lint --changed      # lint only files changed vs. the default branch
bun lint --staged       # lint staged files (useful in a pre-commit hook)
```

`bun run lint:fix` and the `docs:*` regeneration commands are for local authoring;
when reviewing someone else's change, run the check variants (`lint:layout`,
`lint:api`) and leave generated docs to the person integrating the change.

## AGENTS.md budgets

`bun lint` does not check Markdown, so two small scripts in `scripts/` keep `AGENTS.md`
reviewable for agents:

- `scripts/check-agents-lines.ts` fails when `AGENTS.md` reaches 300 lines (must stay under 300).
- `scripts/check-agents-tokens.ts` uses `js-tiktoken` (`cl100k_base`, offline) and fails
  when `AGENTS.md` exceeds 5000 tokens.

Both run via `bun run lint:agents`, which is part of `bun run lint`, so both check tiers
(`bun run ci:github` and `bun run ci:local`) run them.

`scripts/generate-layout.ts` keeps [repository-layout.md](repository-layout.md) in sync with the
filesystem: it lists files via `git ls-files` and reads optional one-line `@layout` header
comments from important files for descriptions. Add or update a `@layout` header when you
add a source file or change what a file is for; `bun run lint:layout` (also part of
`bun run lint`) fails on drift.

## API docs generator

`scripts/generate-api-docs.ts` builds [docs/api/](api/index.md) from JSDoc on the
public exports and `@layout`/file sections, with `scripts/api-docs/parse.ts` and
`scripts/api-docs/render.ts` doing parsing and rendering:

- Pages are declared in `PAGES` (one per topic: authoring, scene definitions,
  diagnostics, testing, host preview/scenes/verify, data, data-geology, geology,
  OSM, and so on); sections map source files to page headings and Frame method groups.
- `cheatsheet.md` holds the compact authoring signatures; `host-cheatsheet.md` holds
  host, CLI, and testing signatures (`host: true` on a page routes its signatures there).
- Every exported symbol in a documented file must have JSDoc with a description;
  missing descriptions fail the generator. Deprecated aliases and internal helpers still
  need a description so the reference stays complete.
- `bun run lint:api` runs the generator with `--check` and fails when a page on disk is
  stale or missing; `bun run docs:api` rewrites all pages. Never hand-edit `docs/api/*`.
- Tests in `tests/api-docs.test.ts` guard the page set, size limits, cheatsheet
  coverage, and the parser; run them after changing exports or the generator.

`bunfmt` options in `bunfig.toml` match the previous format: 100-column width,
single quotes, semicolons, trailing commas everywhere, and `sortImports = true`.
`bun fmt` is Prettier-compatible, so the migration included a one-time reformat
of active files (mostly import order and arrow-parameter parentheses).

### Gotcha: `bun lint` with a `lint` script

If `package.json` has a `"lint"` script, plain `bun lint` runs that script rather
than Bun's built-in linter. Inside our `"lint": "bun run --parallel ..."` script,
`bun lint` invokes the built-in linter (no recursion). Use
`bun lint --no-script` to force the built-in linter from any context.

## Video checks

`bun run verify [project]` runs the renderer's frame verification (`--check`
in `packages/renderer/src/host/cli.ts`), which renders the timeline twice and
reports render errors, non-finite values, non-determinism, and blank frames. It
also runs the **no motion at the start** check: frames are sampled across the
first 0.5 seconds and compared pixel-by-pixel; if every sampled frame is
identical (within a 4-level rounding tolerance) verification fails with a
`no-motion-start` error. Tune or disable the check with `startMotionWindow` /
`startMotionSamples` on `verifyVideo()`.

`verifyVideo()` also runs static authoring diagnostics from `validateVideo()` and
checks recorded map labels (off-screen, safe-area, and overlap issues). Toggle them
with `diagnostics: false` / `labels: false`; every issue is a `VerifyIssue`
extending `Diagnostic`, so it carries a `kind`, `severity`, and formatted message.
Run `bun run docs:api` and read [docs/api/testing.md](api/testing.md) for
`createMockContext`, `captureFrame`, `captureScene`, `frameAt`, `sceneCameraAt`,
`drawnTexts`, and `pinTip` when writing scene fixture tests.

## Verification

The root checks come in two deliberate tiers:

- **GitHub tier — `bun run ci:github`**: what `.github/workflows/ci.yml` runs. It
  builds the renderer and data packages and checks lint, types, and the fixture tests
  under `tests/`. It never builds or renders `videos/`, needs no Skia video renders,
  and never fetches data or needs gitignored caches, so it stays cheap on GitHub.
- **Local/agent tier — `bun run ci:local`**: the full check to run locally before
  reporting. It builds previews and checks lint, types, tests, and frame verification
  (`bun run verify`) for active videos in parallel. This is fine to run locally and
  deliberately too expensive for GitHub.

Scene fixture tests under `tests/fixtures/` run without network or caches in both
tiers; data-backed integration tests skip cleanly when local caches are missing, so
fetch them with `bun run verify <project>` before relying on those checks.
