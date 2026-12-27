import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { renderFrame, totalFrames, type VideoSpec } from '../core/video.ts';

export interface RenderOptions {
  /** Output .mp4 path (default `<projectDir>/output/<video.name>.mp4`). */
  out?: string;
  /** Start time in seconds (default 0). */
  start?: number;
  /** Override video duration in seconds. */
  duration?: number;
  /** Override frames per second. */
  fps?: number;
  /** Resolution multiplier, e.g. 0.5 for a quick draft (default 1). */
  scale?: number;
  /** Override audio file (relative to `projectDir` or absolute). */
  audio?: string;
  /** ffmpeg executable (default `ffmpeg`). */
  ffmpeg?: string;
  /** H.264 CRF quality, lower is better (default 18). */
  crf?: number;
}

/** Render a video deterministically with Skia and encode it with ffmpeg. */
export async function renderVideo(
  video: VideoSpec,
  projectDir: string,
  options: RenderOptions = {},
): Promise<string> {
  const fps = options.fps ?? video.fps;
  const start = options.start ?? 0;
  const duration = options.duration ?? video.duration;
  const scale = options.scale ?? 1;
  const width = Math.round(video.width * scale);
  const height = Math.round(video.height * scale);
  const frameCount = Math.max(1, Math.round(duration * fps));
  const out = resolve(projectDir, options.out ?? `output/${video.name}.mp4`);
  mkdirSync(dirname(out), { recursive: true });

  const audioOption = options.audio ?? video.audio;
  const audioPath = audioOption ? resolve(projectDir, audioOption) : undefined;
  const hasAudio = audioPath !== undefined && existsSync(audioPath);
  if (audioPath && !hasAudio) {
    console.warn(`Audio not found, rendering without sound: ${audioPath}`);
  }

  const args = [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'rawvideo',
    '-pixel_format',
    'rgba',
    '-video_size',
    `${width}x${height}`,
    '-framerate',
    String(fps),
    '-i',
    'pipe:0',
  ];
  if (hasAudio) args.push('-i', audioPath!);
  args.push(
    '-map',
    '0:v:0',
    ...(hasAudio ? ['-map', '1:a:0'] : []),
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    String(options.crf ?? 18),
    '-pix_fmt',
    'yuv420p',
  );
  if (hasAudio) args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
  args.push('-movflags', '+faststart', out);

  const ffmpeg = spawn(options.ffmpeg ?? 'ffmpeg', args, {
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  let stderr = '';
  ffmpeg.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const finished = new Promise<void>((ok, fail) => {
    ffmpeg.on('error', fail);
    ffmpeg.on('close', (code) => {
      if (code === 0) ok();
      else fail(new Error(`ffmpeg exited with code ${code}: ${stderr.trim()}`));
    });
  });

  const canvas = createCanvas(width, height);
  // Skia's 2D context implements the Canvas2D API used by Frame.
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;

  try {
    for (let i = 0; i < frameCount; i++) {
      const time = start + i / fps;
      renderFrame(video, ctx, time);
      const buffer = canvas.data();
      if (!ffmpeg.stdin.write(buffer)) {
        await once(ffmpeg.stdin, 'drain');
      }
      if ((i + 1) % Math.max(1, Math.round(fps * 2)) === 0) {
        console.log(`Rendered ${i + 1}/${frameCount} frames`);
      }
    }
  } finally {
    ffmpeg.stdin.end();
  }
  await finished;
  console.log(`Wrote ${out} (${frameCount} frames @ ${fps}fps)`);
  return out;
}

export { totalFrames };
