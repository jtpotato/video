import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { VideoSpec } from '@video/renderer';
import {
  autoWorkerCount,
  buildConcatArgs,
  buildConcatList,
  buildFFmpegArgs,
  buildSegmentArgs,
  MIN_PARALLEL_FRAMES,
  type OutputPlan,
  renderVideo,
  resolveWorkerCount,
  shouldRenderParallel,
  splitFrames,
} from '@video/renderer/render';

const tempDirs: string[] = [];
const RENDERER_URL = pathToFileURL(resolve('packages/renderer/src/index.ts')).href;
const hasFfmpeg = Bun.which('ffmpeg') !== null && Bun.which('ffprobe') !== null;

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const basePlan: OutputPlan = {
  width: 1920,
  height: 1080,
  fps: 60,
  crf: 18,
  preset: 'fast',
  ffmpeg: 'ffmpeg',
  out: '/tmp/out.mp4',
};

describe('splitFrames', () => {
  test('splits frames into balanced contiguous chunks', () => {
    expect(splitFrames(10, 3)).toEqual([
      { startFrame: 0, frameCount: 4 },
      { startFrame: 4, frameCount: 3 },
      { startFrame: 7, frameCount: 3 },
    ]);
    expect(splitFrames(570, 4)).toEqual([
      { startFrame: 0, frameCount: 143 },
      { startFrame: 143, frameCount: 143 },
      { startFrame: 286, frameCount: 142 },
      { startFrame: 428, frameCount: 142 },
    ]);
  });

  test('clamps workers to frame count and rejects invalid input', () => {
    expect(splitFrames(2, 5)).toEqual([
      { startFrame: 0, frameCount: 1 },
      { startFrame: 1, frameCount: 1 },
    ]);
    expect(() => splitFrames(0, 2)).toThrow('frameCount');
    expect(() => splitFrames(10, 0)).toThrow('workers');
  });
});

describe('worker selection', () => {
  test('auto uses cores minus one capped at 8', () => {
    expect(autoWorkerCount(8)).toBe(3);
    expect(autoWorkerCount(16)).toBe(5);
    expect(autoWorkerCount(4)).toBe(1);
    expect(autoWorkerCount(1)).toBe(1);
    expect(resolveWorkerCount(0, 570)).toBe(autoWorkerCount());
  });

  test('explicit counts clamp to frame count and reject invalid values', () => {
    expect(resolveWorkerCount(4, 570)).toBe(4);
    expect(resolveWorkerCount(10, 3)).toBe(3);
    expect(resolveWorkerCount(1, 570)).toBe(1);
    expect(() => resolveWorkerCount(-1, 10)).toThrow('workers');
    expect(() => resolveWorkerCount(1.5, 10)).toThrow('workers');
  });

  test('short renders and missing entries stay single-process', () => {
    const entry = 'src/video.ts';
    expect(shouldRenderParallel({ workers: 4, frameCount: MIN_PARALLEL_FRAMES, entry })).toBe(true);
    expect(shouldRenderParallel({ workers: 4, frameCount: MIN_PARALLEL_FRAMES - 1, entry })).toBe(
      false,
    );
    expect(shouldRenderParallel({ workers: 1, frameCount: 570, entry })).toBe(false);
    expect(shouldRenderParallel({ workers: 4, frameCount: 570, entry: undefined })).toBe(false);
  });
});

describe('ffmpeg encoding args', () => {
  test('single-process args use BT.709 conversion, tags, and tune animation', () => {
    const args = buildFFmpegArgs(basePlan);
    expect(args[args.indexOf('-tune') + 1]).toBe('animation');
    expect(args[args.indexOf('-vf') + 1]).toContain('scale=out_color_matrix=bt709:out_range=tv');
    expect(args[args.indexOf('-vf') + 1]).toContain('setparams=color_primaries=bt709');
    expect(args[args.indexOf('-colorspace') + 1]).toBe('bt709');
    expect(args[args.indexOf('-color_primaries') + 1]).toBe('bt709');
    expect(args[args.indexOf('-color_trc') + 1]).toBe('bt709');
    expect(args[args.indexOf('-color_range') + 1]).toBe('tv');
    expect(args[args.indexOf('-map') + 1]).toBe('0:v:0');
    expect(args).not.toContain('1:a:0');
    expect(args.at(-1)).toBe('/tmp/out.mp4');
  });

  test('preset option reaches single-process and segment encodes', () => {
    const single = buildFFmpegArgs({ ...basePlan, preset: 'veryfast' });
    expect(single[single.indexOf('-preset') + 1]).toBe('veryfast');
    const segment = buildSegmentArgs({ ...basePlan, preset: 'veryfast' }, '/tmp/segment-0.mp4');
    expect(segment[segment.indexOf('-preset') + 1]).toBe('veryfast');
  });

  test('single-process args map audio when present', () => {
    const args = buildFFmpegArgs({ ...basePlan, audioPath: '/tmp/audio.m4a' });
    expect(args).toContain('/tmp/audio.m4a');
    expect(args[args.indexOf('-map') + 1]).toBe('0:v:0');
    expect(args).toContain('1:a:0');
    expect(args).toContain('aac');
  });

  test('segment args encode video only with the same color and tune flags', () => {
    const args = buildSegmentArgs(basePlan, '/tmp/segment-0.mp4');
    expect(args).toContain('-tune');
    expect(args).toContain('animation');
    expect(args[args.indexOf('-vf') + 1]).toContain('out_color_matrix=bt709');
    expect(args).toContain('-an');
    expect(args).not.toContain('aac');
    expect(args.at(-1)).toBe('/tmp/segment-0.mp4');
  });
});

