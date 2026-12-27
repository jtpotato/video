import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    fs: {
      // Allow loading the workspace library from packages/renderer.
      allow: ['../..'],
    },
  },
  assetsInclude: ['**/*.m4a', '**/*.mp3', '**/*.wav'],
});
