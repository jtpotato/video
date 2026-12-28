import { loadOptionalImage } from '@video/renderer';

function avatarSource(): URL | string {
  if (typeof document !== 'undefined') {
    return new URL('/assets/joels-notes.jpg', document.baseURI).href;
  }
  return new URL('../assets/joels-notes.jpg', import.meta.url);
}

export const avatar = await loadOptionalImage(avatarSource(), {
  label: 'Avatar image',
});
