/** Minimal Canvas2D stand-in that records calls without loading a native backend. */
export interface MockCtx {
  ctx: CanvasRenderingContext2D;
  calls: { name: string; args: unknown[] }[];
  props: Record<string, unknown>;
  writes: { name: string; value: unknown }[];
}

export function createMockCtx(): MockCtx {
  const calls: { name: string; args: unknown[] }[] = [];
  const props: Record<string, unknown> = {};
  const writes: { name: string; value: unknown }[] = [];
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get(_target, name: string) {
      if (name === 'measureText') {
        return (text: string) => ({ width: text.length * 10 });
      }
      if (name in props) {
        return props[name];
      }
      if (name === 'globalAlpha') {
        return 1;
      }
      return (...args: unknown[]) => {
        calls.push({ name, args });
      };
    },
    set(_target, name: string, value: unknown) {
      props[name] = value;
      writes.push({ name, value });
      return true;
    },
  });
  return { ctx, calls, props, writes };
}
