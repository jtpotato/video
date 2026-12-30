import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { VideoSpec } from '@video/renderer';
import { buildGifArgs, renderGif, resolveGifTiming } from '@video/renderer/render';

import { VIDEO_CLI_FLAGS } from '../packages/renderer/src/host/cli-flags.ts';

const CLI_PATH = resolve('packages/renderer/src/host/cli.ts');
const RENDERER_URL = pathToFileURL(resolve('packages/renderer/src/index.ts')).href;
const hasFfmpeg = Bun.which('ffmpeg') !== null && Bun.which('ffprobe') !== null;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const tinyVideo: VideoSpec = {
  name: 'test',
  width: 64,
  height: 64,
  fps: 10,
  duration: 2,
  render: (f) => {
    f.clear('#123456');
    f.circle([16 + f.time * 10, 32], 8, '#ffcc00');
  },
};

interface Fixture {
  dir: string;
  entryPath: string;
}

function makeFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'video-extras-test-'));
  tempDirs.push(dir);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'extras-fixture' }));
  const entryPath = join(dir, 'entry.ts');
  const source = [
    `import { video } from '${RENDERER_URL}';`,
    `export default video({ name: 'test', width: 64, height: 64, fps: 10, duration: 2,`,
    `  markers: { late: 1.5, start: 0, early: 0.5 },`,
    `  render: (f) => { f.clear('#123456'); f.circle([16 + f.time * 10, 32], 8, '#ffcc00'); } });`,
    '',
  ].join('\n');
  writeFileSync(entryPath, source);
  return { dir, entryPath };
}

function runCli(cwd: string, args: string[]): { code: number; stdout: string; stderr: string } {
  const result = Bun.spawnSync([process.execPath, CLI_PATH, ...args], {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    code: result.exitCode ?? 1,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

interface ProbeStream {
  codec_name: string;
  width: number;
  height: number;
  nb_read_frames: string;
}

function probeGif(file: string): ProbeStream[] {
  const result = Bun.spawnSync([
    'ffprobe',
    '-v',
    'error',
    '-count_frames',
    '-show_entries',
    'stream=codec_name,width,height,nb_read_frames',
    '-of',
    'json',
    file,
  ]);
  expect(result.exitCode).toBe(0);
  return (JSON.parse(result.stdout.toString()) as { streams: ProbeStream[] }).streams;
}

describe('GIF ffmpeg args', () => {
  test('builds palettegen/paletteuse args for a looping gif', () => {
    const args = buildGifArgs({
      width: 64,
      height: 32,
      fps: 12,
      ffmpeg: 'ffmpeg',
      out: '/tmp/loop.gif',
    });
    expect(args).toContain('rawvideo');
    expect(args[args.indexOf('-video_size') + 1]).toBe('64x32');
    expect(args[args.indexOf('-framerate') + 1]).toBe('12');
    const filter = args[args.indexOf('-vf') + 1] ?? '';
    expect(filter).toContain('palettegen');
    expect(filter).toContain('paletteuse');
    expect(args[args.indexOf('-loop') + 1]).toBe('0');
    expect(args.at(-1)).toBe('/tmp/loop.gif');
  });
});

describe('GIF timing', () => {
  test('defaults to 24 fps over the full video', () => {
    expect(resolveGifTiming(tinyVideo, {})).toEqual({
      fps: 24,
      start: 0,
      frameCount: 48,
      scale: 1,
    });
  });

  test('honours start/end, duration, fps, and scale', () => {
    expect(resolveGifTiming(tinyVideo, { start: 0.5, end: 1.5, fps: 10, scale: 0.5 })).toEqual({
      fps: 10,
      start: 0.5,
      frameCount: 10,
      scale: 0.5,
    });
    expect(resolveGifTiming(tinyVideo, { start: 0.5, duration: 0.5, fps: 10 })).toEqual({
      fps: 10,
      start: 0.5,
      frameCount: 5,
      scale: 1,
    });
    expect(resolveGifTiming(tinyVideo, { start: 1.5, fps: 10 }).frameCount).toBe(5);
  });

  test('rejects invalid ranges and fps', () => {
    expect(() => resolveGifTiming(tinyVideo, { start: 1, end: 1 })).toThrow('duration');
    expect(() => resolveGifTiming(tinyVideo, { fps: 0 })).toThrow('fps');
    expect(() => resolveGifTiming(tinyVideo, { duration: 1, end: 1 })).toThrow(/duration or end/);
  });
});

describe('renderGif', () => {
  test('fails clearly when ffmpeg is missing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-extras-test-'));
    tempDirs.push(dir);
    await expect(
      renderGif(tinyVideo, dir, { out: 'loop.gif', ffmpeg: 'definitely-not-ffmpeg' }),
    ).rejects.toThrow(/ffmpeg not found/);
  });

  test.skipIf(!hasFfmpeg)('writes a gif from rendered frames', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-extras-test-'));
    tempDirs.push(dir);
    const out = await renderGif(tinyVideo, dir, {
      out: 'loop.gif',
      fps: 10,
      duration: 1,
      scale: 0.5,
    });
    expect(out).toBe(join(dir, 'loop.gif'));
    expect(readFileSync(out).subarray(0, 6).toString('ascii')).toBe('GIF89a');
    expect(probeGif(out)[0]).toEqual({
      codec_name: 'gif',
      width: 32,
      height: 32,
      nb_read_frames: '10',
    });
  });
});

