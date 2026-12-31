/** @layout Example: per-frame temporal/contrast rules and pixel QA rules bite on synthetic defects */

import { type Frame, timeline, video, type VideoSpec } from '@video/renderer';
import { qaVideo } from '@video/renderer/qa';
import { verifyVideo } from '@video/renderer/verify';

export const title = 'QA rules that bite';
export const summary =
  'Proves pop, jump, teleport, snap, oscillation, fade-cut, contrast, frozen spans, flash, shimmer, low luma, clipping, and holds/cuts declarations.';

interface IssueLike {
  kind: string;
  message?: string;
}

interface ReportLike {
  issues: readonly IssueLike[];
}

function expectIssue(report: ReportLike, kind: string, label: string): void {
  if (!report.issues.some((issue) => issue.kind === kind)) {
    const kinds = [...new Set(report.issues.map((issue) => issue.kind))].join(', ');
    throw new Error(`${label}: expected ${kind}, got [${kinds}]`);
  }
}

function expectMessage(report: ReportLike, kind: string, part: string, label: string): void {
  if (!report.issues.some((issue) => issue.kind === kind && issue.message?.includes(part))) {
    throw new Error(`${label}: expected ${kind} containing "${part}"`);
  }
}

function expectNoIssue(report: ReportLike, kind: string, label: string): void {
  if (report.issues.some((issue) => issue.kind === kind)) {
    throw new Error(`${label}: unexpected ${kind}`);
  }
}

function tiny(name: string, draw: (f: Frame) => void, duration = 1, width = 320): VideoSpec {
  return video({
    name,
    width,
    height: 180,
    fps: 60,
    duration,
    render: [(f) => f.clear('#0b0f19'), draw],
  });
}

function checkTemporal(spec: VideoSpec): ReportLike {
  return verifyVideo(spec, {
    sweep: true,
    labels: false,
    startMotionWindow: 0,
    diagnostics: false,
  });
}

function textAt(x: number, alpha = 1): (f: Frame) => void {
  return (f) => {
    f.text('Rule', x, 90, { size: 28, color: '#ffffff', alpha });
  };
}

function checkPopIn(): void {
  const spec = tiny('pop-in', (f) => {
    if (f.time >= 0.5) {
      textAt(100)(f);
    }
  });
  expectIssue(checkTemporal(spec), 'pop-in', 'pop-in');
}

function checkPopOut(): void {
  const spec = tiny('pop-out', (f) => {
    if (f.time < 0.5) {
      textAt(100)(f);
    }
  });
  expectIssue(checkTemporal(spec), 'pop-out', 'pop-out');
}

function checkFadeCut(): void {
  const spec = tiny('fade-cut', (f) => {
    textAt(100, f.time < 0.5 ? 1 : 0)(f);
  });
  expectIssue(checkTemporal(spec), 'fade-cut', 'fade-cut');
}

function checkJump(): void {
  const spec = tiny('jump', (f) => {
    textAt(f.time < 0.5 ? 60 : 180)(f);
  });
  expectIssue(checkTemporal(spec), 'jump', 'jump');
}

function checkTeleport(): void {
  const spec = tiny(
    'teleport',
    (f) => {
      textAt(f.time < 0.5 ? 20 : 400)(f);
    },
    1,
    640,
  );
  expectIssue(checkTemporal(spec), 'teleport', 'teleport');
  const scaled = verifyVideo(spec, {
    scale: 1,
    labels: false,
    startMotionWindow: 0,
    diagnostics: false,
  });
  expectIssue(scaled, 'teleport', 'scale 1 sweep');
  const duplicate = tiny(
    'duplicate',
    (f) => {
      f.text('City', 20, 90, { size: 28, color: '#ffffff' });
      f.text('City', f.time < 0.5 ? 40 : 400, 140, { size: 28, color: '#ffffff' });
    },
    1,
    640,
  );
  expectIssue(checkTemporal(duplicate), 'teleport', 'duplicate text teleport');
}

function checkOffCanvas(): void {
  const entering = tiny('off-canvas-in', (f) => {
    if (f.time >= 0.5) {
      f.text('Hidden', -200, 90, { size: 28, color: '#ffffff' });
    }
  });
  expectNoIssue(checkTemporal(entering), 'pop-in', 'off-canvas pop-in');
  const exiting = tiny('off-canvas-out', (f) => {
    if (f.time < 0.5) {
      f.text('Hidden', -200, 90, { size: 28, color: '#ffffff' });
    }
  });
  expectNoIssue(checkTemporal(exiting), 'pop-out', 'off-canvas pop-out');
  const dark = tiny('off-canvas-contrast', (f) => {
    f.clear('#f0f0f0');
    f.text('Hidden', -200, 90, { size: 28, color: '#ffffff' });
  });
  expectNoIssue(checkTemporal(dark), 'contrast-low', 'off-canvas contrast');
}

