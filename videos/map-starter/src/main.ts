/** @layout Mounts the interactive preview on the canvas */

import { mountPreview } from '@video/renderer/preview';

import video from './video.ts';

const canvas = document.getElementById('stage') as HTMLCanvasElement;

mountPreview(canvas, video, {
  // Drop an audio file at videos/map-starter/assets/audio.m4a and uncomment to sync:
  // audioUrl: '../assets/audio.m4a',
});
