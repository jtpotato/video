/** @layout Lazy avatar pin styles for the singapore scenes */

import { loadProjectImage, type PrintMapKit, printPinKit } from '@video/renderer';

/** Pin styles produced by `printPinKit()` for the travelling pin. */
export type PinStyles = Pick<PrintMapKit, 'pinStyle' | 'flightPinStyle'>;

/** Load the project avatar and build the light print pin styles. */
export async function loadPinStyles(): Promise<PinStyles> {
  const avatar = await loadProjectImage('joels-notes.jpg', import.meta.url, {
    label: 'Avatar image',
  });
  return printPinKit({ avatar });
}
