/** @layout Lazy avatar pin styles for south-korea scenes that show a travelling pin */

import { loadProjectImage, type PrintMapKit, printPinKit } from '@video/renderer';

/** Pin styles returned by `loadPinStyles()` for fixtures and scene builders. */
export type PinStyles = Pick<PrintMapKit, 'pinStyle' | 'flightPinStyle'>;

/** Load the avatar image and build the ground and flight pin styles. */
export async function loadPinStyles(): Promise<PinStyles> {
  const avatar = await loadProjectImage('joels-notes.jpg', import.meta.url, {
    label: 'Avatar image',
  });
  return printPinKit({ avatar });
}
