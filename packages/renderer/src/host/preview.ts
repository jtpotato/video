/** @layout Interactive browser preview: scrub, step, marker buttons, audio sync */

import { renderFrame, totalFrames, type VideoSpec } from '../core/video.ts';

export interface PreviewOptions {
  /** URL of an audio file to sync playback (optional). */
  audioUrl?: string;
  /** Timeline markers to jump to; defaults to `video.markers`. */
  markers?: Record<string, number>;
  /** Where to append controls (default: canvas.parentElement). */
  controlsContainer?: HTMLElement;
}

const FONT_FACES = [
  { family: 'Noto Sans', file: 'NotoSans-Variable.ttf' },
  { family: 'Noto Sans KR', file: 'NotoSansKR-Variable.ttf' },
  { family: 'Noto Sans Mono', file: 'NotoSansMono-Variable.ttf' },
];

function injectFontFaces(): void {
  if (typeof document === 'undefined' || document.getElementById('video-renderer-fonts')) {
    return;
  }
  const style = document.createElement('style');
  style.id = 'video-renderer-fonts';
  style.textContent = FONT_FACES.map(
    ({ family, file }) =>
      `@font-face{font-family:"${family}";src:url("/fonts/${file}") format("truetype");font-weight:100 900;font-style:normal;font-display:swap;}`,
  ).join('\n');
  document.head.append(style);
}

function whenFontsReady(draw: () => void): void {
  if (typeof document === 'undefined' || !document.fonts) {
    return;
  }
  const loads = FONT_FACES.map(({ family }) => document.fonts.load(`500 16px "${family}"`));
  void Promise.all(loads)
    .then(() => draw())
    .catch(() => {});
}

interface Clock {
  time: number;
  playing: boolean;
  lastTick: number;
  audio?: HTMLAudioElement;
  draw: () => void;
  seek: (next: number) => void;
  togglePlay: () => void;
}

interface PlaybackParams {
  video: VideoSpec;
  ctx: CanvasRenderingContext2D;
  scrub: HTMLInputElement;
  readout: HTMLSpanElement;
  audio?: HTMLAudioElement;
}

function prepareCanvas(canvas: HTMLCanvasElement, video: VideoSpec): CanvasRenderingContext2D {
  canvas.width = video.width;
  canvas.height = video.height;
  canvas.style.width = '100%';
  canvas.style.height = 'auto';
  canvas.style.display = 'block';
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context');
  }
  return ctx;
}

function createButton(label: string, onClick: () => void): HTMLButtonElement {
  const el = document.createElement('button');
  el.textContent = label;
  el.style.cssText =
    'background:#2563eb;color:white;border:0;border-radius:6px;padding:6px 12px;cursor:pointer;font:inherit;';
  el.addEventListener('click', onClick);
  return el;
}

function createControlBar(
  buttons: HTMLButtonElement[],
  scrub: HTMLInputElement,
  readout: HTMLSpanElement,
): HTMLDivElement {
  const bar = document.createElement('div');
  bar.style.cssText =
    'display:flex;align-items:center;gap:12px;padding:12px;background:#111827;color:#e5e7eb;font:14px/1.4 system-ui,sans-serif;flex-wrap:wrap;';
  bar.append(...buttons, scrub, readout);
  return bar;
}

function createScrubber(video: VideoSpec): HTMLInputElement {
  const scrub = document.createElement('input');
  scrub.type = 'range';
  scrub.min = '0';
  scrub.max = String(totalFrames(video) - 1);
  scrub.step = '1';
  scrub.style.flex = '1';
  return scrub;
}

function createMarkerBar(
  markers: Record<string, number>,
  seek: (time: number) => void,
): HTMLDivElement {
  const bar = document.createElement('div');
  bar.style.cssText =
    'display:flex;gap:8px;padding:8px 12px;background:#0f172a;color:#94a3b8;font:13px system-ui,sans-serif;flex-wrap:wrap;';
  for (const [name, at] of Object.entries(markers)) {
    const el = createButton(`${name} (${at.toFixed(2)}s)`, () => seek(at));
    el.style.cssText =
      'background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:5px;padding:4px 8px;cursor:pointer;font:inherit;';
    bar.append(el);
  }
  return bar;
}

function syncAudio(audio: HTMLAudioElement | undefined, playing: boolean): void {
  if (!audio) {
    return;
  }
  if (playing) {
    void audio.play().catch(() => {});
  } else {
    audio.pause();
  }
}