function checkSnap(): void {
  const spec = tiny('snap', (f) => {
    const moved = Math.max(0, f.time - 0.5) * 3000;
    textAt(60 + moved)(f);
  });
  expectIssue(checkTemporal(spec), 'snap', 'snap');
}

function checkOscillation(): void {
  const spec = tiny('oscillation', (f) => {
    const frame = Math.round(f.time * 60);
    textAt(100 + (frame % 2) * 4)(f);
  });
  expectIssue(checkTemporal(spec), 'oscillation', 'oscillation');
}

function checkCuts(): void {
  const cut = (f: Frame): void => {
    textAt(f.time < 0.5 ? 20 : 400)(f);
  };
  const uncut = tiny('uncut', cut, 1, 640);
  expectIssue(checkTemporal(uncut), 'teleport', 'uncut teleport');
  const declared = video({
    name: 'cut',
    width: 640,
    height: 180,
    fps: 60,
    duration: 1,
    cuts: [0.5],
    render: [(f) => f.clear('#0b0f19'), cut],
  });
  expectNoIssue(checkTemporal(declared), 'teleport', 'declared cut');
}

function checkContrast(): void {
  const low = tiny('contrast-low', (f) => {
    f.clear('#f0f0f0');
    f.text('Faint', 160, 90, { size: 32, color: '#ffffff', align: 'center' });
  });
  expectIssue(checkTemporal(low), 'contrast-low', 'contrast-low');
  const good = tiny('contrast-ok', (f) => {
    f.text('Clear', 160, 90, { size: 32, color: '#ffffff', align: 'center' });
  });
  expectNoIssue(checkTemporal(good), 'contrast-low', 'contrast-ok');
  const right = tiny('contrast-right', (f) => {
    f.clear('#f0f0f0');
    f.text('Faint', 260, 90, { size: 28, color: '#ffffff', align: 'center' });
  });
  const sampled = verifyVideo(right, {
    scale: 0.25,
    sweep: false,
    labels: false,
    startMotionWindow: 0,
    diagnostics: false,
  });
  expectIssue(sampled, 'contrast-low', 'scaled contrast sampling');
}

function qa(
  name: string,
  draw: (f: Frame) => void,
  duration: number,
  holds?: [number, number][],
): ReportLike {
  return qaVideo(
    video({
      name,
      width: 160,
      height: 90,
      fps: 30,
      duration,
      ...(holds === undefined ? {} : { holds }),
      render: [draw],
    }),
  );
}

function checkFrozen(): void {
  const still = (f: Frame): void => f.clear('#102030');
  expectIssue(qa('frozen', still, 1.5), 'frozen-span', 'frozen');
  expectNoIssue(qa('held', still, 1.5, [[0, 1.5]]), 'frozen-span', 'declared hold');
  expectIssue(qa('partial-hold', still, 2, [[0.9, 1.1]]), 'frozen-span', 'partial hold');
}

function grayLuma(lum: number): string {
  const channel = Math.round(255 * lum ** (1 / 2.2));
  return `rgb(${channel}, ${channel}, ${channel})`;
}

function checkFlash(): void {
  const flicker = (f: Frame): void => {
    const frame = Math.round(f.time * 30);
    f.clear(frame % 4 < 2 ? '#ffffff' : '#000000');
  };
  expectIssue(qa('flash', flicker, 1.0), 'flash', 'flash');
  const red = (f: Frame): void => {
    const frame = Math.round(f.time * 30);
    f.clear(frame % 4 < 2 ? '#ff0000' : '#000000');
  };
  expectMessage(qa('red-flash', red, 1.0), 'flash', 'saturated-red', 'saturated red');
  const triangle = (f: Frame): void => {
    const frame = Math.round(f.time * 30) % 12;
    const lum = frame < 6 ? frame / 6 : (11 - frame) / 6;
    f.clear(grayLuma(lum));
  };
  expectNoIssue(qa('legal-flash', triangle, 1.0), 'flash', 'legal 2.5Hz triangle');
  const patch = (f: Frame): void => {
    const frame = Math.round(f.time * 30);
    f.clear('#000000');
    if (frame % 4 < 2) {
      f.rect([6, 4, 3, 3], { fill: '#ffffff' });
    }
  };
  expectNoIssue(qa('small-patch', patch, 1.0), 'flash', 'sub-threshold patch');
}

