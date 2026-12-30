/** @layout Host-agnostic image loading for browser preview and headless Skia */

export type ImageSource = string | URL;

interface CanvasModule {
  loadImage: (source: ImageSource) => Promise<unknown>;
}

function loadBrowserImage(source: ImageSource): Promise<CanvasImageSource> {
  const url = typeof source === 'string' ? source : source.href;
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    image.src = url;
  });
}

async function loadHeadlessImage(source: ImageSource): Promise<CanvasImageSource> {
  const moduleName = '@napi-rs/canvas';
  const canvas = (await import(moduleName)) as CanvasModule;
  return (await canvas.loadImage(source)) as CanvasImageSource;
}

export async function loadImage(source: ImageSource): Promise<CanvasImageSource> {
  if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
    return loadBrowserImage(source);
  }
  return loadHeadlessImage(source);
}

export interface OptionalImageOptions {
  label?: string;
  onError?: (error: unknown) => void;
}

export async function loadProjectImage(
  name: string,
  metaUrl: string | URL,
  options: OptionalImageOptions = {},
): Promise<CanvasImageSource | undefined> {
  const source =
    typeof document !== 'undefined'
      ? new URL(`/assets/${name}`, document.baseURI).href
      : new URL(`../assets/${name}`, metaUrl);
  return loadOptionalImage(source, options);
}

export async function loadOptionalImage(
  source: ImageSource,
  options: OptionalImageOptions = {},
): Promise<CanvasImageSource | undefined> {
  try {
    return await loadImage(source);
  } catch (error) {
    if (options.onError) {
      options.onError(error);
      return undefined;
    }
    const label = options.label ?? 'Image';
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`${label} not loaded, continuing without it: ${message}`);
    return undefined;
  }
}
