import { afterEach, describe, expect, test } from 'bun:test';

import { defineScene, video, type VideoSpec } from '@video/renderer';
import { createMockContext } from '@video/renderer/testing';

import { mountPreview, mountPreviewScenes } from '../packages/renderer/src/host/preview.ts';

type Listener = (event: { target?: unknown; preventDefault(): void }) => void;

class FakeElement {
  tagName: string;
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  className = '';
  textContent = '';
  type = '';
  title = '';
  value = '';
  min = '';
  max = '';
  step = '';
  disabled = false;
  dataset: Record<string, string> = {};
  style: Record<string, unknown> & { setProperty(name: string, value: string): void };
  attributes: Record<string, string> = {};
  listeners = new Map<string, Listener[]>();
  classList = {
    add: (name: string) => {
      this.className = this.className === '' ? name : `${this.className} ${name}`;
    },
  };

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
    const style: Record<string, unknown> & { setProperty: (name: string, value: string) => void } =
      {
        setProperty: (name: string, value: string) => {
          style[name] = value;
        },
      };
    this.style = style;
  }

  append(...nodes: (FakeElement | { text: string })[]): void {
    for (const node of nodes) {
      if (node instanceof FakeElement) {
        node.parentElement = this;
        this.children.push(node);
      }
    }
  }

  prepend(...nodes: FakeElement[]): void {
    for (const node of nodes.reverse()) {
      node.parentElement = this;
      this.children.unshift(node);
    }
  }

  remove(): void {
    if (!this.parentElement) {
      return;
    }
    this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
  }

  replaceChildren(): void {
    this.children = [];
  }

  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((item) => item !== listener),
    );
  }

  click(): void {
    for (const listener of this.listeners.get('click') ?? []) {
      listener({ target: this, preventDefault() {} });
    }
  }

  get childElementCount(): number {
    return this.children.length;
  }

  descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
}

interface FakeDocument {
  head: FakeElement;
  createElement(tag: string): FakeElement;
  createTextNode(text: string): { text: string };
  getElementById(id: string): FakeElement | undefined;
}

function installDom(): {
  document: FakeDocument;
  window: Record<string, unknown>;
  root: FakeElement;
} {
  const root = new FakeElement('main');
  const document: FakeDocument = {
    head: new FakeElement('head'),
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (text) => ({ text }),
    getElementById: () => undefined,
  };
  const window = {
    location: { search: '', href: 'http://localhost/' },
    history: { replaceState: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const globals = globalThis as Record<string, unknown>;
  globals.document = document;
  globals.window = window;
  globals.requestAnimationFrame = () => 1;
  globals.cancelAnimationFrame = () => {};
  return { document, window, root };
}

function makeCanvas(root: FakeElement, mockCtx: CanvasRenderingContext2D): FakeElement {
  const canvas = new FakeElement('canvas');
  canvas.parentElement = root;
  root.children.push(canvas);
  (canvas as unknown as { getContext: () => CanvasRenderingContext2D }).getContext = () => mockCtx;
  return canvas;
}

function warningVideo(): VideoSpec {
  return {
    name: 'warn',
    width: 32,
    height: 32,
    fps: 10,
    duration: 2,
    camera: [[3, { x: 0, y: 0, zoom: 1 }]],
    render: () => {},
  };
}

const originalGlobals = {
  document: (globalThis as Record<string, unknown>).document,
  window: (globalThis as Record<string, unknown>).window,
  requestAnimationFrame: (globalThis as Record<string, unknown>).requestAnimationFrame,
  cancelAnimationFrame: (globalThis as Record<string, unknown>).cancelAnimationFrame,
};

afterEach(() => {
  const globals = globalThis as Record<string, unknown>;
  for (const [key, value] of Object.entries(originalGlobals)) {
    if (value === undefined) {
      delete globals[key];
    } else {
      globals[key] = value;
    }
  }
});

function diagnosticsPanel(root: FakeElement): FakeElement | undefined {
  return root.descendants().find((element) => element.className === 'vp-diagnostics');
}

describe('preview diagnostics panel — rendering', () => {
  test('renders static diagnostics with severity count, message, hint, and seek on click', () => {
    const { root } = installDom();
    const canvas = makeCanvas(root, createMockContext().ctx);
    const handle = mountPreview(canvas as unknown as HTMLCanvasElement, warningVideo());
    const panel = diagnosticsPanel(root);
    expect(panel).toBeDefined();
    const badge = panel!.descendants().find((el) => el.className.includes('vp-diagnostics-badge'));
    expect(badge?.textContent).toBe('1 warning');
    const item = panel!.descendants().find((el) => el.className.includes('vp-diagnostic '));
    expect(item).toBeDefined();
    expect(item!.dataset).toMatchObject({
      severity: 'warning',
      kind: 'camera-key-out-of-range',
      time: '3',
    });
    const text = item!
      .descendants()
      .map((el) => el.textContent)
      .join(' ');
    expect(text).toContain(
      'warning · camera-key-out-of-range · Camera key 0 is at 3s, after the video duration (2s); the camera move never finishes.',
    );
    expect(text).toContain('Raise duration or move the key earlier.');
    item!.click();
    const scrub = root.descendants().find((el) => el.className === 'vp-scrub');
    expect(scrub?.value).toBe('20');
    handle.destroy();
    expect(diagnosticsPanel(root)).toBeUndefined();
  });
});

describe('preview diagnostics panel — lazy scenes', () => {
  test('resolves lazy defineScene() definitions in mountPreviewScenes', async () => {
    const { root } = installDom();
    const canvas = makeCanvas(root, createMockContext().ctx);
    const definition = defineScene({
      name: 'lazy',
      data: { label: () => 'Lazy scene' },
      build: ({ label }) =>
        video({
          name: label,
          width: 32,
          height: 32,
          fps: 10,
          duration: 2,
          camera: [[3, { x: 0, y: 0, zoom: 1 }]],
          render: () => {},
        }),
    });
    const handle = mountPreviewScenes(canvas as unknown as HTMLCanvasElement, [
      { name: 'lazy', load: async () => definition },
    ]);
    await Bun.sleep(0);
    const panel = diagnosticsPanel(root);
    expect(panel).toBeDefined();
    expect(
      panel!.descendants().some((el) => el.textContent.includes('camera-key-out-of-range')),
    ).toBe(true);
    handle.destroy();
  });
});

describe('preview diagnostics panel — empty', () => {
  test('omits the panel when there are no diagnostics or diagnostics are disabled', () => {
    const { root } = installDom();
    const cleanCanvas = makeCanvas(root, createMockContext().ctx);
    const cleanHandle = mountPreview(cleanCanvas as unknown as HTMLCanvasElement, {
      ...warningVideo(),
      camera: undefined,
    });
    expect(diagnosticsPanel(root)).toBeUndefined();
    cleanHandle.destroy();

    const disabledRoot = new FakeElement('main');
    const disabledCanvas = makeCanvas(disabledRoot, createMockContext().ctx);
    const disabledHandle = mountPreview(
      disabledCanvas as unknown as HTMLCanvasElement,
      warningVideo(),
      { diagnostics: false },
    );
    expect(diagnosticsPanel(disabledRoot)).toBeUndefined();
    disabledHandle.destroy();
  });
});
