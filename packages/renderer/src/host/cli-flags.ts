/** @layout CLI flag metadata shared by the host scripts and the generated API reference */

export interface CliFlag {
  flag: string;
  value?: string;
  description: string;
}

export const VIDEO_CLI_USAGE = [
  'Usage: bun packages/renderer/src/host/cli.ts [video.ts ...] [--out path] [--start s] [--duration s] [--end s] [--fps n] [--scale n] [--crf n] [--preset name] [--workers n] [--audio path] [--progress] [--still s --png path] [--poster [path]] [--gif path --gif-fps n] [--markers path] [--sheet] [--sheet-out path] [--check] [--json] [--cols n] [--tile n] [--samples n] [--times a,b,c]',
  '       With no entry, runs every scene in the project scenes.json (or src/video.ts).',
  '       bun packages/renderer/src/host/cli.ts init <name> [--port n]   scaffold a new video project',
].join('\n');

export const INIT_CLI_USAGE =
  'Usage: bun packages/renderer/src/host/cli.ts init <name> [--port n]\n' +
  '       Creates videos/<name>/ with a package, scene registry, and starter scene, and adds it to videos.json.';

export const BENCH_CLI_USAGE =
  'Usage: bun packages/renderer/src/host/bench-cli.ts [--save path] [--baseline path] [--max-regression pct] [--min-fps n] [--filter name,name] [--video video.ts ...] [--iterations n] [--warmup n] [--samples n] [--scale n] [--no-lock] [--json]';

export const SMOKE_CLI_USAGE = [
  'Usage: bun scripts/smoke.ts [target...] [--changed [base]] [--all] [--demos] [--samples n] [--audit] [--list] [--help]',
  '       bun scripts/smoke.ts --changed [base] --projects',
  '       Targets are video project names, demo scene names, or entry.ts paths.',
  '       With no target, smokes the scenes affected by git changes vs base (upstream, origin/main, main, HEAD~1).',
  '       Library changes (packages/, scripts/, configs) smoke the representative demo scenes (city-sun, earth-at-night, quake-film, map-styles).',
  '       --demos limits targets to demo scenes (demo:smoke and demo:verify are shortcuts for smoke/verify --demos).',
  '       --audit runs the legacy verify rules (probe, sweep, contrast, labels, contact sheet).',
].join('\n');

export const VIDEO_CLI_FLAGS: readonly CliFlag[] = [
  {
    flag: '--help',
    description: 'Print usage and exit (also `-h`).',
  },
  {
    flag: '--out',
    value: 'path',
    description:
      'Output .mp4 path (single-scene only; default `output/<video.name>.mp4`). Multi-scene projects write `output/<scene>.mp4` per scene.',
  },
  {
    flag: '--start',
    value: 'seconds',
    description: 'Start time in seconds (default 0).',
  },
  {
    flag: '--duration',
    value: 'seconds',
    description:
      'Override video duration in seconds (for `--gif`, the clip length from `--start`).',
  },
  {
    flag: '--end',
    value: 'seconds',
    description:
      'End time in seconds for `--gif` (alternative to `--duration`; default end of video).',
  },
  {
    flag: '--fps',
    value: 'n',
    description: 'Override frames per second.',
  },
  {
    flag: '--scale',
    value: 'n',
    description: 'Resolution multiplier, e.g. `0.5` for a quick draft (default 1).',
  },
  {
    flag: '--crf',
    value: 'n',
    description: 'H.264 CRF quality, lower is better (default 18).',
  },
  {
    flag: '--preset',
    value: 'name',
    description:
      'Legacy x264 preset; the browser host uses hardware H.264 rate control and ignores it (non-default values warn).',
  },
  {
    flag: '--workers',
    value: 'n',
    description:
      'Headless Chrome pages rendering in parallel during browser export (default auto: 2 pages; 0 = auto, 1 = single page).',
  },
  {
    flag: '--audio',
    value: 'path',
    description: 'Override audio file (relative to the project directory or absolute).',
  },
  {
    flag: '--progress',
    description:
      'Print one JSON progress object per line while rendering (`{"type":"progress","rendered":n,"total":n}`) instead of the human-readable progress lines.',
  },
  {
    flag: '--still',
    value: 'seconds',
    description:
      'Write a single PNG frame at this time for each scene (default `output/still-<scene>-<seconds>.png`).',
  },
  {
    flag: '--png',
    value: 'path',
    description:
      'Output path for `--still` (single-scene only; default `output/still-<scene>-<seconds>.png`).',
  },
  {
    flag: '--poster',
    value: 'path',
    description:
      'Write a single poster PNG frame at the `--still` time (default 0) to `path` (default `poster.png`, single-scene only); replaces the `--still` output.',
  },
  {
    flag: '--gif',
    value: 'path',
    description:
      'Render a looping GIF to `path` (single-scene only) with ffmpeg palettegen/paletteuse; pick the range with `--start`, `--end`/`--duration`, `--gif-fps`, and `--scale`.',
  },
  {
    flag: '--gif-fps',
    value: 'n',
    description: 'Frames per second for `--gif` (default 24).',
  },
  {
    flag: '--markers',
    value: 'path',
    description:
      'Write the scene timeline markers as JSON ({ video, duration, markers: [{ name, time }] } sorted by time) to `path` without rendering video (single-scene only).',
  },
  {
    flag: '--sheet',
    description:
      'Write a labeled contact sheet PNG for each scene (default `output/contact-sheet.png`, or `output/contact-sheet-<scene>.png` for multi-scene projects).',
  },
  {
    flag: '--sheet-out',
    value: 'path',
    description:
      'Output path for `--sheet` (single-scene only; default `output/contact-sheet.png`).',
  },
  {
    flag: '--check',
    description:
      'Verify sampled frames for each scene: errors, non-finite numbers, non-determinism, blank frames, frozen openings, and markers outside the video duration.',
  },
  {
    flag: '--json',
    description:
      'With --check, print one JSON report ({ ok, scenes: [{ scene, video, ok, frames, issues, sheet? }] }) instead of human lines.',
  },
  {
    flag: '--cols',
    value: 'n',
    description: 'Contact sheet columns (default 3).',
  },
  {
    flag: '--tile',
    value: 'n',
    description: 'Contact sheet tile width in pixels (default 480).',
  },
  {
    flag: '--samples',
    value: 'n',
    description: 'Number of evenly spaced contact-sheet samples (default 8; 0 disables).',
  },
  {
    flag: '--times',
    value: 'a,b,c',
    description: 'Explicit contact-sheet sample times in seconds, comma-separated.',
  },
  {
    flag: '--verify-scale',
    value: 'n',
    description: 'Deprecated: ignored; `--check` always renders full resolution.',
  },
  {
    flag: '--no-sweep',
    description: 'With --check, skip the full-frame temporal/contrast sweep (sampled frames only).',
  },
  {
    flag: '--sweep-samples',
    description:
      'With --check, run the temporal/contrast sweep on the sampled frames only (fast, less thorough).',
  },
];

