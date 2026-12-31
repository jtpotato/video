import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  buildMuxArgs,
  findChrome,
  renderWebVideo,
  resolvePageCount,
  splitRanges,
} from '../packages/renderer/src/host/web-render.ts';

const FIXTURE = resolve(import.meta.dir, 'fixtures/web-export.ts');
const ROOT = resolve(import.meta.dir, '..');
const FFMPEG = Bun.which('ffmpeg');
const FFPROBE = Bun.which('ffprobe');
const chrome = findChrome();

interface ProbeStream {
  codec_type: string;
  codec_name: string;
  nb_frames: string;
  r_frame_rate: string;
  duration: string;
}

interface ProbeOutput {
  streams: ProbeStream[];
  format: { duration: string };
}

function probe(path: string): ProbeOutput {
  const proc = Bun.spawnSync([
    FFPROBE!,
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_streams',
    '-show_format',
    path,
  ]);
  if (proc.exitCode !== 0) {
    throw new Error(`ffprobe failed: ${proc.stderr.toString()}`);
  }
  return JSON.parse(proc.stdout.toString()) as ProbeOutput;
}

function writeTone(path: string, seconds: number): void {
  const rate = 44100;
  const samples = Math.round(rate * seconds);
  const data = new Uint8Array(samples * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  writeFileSync(path, Buffer.concat([header, data]));
}

function extractFrame(video: string, index: number, out: string): void {
  const proc = Bun.spawnSync([
    FFMPEG!,
    '-y',
    '-loglevel',
    'error',
    '-i',
    video,
    '-vf',
    `select=eq(n\\,${index})`,
    '-vframes',
    '1',
    out,
  ]);
  if (proc.exitCode !== 0) {
    throw new Error(`ffmpeg frame extract failed: ${proc.stderr.toString()}`);
  }
}

async function exportFixture(params: {
  out: string;
  frames?: number;
  audioPath?: string;
  workers?: number;
}) {
  return renderWebVideo({
    entry: FIXTURE,
    projectDir: ROOT,
    out: params.out,
    width: 320,
    height: 180,
    fps: 30,
    start: 0,
    frameCount: params.frames ?? 8,
    workers: params.workers ?? 2,
    audioPath: params.audioPath,
  });
}

async function assertAudioMatch(dir: string, audioPath: string, expected: number): Promise<void> {
  const out = join(dir, 'out.mp4');
  await exportFixture({ out, audioPath });
  const info = probe(out);
  const video = info.streams.find((stream) => stream.codec_type === 'video')!;
  const audio = info.streams.find((stream) => stream.codec_type === 'audio');
  expect(video.nb_frames).toBe('8');
  expect(Number(video.duration)).toBeCloseTo(8 / 30, 2);
  expect(audio?.codec_name).toBe('aac');
  expect(Number(audio?.duration)).toBeCloseTo(expected, 2);
}

describe('web render planning', () => {
  test('splitRanges assigns every frame exactly once', () => {
    const ranges = splitRanges(10, 3);
    expect(ranges).toEqual([
      { startFrame: 0, frameCount: 4 },
      { startFrame: 4, frameCount: 3 },
      { startFrame: 7, frameCount: 3 },
    ]);
  });

  test('resolvePageCount caps pages at frames and honours explicit counts', () => {
    expect(resolvePageCount(1, 240)).toBe(1);
    expect(resolvePageCount(4, 2)).toBe(2);
    expect(resolvePageCount(undefined, 1)).toBe(1);
    expect(resolvePageCount(undefined, 240)).toBeGreaterThanOrEqual(2);
  });

  test('buildMuxArgs copies video, muxes audio, and trims to the video duration', () => {
    const silent = buildMuxArgs({ input: 'in.h264', fps: 60, duration: 2, out: 'out.mp4' });
    expect(silent).toContain('copy');
    expect(silent).not.toContain('-c:a');
    const scored = buildMuxArgs({
      input: 'in.h264',
      fps: 60,
      duration: 2,
      audioPath: 'track.m4a',
      out: 'out.mp4',
    });
    expect(scored.join(' ')).toContain('-i track.m4a -map 0:v:0 -map 1:a:0 -c:a aac');
    expect(scored.join(' ')).toContain('-t 2');
    expect(scored.join(' ')).not.toContain('-shortest');
  });
});

async function testSegmentOrder(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'web-render-test-'));
  const out = join(dir, 'fixture.mp4');
  try {
    const stats = await exportFixture({ out });
    expect(stats.pages).toBe(2);
    expect(stats.frames).toBe(8);
    expect(stats.bytes).toBeGreaterThan(0);
    expect(readFileSync(out).subarray(4, 8).toString('latin1')).toBe('ftyp');
    const info = probe(out);
    const video = info.streams.find((stream) => stream.codec_type === 'video')!;
    expect(video.codec_name).toBe('h264');
    expect(video.nb_frames).toBe('8');
    expect(video.r_frame_rate).toBe('30/1');
    expect(Number(info.format.duration)).toBeCloseTo(8 / 30, 2);
    const before = join(dir, 'f3.png');
    const after = join(dir, 'f4.png');
    extractFrame(out, 3, before);
    extractFrame(out, 4, after);
    expect(Buffer.compare(readFileSync(before), readFileSync(after))).not.toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function testAudioDurations(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'web-audio-test-'));
  try {
    const short = join(dir, 'short.wav');
    const long = join(dir, 'long.wav');
    writeTone(short, 0.05);
    writeTone(long, 2);
    await assertAudioMatch(dir, short, 0.05);
    await assertAudioMatch(dir, long, 8 / 30);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!chrome || !FFMPEG || !FFPROBE)('web render export', () => {
  test(
    'exports every frame from both pages into a valid 30fps mp4 in order',
    testSegmentOrder,
    60_000,
  );
  test('keeps the full video for short audio and trims long audio', testAudioDurations, 120_000);
});
