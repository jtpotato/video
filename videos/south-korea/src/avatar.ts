import { loadProjectImage } from '@video/renderer';

export const avatar = await loadProjectImage('joels-notes.jpg', import.meta.url, {
  label: 'Avatar image',
});
