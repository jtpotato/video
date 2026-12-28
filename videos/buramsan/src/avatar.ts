import { loadOptionalImage } from '@video/renderer';

export const avatar = await loadOptionalImage(
  new URL('../assets/joels-notes.jpg', import.meta.url),
  {
    label: 'Avatar image',
  },
);
