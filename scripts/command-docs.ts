/** @layout Descriptions for root package.json scripts, checked against package.json */

export interface ScriptDoc {
  name: string;
  description: string;
}

export const SCRIPT_DOCS: readonly ScriptDoc[] = [
  { name: 'postinstall', description: 'Build workspace package dist bundles after install' },
  { name: 'lint', description: 'Lint code, AGENTS budgets, docs, and shaders in parallel' },
  { name: 'lint:code', description: 'Run the Bun linter and formatter check' },
  { name: 'lint:agents', description: 'Check AGENTS.md line and token budgets' },
  {
    name: 'lint:rules',
    description: 'Check layout headers, browser safety, determinism, and banned patterns',
  },
  { name: 'lint:docs', description: 'Fail when any generated docs/ file is stale' },
  { name: 'docs', description: 'Regenerate everything under docs/ from code and examples' },
  { name: 'shaders', description: 'Generate shader source modules from .glsl files' },
  { name: 'lint:shaders', description: 'Fail when generated shaders are stale or fail GLSL lint' },
  { name: 'lint:fix', description: 'Auto-fix lint, format, and regenerate docs/' },
  { name: 'typecheck', description: 'Typecheck the whole workspace with TypeScript' },
  { name: 'test', description: 'Run the full Bun test suite' },
  { name: 'test:changed', description: 'Run tests affected by uncommitted changes' },
  { name: 'active', description: 'List active video projects from videos.json' },
  { name: 'build', description: 'Build package dist bundles and active video previews' },
  { name: 'build:renderer', description: 'Build only the renderer and data packages' },
  { name: 'lint:renderer', description: 'GitHub-tier lint: code, agents, and docs' },
  { name: 'lint:code:renderer', description: 'Code lint and format check for renderer-tier paths' },
  { name: 'typecheck:renderer', description: 'Typecheck renderer and data without videos' },
  { name: 'test:renderer', description: 'Run fixture tests (mock context, no video caches)' },
  { name: 'check', description: 'Parallel lint, typecheck, and tests' },
  { name: 'check:changed', description: 'Fast check limited to changed files' },
  {
    name: 'help',
    description: 'Print repo scripts, workflow commands, CLI --help paths, and references',
  },
  { name: 'ci:github', description: 'GitHub CI: build packages, lint, typecheck, fixture tests' },
  { name: 'ci:local', description: 'Full local CI: build, lint, typecheck, tests' },
  { name: 'new', description: 'Scaffold videos/<name> with package, scenes.json, starter scene' },
  {
    name: 'data:fetch',
    description: 'Download and adapt declared project datasets via the data CLI',
  },
  { name: 'data:adapt', description: 'Re-run dataset adapters over existing caches' },
  { name: 'data:status', description: 'Show dataset cache state, size, source, and attribution' },
  {
    name: 'data:clean',
    description:
      'Remove gitignored dataset caches under src/data/ (--store clears the shared store)',
  },
  { name: 'data:cache', description: 'Seed the shared data cache store from a checkout' },
  { name: 'dev', description: 'Serve a live browser preview for a project' },
  { name: 'still', description: 'Render one PNG frame per scene' },
  {
    name: 'specimen',
    description: 'Render single design-system components to PNG specimens for design review',
  },
  {
    name: 'smoke',
    description: 'Fast render smoke for projects, demo scenes, or entry paths (no sweep or probe)',
  },
  {
    name: 'verify',
    description: 'Cheap gates (lint, typecheck, test, docs) plus change-scoped render smoke',
  },
  { name: 'render', description: 'Export every scene to MP4' },
  { name: 'demo:list', description: 'List demo scenes from demos/scenes.json' },
  {
    name: 'demo:cache',
    description:
      'Copy gitignored demo caches from the main checkout into this worktree (all demos or named ones)',
  },
  {
    name: 'demo:dev',
    description: 'Serve the live preview for the demos project (optionally starting on a scene)',
  },
  { name: 'demo:still', description: 'Render one PNG frame per demo scene' },
  {
    name: 'demo:smoke',
    description:
      'Shortcut for smoke --demos: fast render smoke for demo scenes (default: all active demos)',
  },
  {
    name: 'demo:verify',
    description:
      'Shortcut for verify --demos: fast render smoke for demo scenes (--audit runs legacy verify rules)',
  },
  { name: 'demo:render', description: 'Export every demo scene to MP4' },
  { name: 'bench', description: 'Benchmark renderer workloads and compare baselines' },
  {
    name: 'bench:suite',
    description: 'Benchmark the representative heavy demos and enforce the 60 fps floor',
  },
];