describe('CLI flag metadata', () => {
  test('documents export-extra flags', () => {
    const flags = new Set(VIDEO_CLI_FLAGS.map((flag) => flag.flag));
    for (const flag of ['--poster', '--gif', '--gif-fps', '--end', '--markers']) {
      expect(flags.has(flag)).toBe(true);
    }
  });
});

describe('CLI poster', () => {
  test('writes a PNG at the --still time without rendering the MP4', () => {
    const fixture = makeFixture();
    const result = runCli(fixture.dir, [
      fixture.entryPath,
      '--poster',
      'poster-out.png',
      '--still',
      '1.2',
    ]);
    expect(result.code).toBe(0);
    const png = readFileSync(join(fixture.dir, 'poster-out.png'));
    expect(png.subarray(0, 8)).toEqual(PNG_MAGIC);
    expect(existsSync(join(fixture.dir, 'output', 'test.mp4'))).toBe(false);
    expect(existsSync(join(fixture.dir, 'output', 'still-1.2.png'))).toBe(false);
  });

  test('defaults to poster.png when no path is given', () => {
    const fixture = makeFixture();
    const result = runCli(fixture.dir, [fixture.entryPath, '--poster']);
    expect(result.code).toBe(0);
    const png = readFileSync(join(fixture.dir, 'poster.png'));
    expect(png.subarray(0, 8)).toEqual(PNG_MAGIC);
  });
});

describe('CLI markers', () => {
  test('writes sorted markers JSON with duration and skips video render', () => {
    const fixture = makeFixture();
    const result = runCli(fixture.dir, [fixture.entryPath, '--markers', 'markers.json']);
    expect(result.code).toBe(0);
    const parsed = JSON.parse(readFileSync(join(fixture.dir, 'markers.json'), 'utf8'));
    expect(parsed).toEqual({
      video: 'test',
      duration: 2,
      markers: [
        { name: 'start', time: 0 },
        { name: 'early', time: 0.5 },
        { name: 'late', time: 1.5 },
      ],
    });
    expect(existsSync(join(fixture.dir, 'output', 'test.mp4'))).toBe(false);
  });
});

describe('CLI gif', () => {
  test.skipIf(!hasFfmpeg)('renders a gif from a duration range without an MP4', () => {
    const fixture = makeFixture();
    const result = runCli(fixture.dir, [
      fixture.entryPath,
      '--gif',
      'loop.gif',
      '--gif-fps',
      '8',
      '--duration',
      '0.5',
      '--scale',
      '0.5',
    ]);
    expect(result.code).toBe(0);
    const gif = readFileSync(join(fixture.dir, 'loop.gif'));
    expect(gif.subarray(0, 6).toString('ascii')).toBe('GIF89a');
    expect(existsSync(join(fixture.dir, 'output', 'test.mp4'))).toBe(false);
  });

  test.skipIf(!hasFfmpeg)('honours --start and --end', () => {
    const fixture = makeFixture();
    const result = runCli(fixture.dir, [
      fixture.entryPath,
      '--gif',
      'range.gif',
      '--gif-fps',
      '8',
      '--start',
      '0.5',
      '--end',
      '1',
      '--scale',
      '0.5',
    ]);
    expect(result.code).toBe(0);
    expect(probeGif(join(fixture.dir, 'range.gif'))[0]?.nb_read_frames).toBe('4');
  });
});

describe('CLI gif validation', () => {
  test('rejects --duration with --end', () => {
    const fixture = makeFixture();
    const result = runCli(fixture.dir, [
      fixture.entryPath,
      '--gif',
      'loop.gif',
      '--duration',
      '1',
      '--end',
      '2',
    ]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('--duration');
  });
});
