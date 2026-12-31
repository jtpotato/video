/** @layout Text overlay routing: scene context mirrors state, glyphs draw to a transparent layer */

const STATE_METHODS = new Set([
  'save',
  'restore',
  'translate',
  'rotate',
  'scale',
  'transform',
  'setTransform',
  'resetTransform',
  'setLineDash',
  'clip',
]);
const PATH_METHODS = new Set([
  'beginPath',
  'closePath',
  'moveTo',
  'lineTo',
  'quadraticCurveTo',
  'bezierCurveTo',
  'arc',
  'arcTo',
  'ellipse',
  'rect',
  'roundRect',
]);
const TEXT_METHODS = new Set(['fillText', 'strokeText']);
const PAINT_METHODS = new Set([
  'fill',
  'stroke',
  'fillRect',
  'strokeRect',
  'clearRect',
  'drawImage',
]);
const STATE_PROPS = new Set([
  'globalAlpha',
  'globalCompositeOperation',
  'fillStyle',
  'strokeStyle',
  'lineWidth',
  'lineCap',
  'lineJoin',
  'miterLimit',
  'lineDashOffset',
  'font',
  'textAlign',
  'textBaseline',
  'direction',
  'letterSpacing',
  'wordSpacing',
  'shadowBlur',
  'shadowColor',
  'shadowOffsetX',
  'shadowOffsetY',
  'filter',
  'imageSmoothingEnabled',
  'imageSmoothingQuality',
]);

interface RouterState {
  main: CanvasRenderingContext2D;
  overlay: CanvasRenderingContext2D;
  textSeen: boolean;
  onText?: () => void;
}

type Method = (...args: unknown[]) => unknown;

function applyMethod(target: CanvasRenderingContext2D, name: string, args: unknown[]): unknown {
  const method = Reflect.get(target, name, target) as Method;
  return Reflect.apply(method, target, args);
}

function eraseOverlay(state: RouterState, name: string, args: unknown[]): void {
  const overlay = state.overlay;
  const op = overlay.globalCompositeOperation;
  overlay.globalCompositeOperation = 'destination-out';
  overlay.shadowBlur = 0;
  overlay.shadowColor = 'transparent';
  applyMethod(overlay, name, args);
  overlay.globalCompositeOperation = op;
  overlay.shadowBlur = state.main.shadowBlur;
  overlay.shadowColor = state.main.shadowColor;
}

function routeMethod(state: RouterState, name: string): Method {
  if (STATE_METHODS.has(name)) {
    return (...args: unknown[]) => {
      applyMethod(state.main, name, args);
      return applyMethod(state.overlay, name, args);
    };
  }
  if (PATH_METHODS.has(name)) {
    return (...args: unknown[]) => {
      applyMethod(state.main, name, args);
      return applyMethod(state.overlay, name, args);
    };
  }
  if (TEXT_METHODS.has(name)) {
    return (...args: unknown[]) => {
      if (!state.textSeen) {
        state.textSeen = true;
        state.onText?.();
      }
      return applyMethod(state.overlay, name, args);
    };
  }
  if (PAINT_METHODS.has(name)) {
    return (...args: unknown[]) => {
      const result = applyMethod(state.main, name, args);
      if (state.textSeen) {
        eraseOverlay(state, name, args);
      }
      return result;
    };
  }
  return (...args: unknown[]) => applyMethod(state.main, name, args);
}

function getProp(state: RouterState, prop: string, cache: Map<string, unknown>): unknown {
  const value: unknown = Reflect.get(state.main, prop, state.main);
  if (typeof value !== 'function') {
    return value;
  }
  const hit = cache.get(prop);
  if (hit) {
    return hit;
  }
  const routed = routeMethod(state, prop);
  cache.set(prop, routed);
  return routed;
}

export function createTextRouter(
  main: CanvasRenderingContext2D,
  overlay: CanvasRenderingContext2D,
  onText?: () => void,
): CanvasRenderingContext2D {
  const state: RouterState = { main, overlay, textSeen: false, onText };
  const cache = new Map<string, unknown>();
  return new Proxy(main, {
    get(target, prop) {
      if (typeof prop !== 'string') {
        return Reflect.get(target, prop, target);
      }
      return getProp(state, prop, cache);
    },
    set(target, prop, value) {
      if (typeof prop === 'string' && STATE_PROPS.has(prop)) {
        Reflect.set(overlay, prop, value, overlay);
      }
      return Reflect.set(target, prop, value, target);
    },
  });
}

export function resetTextOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
  ctx.setLineDash([]);
  ctx.clearRect(0, 0, width, height);
}
