# genshin-visions — LEGACY PROJECT (frozen)

This is the original Motion Canvas video, kept here only as a historical reference
for the animation style, timing, and scene structure used in the first video.

**Do not use this project as the template for new videos.** It is explicitly
legacy, frozen, and no longer maintained. New videos must use the custom
renderer in [`packages/renderer`](../../packages/renderer) — see
[`AGENTS.md`](../../AGENTS.md) for the current stack, library API, and project
setup instructions.

Notes on this legacy project:

- It depends on `@motion-canvas/*` packages directly and is isolated from
  `@video/renderer`.
- `src/project.ts` originally imported an audio file from an absolute local path
  outside this repository; that import has been disabled so the project can be
  inspected without external files. Scene timeline markers in `src/scenes/*.meta`
  are preserved.
- No new library features should be added here. If you need a feature for a new
  video, add it to `@video/renderer` instead.