export const INIT_CLI_FLAGS: readonly CliFlag[] = [
  {
    flag: '--port',
    value: 'n',
    description: 'Dev server port for the new project (default: next free port from 5175).',
  },
  {
    flag: '--help',
    description: 'Print usage and exit (also `-h`).',
  },
];

export const BENCH_CLI_FLAGS: readonly CliFlag[] = [
  {
    flag: '--save',
    value: 'path',
    description: 'Save the benchmark report JSON to this path.',
  },
  {
    flag: '--baseline',
    value: 'path',
    description: 'Compare against a saved baseline report.',
  },
  {
    flag: '--max-regression',
    value: 'pct',
    description: 'Exit non-zero when the worst regression exceeds this percentage.',
  },
  {
    flag: '--filter',
    value: 'a,b',
    description: 'Only run cases whose names include one of these substrings.',
  },
  {
    flag: '--video',
    value: 'video.ts',
    description:
      'Also benchmark a real video entry point and its browser export pipeline (repeatable).',
  },
  {
    flag: '--min-fps',
    value: 'n',
    description:
      'Fail when any measured browser export pipeline is below this fps floor (used by `bench:suite` with 60).',
  },
  {
    flag: '--iterations',
    value: 'n',
    description: 'Measured passes over the sample times (default 5).',
  },
  {
    flag: '--warmup',
    value: 'n',
    description: 'Untimed warmup passes (default 2).',
  },
  {
    flag: '--samples',
    value: 'n',
    description: 'Evenly spaced sample frames per pass (default 12).',
  },
  {
    flag: '--scale',
    value: 'n',
    description: 'Canvas and Frame size multiplier (default 1).',
  },
  {
    flag: '--json',
    description: 'Print the report and comparison as JSON.',
  },
];

export const SMOKE_CLI_FLAGS: readonly CliFlag[] = [
  {
    flag: '--changed',
    value: '[base]',
    description:
      'Resolve affected scenes from `git diff` against `base` (default: upstream, origin/main, main, then HEAD~1); library changes select the representative demo scenes (city-sun, earth-at-night, quake-film, map-styles).',
  },
  {
    flag: '--base',
    value: 'ref',
    description: 'Explicit base ref for `--changed` (same as `--changed=<ref>`).',
  },
  {
    flag: '--all',
    value: undefined,
    description: 'Smoke every scene of every demo and video project.',
  },
  {
    flag: '--demos',
    description:
      'Target demo scenes only; with no targets, smoke every scene in demos/scenes.json.',
  },
  {
    flag: '--samples',
    value: 'n',
    description: 'Full-resolution sampled frames rendered per scene (default 5).',
  },
  {
    flag: '--audit',
    description:
      'Run the legacy verify rules (instrumented probe, temporal/contrast sweep, labels, contact sheet) instead of the fast render smoke.',
  },
  {
    flag: '--list',
    description: 'Print the resolved scene entries instead of rendering.',
  },
  {
    flag: '--projects',
    description: 'With `--list`, print unique project names (for `data:fetch`).',
  },
  {
    flag: '--help',
    description: 'Print usage and exit (also `-h`).',
  },
];

export const DEV_CLI_FLAGS: readonly CliFlag[] = [
  {
    flag: '--port',
    value: 'n',
    description:
      'Port to listen on (default 5174; also accepted as the first positional argument).',
  },
];

export const BUILD_CLI_FLAGS: readonly CliFlag[] = [
  {
    flag: '--outdir',
    value: 'dir',
    description: 'Output directory for the static preview bundle (default `dist`).',
  },
];

export const SPECIMEN_CLI_USAGE =
  'Usage: bun run specimen <component...> [--design <name>] [--out <dir>] [--scale <n>] [--list]';

export const SPECIMEN_CLI_FLAGS: readonly CliFlag[] = [
  {
    flag: '--design',
    value: 'name',
    description:
      'Design system: `default`, `print`, or a project design from `videos/<name>/src/design.ts` (for example `singapore`, `south-korea`).',
  },
  {
    flag: '--out',
    value: 'dir',
    description: 'Output directory for specimen PNGs (default `demos/output/specimens`).',
  },
  {
    flag: '--scale',
    value: 'n',
    description: 'Resolution multiplier for the specimen sheet (default 1).',
  },
  {
    flag: '--list',
    description: 'Print available component names and design systems, then exit.',
  },
  {
    flag: '--help',
    description: 'Print usage and exit (also `-h`).',
  },
];