function checkShimmer(): void {
  const shimmer = (f: Frame): void => {
    const frame = Math.round(f.time * 30);
    f.clear(frame % 2 === 0 ? '#7a7a7a' : '#868686');
  };
  expectIssue(qa('shimmer', shimmer, 0.5), 'shimmer', 'shimmer');
  const fade = (f: Frame): void => f.clear(grayLuma(0.3 + f.time * 0.2));
  expectNoIssue(qa('fade', fade, 0.5), 'shimmer', 'monotonic fade');
}

function checkDeclarations(): void {
  const base = { width: 320, height: 180, fps: 60, duration: 1 };
  const options = { labels: false, startMotionWindow: 0, sweep: false };
  const hold = video({
    ...base,
    name: 'hold-range',
    holds: [[2, 3]],
    render: [(f: Frame) => f.clear('#0b0f19')],
  });
  expectIssue(verifyVideo(hold, options), 'hold-out-of-range', 'hold range');
  const cut = video({
    ...base,
    name: 'cut-range',
    cuts: [2],
    render: [(f: Frame) => f.clear('#0b0f19')],
  });
  expectIssue(verifyVideo(cut, options), 'cut-out-of-range', 'cut range');
}

function checkSweepModes(): void {
  const base = { width: 320, height: 180, fps: 60, duration: 1 };
  const still = video({
    ...base,
    name: 'static-start',
    render: [(f: Frame) => f.clear('#0b0f19')],
  });
  const motionOptions = {
    labels: false,
    sweep: false,
    startMotionWindow: 0.5,
    startMotionSamples: 3,
  };
  expectIssue(verifyVideo(still, motionOptions), 'no-motion-start', 'undeclared static start');
  const held = video({
    ...base,
    name: 'held-start',
    holds: [[0, 1]],
    render: [(f: Frame) => f.clear('#0b0f19')],
  });
  expectNoIssue(verifyVideo(held, motionOptions), 'no-motion-start', 'declared hold start');
  const sampled = verifyVideo(
    tiny('sampled-sweep', (f) => textAt(f.time < 0.5 ? 20 : 400, 1)(f), 1, 640),
    {
      sweep: 'samples',
      samples: 4,
      labels: false,
      startMotionWindow: 0,
      diagnostics: false,
    },
  );
  if (sampled.sweptFrames === undefined || sampled.sweptFrames === 0 || sampled.sweptFrames >= 60) {
    throw new Error(`sampled sweep: expected <60 swept frames, got ${sampled.sweptFrames}`);
  }
}

function checkSampledQa(): void {
  const still = video({
    name: 'sampled-frozen',
    width: 160,
    height: 90,
    fps: 30,
    duration: 1.5,
    render: [(f: Frame) => f.clear('#102030')],
  });
  const sampled = qaVideo(still, { sampleEvery: 4 });
  expectIssue(sampled, 'frozen-span', 'sampled frozen');
  if (sampled.stride !== 4 || sampled.frames >= 45) {
    throw new Error(`sampled QA: unexpected stride/frames ${sampled.stride}/${sampled.frames}`);
  }
}

function checkLuma(): void {
  const dark = (f: Frame): void => f.clear('#000000');
  expectIssue(qa('low-luma', dark, 0.6), 'low-luma', 'low-luma');
  const white = (f: Frame): void => f.clear('#ffffff');
  expectIssue(qa('clipped', white, 0.2), 'clipped', 'clipped');
}

function runRuleChecks(): void {
  checkPopIn();
  checkPopOut();
  checkFadeCut();
  checkJump();
  checkTeleport();
  checkOffCanvas();
  checkSnap();
  checkOscillation();
  checkCuts();
  checkContrast();
  checkFrozen();
  checkFlash();
  checkShimmer();
  checkLuma();
  checkDeclarations();
  checkSweepModes();
  checkSampledQa();
}

runRuleChecks();

const cues = timeline({ intro: 0, move: 0.2, label: 0.4 });

export default video({
  name: 'qa-rules',
  width: 320,
  height: 180,
  fps: 30,
  markers: cues,
  duration: cues.end(0.4),
  render: [
    (f) => f.clear(),
    (f) => f.circle([60 + f.tween('move', 0.6) * 180, 90], 18, { fill: '#58d5ff' }),
    (f) => f.text('QA rules', 160, 140, { size: 22, alpha: f.tween('label', 0.4) }),
  ],
});