describe('ffmpeg concat args', () => {
  test('concat args copy video and mux audio when present', () => {
    const args = buildConcatArgs(basePlan, '/tmp/list.txt');
    expect(args).toContain('concat');
    expect(args).toContain('-safe');
    expect(args[args.indexOf('-c:v') + 1]).toBe('copy');
    expect(args).not.toContain('aac');
    const withAudio = buildConcatArgs(
      { ...basePlan, audioPath: '/tmp/audio.m4a' },
      '/tmp/list.txt',
    );
    expect(withAudio).toContain('/tmp/audio.m4a');
    expect(withAudio).toContain('1:a:0');
    expect(withAudio).toContain('aac');
  });

  test('concat list quotes paths', () => {
    expect(buildConcatList(['/tmp/a.mp4', "/tmp/it's.mp4"])).toBe(
      "file '/tmp/a.mp4'\nfile '/tmp/it'\\''s.mp4'\n",
    );
  });
});

interface ProbeStream {
  codec_type: string;
  codec_name: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  nb_read_frames?: string;
  duration?: string;
  sample_rate?: string;
  channels?: number;
  color_space?: string;
  color_primaries?: string;
  color_transfer?: string;
  color_range?: string;
}

function probeStreams(file: string): ProbeStream[] {
  const result = Bun.spawnSync([
    'ffprobe',
    '-v',
    'error',
    '-count_frames',
    '-show_entries',
    'stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,nb_read_frames,duration,sample_rate,channels,color_space,color_primaries,color_transfer,color_range',
    '-of',
    'json',
    file,
  ]);
  if (result.exitCode !== 0) {
    throw new Error(`ffprobe failed: ${result.stderr.toString()}`);
  }
  return (JSON.parse(result.stdout.toString()) as { streams: ProbeStream[] }).streams;
}

function frameHashes(file: string): string {
  const result = Bun.spawnSync(['ffmpeg', '-v', 'error', '-i', file, '-f', 'framemd5', '-']);
  if (result.exitCode !== 0) {
    throw new Error(`ffmpeg framemd5 failed: ${result.stderr.toString()}`);
  }
  return result.stdout
    .toString()
    .split('\n')
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(',').at(-1)?.trim())
    .join('\n');
}

function makeProject(renderBody: string): { dir: string; entryPath: string } {
  const dir = mkdtempSync(join(tmpdir(), 'video-render-test-'));
  tempDirs.push(dir);
  const entryPath = join(dir, 'entry.ts');
  const source = [
    `import { video } from '${RENDERER_URL}';`,
    `export default video({ name: 'test', width: 64, height: 64, fps: 10, duration: 5, render: ${renderBody} });`,
    '',
  ].join('\n');
  writeFileSync(entryPath, source);
  return { dir, entryPath };
}

function writeAudio(dir: string): void {
  const result = Bun.spawnSync([
    'ffmpeg',
    '-y',
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=5',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    join(dir, 'audio.m4a'),
  ]);
  if (result.exitCode !== 0) {
    throw new Error(`ffmpeg audio failed: ${result.stderr.toString()}`);
  }
}

async function loadEntry(entryPath: string): Promise<VideoSpec> {
  const module = (await import(pathToFileURL(entryPath).href)) as { default: VideoSpec };
  return module.default;
}

const ANIMATED_RENDER =
  "(f) => { f.clear(f.time < 2.5 ? '#ff0000' : '#0000ff'); f.circle([16 + f.time * 4, 16], 6, '#ffffff'); }";

describe('parallel export', () => {
  test.skipIf(!hasFfmpeg)('matches single-process metadata, audio, and determinism', async () => {
    const { dir, entryPath } = makeProject(ANIMATED_RENDER);
    writeAudio(dir);
    const video = await loadEntry(entryPath);
    const base = { scale: 0.5, entry: entryPath, audio: 'audio.m4a' };
    const single = await renderVideo(video, dir, { ...base, out: 'single.mp4', workers: 1 });
    const parallel = await renderVideo(video, dir, { ...base, out: 'parallel.mp4', workers: 2 });
    const repeat = await renderVideo(video, dir, {
      ...base,
      out: 'parallel-repeat.mp4',
      workers: 2,
    });
    const singleStreams = probeStreams(single);
    const parallelStreams = probeStreams(parallel);
    const singleVideo = singleStreams.find((stream) => stream.codec_type === 'video');
    const parallelVideo = parallelStreams.find((stream) => stream.codec_type === 'video');
    expect(parallelVideo).toEqual(singleVideo);
    expect(parallelStreams.find((stream) => stream.codec_type === 'audio')).toEqual(
      singleStreams.find((stream) => stream.codec_type === 'audio'),
    );
    expect(parallelVideo?.nb_read_frames).toBe('50');
    expect(parallelVideo?.color_space).toBe('bt709');
    expect(parallelVideo?.color_primaries).toBe('bt709');
    expect(parallelVideo?.color_transfer).toBe('bt709');
    expect(parallelVideo?.color_range).toBe('tv');
    expect(frameHashes(parallel)).toBe(frameHashes(repeat));
  });

  test.skipIf(!hasFfmpeg)('rejects when a worker fails', async () => {
    const { dir, entryPath } = makeProject('() => { throw new Error("boom"); }');
    const video = await loadEntry(entryPath);
    await expect(
      renderVideo(video, dir, { out: 'fail.mp4', workers: 2, scale: 0.5, entry: entryPath }),
    ).rejects.toThrow(/Render worker \d+ failed/);
  });
});