function createPlayback(params: PlaybackParams): { clock: Clock; playButton: HTMLButtonElement } {
  const { video, ctx, scrub, readout, audio } = params;
  const clock: Clock = {
    time: 0,
    playing: false,
    lastTick: 0,
    audio,
    draw: () => {},
    seek: () => {},
    togglePlay: () => {},
  };
  clock.draw = () => {
    renderFrame(video, ctx, clock.time);
    scrub.value = String(Math.round(clock.time * video.fps));
    readout.textContent = `${clock.time.toFixed(2)}s / ${video.duration.toFixed(2)}s`;
  };
  clock.seek = (next: number) => {
    clock.time = Math.max(0, Math.min(video.duration, next));
    if (audio) {
      audio.currentTime = Math.min(clock.time, audio.duration || clock.time);
    }
    clock.draw();
  };
  const playButton = createButton('Play', () => clock.togglePlay());
  clock.togglePlay = () => {
    clock.playing = !clock.playing;
    playButton.textContent = clock.playing ? 'Pause' : 'Play';
    syncAudio(audio, clock.playing);
    clock.lastTick = performance.now();
  };
  return { clock, playButton };
}

function mountControls(options: {
  canvas: HTMLCanvasElement;
  container?: HTMLElement;
  bar: HTMLDivElement;
  markers: Record<string, number>;
  seek: (time: number) => void;
}): void {
  const { canvas, container, bar, markers, seek } = options;
  const target = container ?? canvas.parentElement;
  if (!target) {
    throw new Error('Canvas must have a parent element for controls');
  }
  target.append(bar);
  if (Object.keys(markers).length > 0) {
    target.append(createMarkerBar(markers, seek));
  }
}

function handleKeydown(video: VideoSpec, clock: Clock, event: KeyboardEvent): void {
  if (event.code === 'Space') {
    event.preventDefault();
    clock.togglePlay();
  } else if (event.code === 'ArrowLeft') {
    clock.seek(clock.time - 1 / video.fps);
  } else if (event.code === 'ArrowRight') {
    clock.seek(clock.time + 1 / video.fps);
  }
}

function advanceClock(video: VideoSpec, clock: Clock, now: number): void {
  if (!clock.playing) {
    clock.lastTick = now;
    return;
  }
  const next =
    clock.audio && !clock.audio.paused
      ? clock.audio.currentTime
      : clock.time + (now - clock.lastTick) / 1000;
  clock.lastTick = now;
  if (next >= video.duration) {
    clock.seek(video.duration);
    clock.togglePlay();
    return;
  }
  clock.time = Math.max(0, next);
  clock.draw();
}

/** Mount an interactive browser preview with scrubbing, frame stepping and audio sync. */
export function mountPreview(
  canvas: HTMLCanvasElement,
  video: VideoSpec,
  options: PreviewOptions = {},
): void {
  injectFontFaces();
  const ctx = prepareCanvas(canvas, video);
  const audio = options.audioUrl ? new Audio(options.audioUrl) : undefined;
  const scrub = createScrubber(video);
  const readout = document.createElement('span');
  readout.style.cssText = 'min-width:130px;text-align:right;font-variant-numeric:tabular-nums;';
  const { clock, playButton } = createPlayback({ video, ctx, scrub, readout, audio });
  const prevFrame = createButton('◀|', () => clock.seek(clock.time - 1 / video.fps));
  const nextFrame = createButton('|▶', () => clock.seek(clock.time + 1 / video.fps));
  const bar = createControlBar([playButton, prevFrame, nextFrame], scrub, readout);
  scrub.addEventListener('input', () => {
    clock.seek(Number(scrub.value) / video.fps);
  });
  audio?.addEventListener('ended', () => {
    clock.playing = false;
    playButton.textContent = 'Play';
  });
  mountControls({
    canvas,
    container: options.controlsContainer,
    bar,
    markers: options.markers ?? video.markers ?? {},
    seek: clock.seek,
  });
  window.addEventListener('keydown', (event) => handleKeydown(video, clock, event));
  const tick = (now: number) => {
    advanceClock(video, clock, now);
    requestAnimationFrame(tick);
  };
  clock.draw();
  whenFontsReady(clock.draw);
  requestAnimationFrame(tick);
}
