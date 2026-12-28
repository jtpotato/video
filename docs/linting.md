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
bun run lint            # bun lint + fmt + layout + AGENTS.md checks (runs in bun run ci)
bun run lint:fix        # bun lint --fix, bun fmt, and regenerate the layout doc
bun run lint:agents     # AGENTS.md line + token budget checks
bun run lint:layout     # verify docs/repository-layout.md is up to date
bun run docs:layout     # regenerate docs/repository-layout.md
bun lint --type-aware   # additionally run type-checked lint rules (uses bun check)
bun lint --changed      # lint only files changed vs. the default branch
bun lint --staged       # lint staged files (useful in a pre-commit hook)
```

## AGENTS.md budgets

`bun lint` does not check Markdown, so two small scripts in `scripts/` keep `AGENTS.md`
reviewable for agents:

- `scripts/check-agents-lines.ts` fails when `AGENTS.md` reaches 300 lines (must stay under 300).
- `scripts/check-agents-tokens.ts` uses `js-tiktoken` (`cl100k_base`, offline) and fails
  when `AGENTS.md` exceeds 5000 tokens.

Both run via `bun run lint:agents`, which is part of `bun run lint` and therefore `bun run ci`.

`scripts/generate-layout.ts` keeps [repository-layout.md](repository-layout.md) in sync with the
filesystem: it lists files via `git ls-files` and reads optional one-line `@layout` header
comments from important files for descriptions. `bun run lint:layout` (also part of `bun run lint`)
fails on drift.

`bunfmt` options in `bunfig.toml` match the previous format: 100-column width,
single quotes, semicolons, trailing commas everywhere, and `sortImports = true`.
`bun fmt` is Prettier-compatible, so the migration included a one-time reformat
of active files (mostly import order and arrow-parameter parentheses).

### Gotcha: `bun lint` with a `lint` script

If `package.json` has a `"lint"` script, plain `bun lint` runs that script rather
than Bun's built-in linter. Inside our `"lint": "bun lint && bun fmt --check"`
script, `bun lint` invokes the built-in linter (no recursion). Use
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

## Verification

Run `bun run ci` from the repository root. It checks lint, types, tests, preview
builds, and frame verification in parallel. GitHub CI runs only `bun run ci:renderer`
(renderer package, scripts, tests, and docs); `videos/` never builds or fetches data
in CI, so use `bun run ci` locally for video changes.
