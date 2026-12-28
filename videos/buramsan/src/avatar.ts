/** @layout Loads the local profile avatar with a graceful fallback when absent */

import { loadImage } from '@video/renderer';

export const avatar = await loadImage(new URL('../assets/joels-notes.jpg', import.meta.url)).catch(
  (error: unknown) => {
    console.warn(
      `Avatar image not loaded, falling back to the plain pin: ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  },
);
