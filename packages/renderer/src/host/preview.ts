import { renderFrame, totalFrames, type VideoSpec } from '../core/video.ts';

export interface PreviewOptions {
  /** URL of an audio file to sync playback (optional). */
  audioUrl?: string;
  /** Timeline markers to jump to; defaults to `video.markers`. */
  markers?: Record<string, number>;
  /** Where to append controls (default: canvas.parentElement). */
  controlsContainer?: HTMLElement;
}

/** Mount an interactive browser preview with scrubbing, frame stepping and audio sync. */
export function mountPreview(
  canvas: HTMLCanvasElement,
  video: VideoSpec,
  options: PreviewOptions = {},
): void {
  canvas.width = video.width;
  canvas.height = video.height;
  canvas.style.width = '100%';
  canvas.style.height = 'auto';
  canvas.style.display = 'block';
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not acquire 2D canvas context');

  const bar = document.createElement('div');
  bar.style.cssText =
    'display:flex;align-items:center;gap:12px;padding:12px;background:#111827;color:#e5e7eb;font:14px/1.4 system-ui,sans-serif;flex-wrap:wrap;';

  const button = (label: string, onClick: () => void) => {
    const el = document.createElement('button');
    el.textContent = label;
    el.style.cssText =
      'background:#2563eb;color:white;border:0;border-radius:6px;padding:6px 12px;cursor:pointer;font:inherit;';
    el.addEventListener('click', onClick);
    return el;
  };

  let time = 0;
  let playing = false;
  let lastTick = 0;
  const audio = options.audioUrl ? new Audio(options.audioUrl) : undefined;

  const playButton = button('Play', () => togglePlay());
  const prevFrame = button('◀|', () => seek(time - 1 / video.fps));
  const nextFrame = button('|▶', () => seek(time + 1 / video.fps));
  const scrub = document.createElement('input');
  scrub.type = 'range';
  scrub.min = '0';
  scrub.max = String(totalFrames(video) - 1);
  scrub.step = '1';
  scrub.style.flex = '1';
  const readout = document.createElement('span');
  readout.style.cssText = 'min-width:130px;text-align:right;font-variant-numeric:tabular-nums;';

  const draw = () => {
    renderFrame(video, ctx, time);
    scrub.value = String(Math.round(time * video.fps));
    readout.textContent = `${time.toFixed(2)}s / ${video.duration.toFixed(2)}s`;
  };

  const seek = (next: number) => {
    time = Math.max(0, Math.min(video.duration, next));
    if (audio) audio.currentTime = Math.min(time, audio.duration || time);
    draw();
  };

  const togglePlay = () => {
    playing = !playing;
    playButton.textContent = playing ? 'Pause' : 'Play';
    if (audio) {
      if (playing) void audio.play().catch(() => {});
      else audio.pause();
    }
    lastTick = performance.now();
  };

  scrub.addEventListener('input', () => {
    seek(Number(scrub.value) / video.fps);
  });
  audio?.addEventListener('ended', () => {
    playing = false;
    playButton.textContent = 'Play';
  });

  bar.append(playButton, prevFrame, nextFrame, scrub, readout);

  const markers = options.markers ?? video.markers ?? {};
  const markerBar = document.createElement('div');
  markerBar.style.cssText =
    'display:flex;gap:8px;padding:8px 12px;background:#0f172a;color:#94a3b8;font:13px system-ui,sans-serif;flex-wrap:wrap;';
  for (const [name, at] of Object.entries(markers)) {
    const el = document.createElement('button');
    el.textContent = `${name} (${at.toFixed(2)}s)`;
    el.style.cssText =
      'background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:5px;padding:4px 8px;cursor:pointer;font:inherit;';
    el.addEventListener('click', () => seek(at));
    markerBar.append(el);
  }

  const container = options.controlsContainer ?? canvas.parentElement;
  if (!container) throw new Error('Canvas must have a parent element for controls');
  container.append(bar);
  if (Object.keys(markers).length > 0) container.append(markerBar);

  window.addEventListener('keydown', event => {
    if (event.code === 'Space') {
      event.preventDefault();
      togglePlay();
    } else if (event.code === 'ArrowLeft') {
      seek(time - 1 / video.fps);
    } else if (event.code === 'ArrowRight') {
      seek(time + 1 / video.fps);
    }
  });

  const tick = (now: number) => {
    if (playing) {
      const next = audio && !audio.paused
        ? audio.currentTime
        : time + (now - lastTick) / 1000;
      if (next >= video.duration) {
        seek(video.duration);
        togglePlay();
      } else {
        time = Math.max(0, next);
        draw();
      }
    }
    lastTick = now;
    requestAnimationFrame(tick);
  };

  draw();
  requestAnimationFrame(tick);
}
