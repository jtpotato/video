/** @layout Shared stylesheet for preview chrome (transport, timeline tracks, actions, diagnostics) */

export const PREVIEW_STYLES = `
:root {
  --vp-bg: #070a11;
  --vp-surface: #0c111b;
  --vp-surface-raised: #121a27;
  --vp-surface-hover: #1a2435;
  --vp-border: #1e293b;
  --vp-border-strong: #334155;
  --vp-text: #e8eef7;
  --vp-muted: #94a3b8;
  --vp-faint: #64748b;
  --vp-accent: #58d5ff;
  --vp-accent-strong: #8ae2ff;
  --vp-accent-ink: #04141c;
  --vp-accent-wash: rgba(88, 213, 255, 0.12);
  --vp-accent-line: rgba(88, 213, 255, 0.38);
  --vp-ok: #86efac;
  --vp-error: #ff6b8b;
  --vp-warning: #ffcf5c;
  --vp-font: 'Noto Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  --vp-mono: 'Noto Sans Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  --vp-space-1: 4px;
  --vp-space-2: 8px;
  --vp-space-3: 12px;
  --vp-space-4: 16px;
  --vp-radius-sm: 6px;
  --vp-radius-md: 8px;
  --vp-radius-lg: 14px;
  --vp-control-h: 32px;
  --vp-focus: 2px solid var(--vp-accent-strong);
}

.vp-controls,
.vp-controls *,
.vp-diagnostics,
.vp-diagnostics * {
  box-sizing: border-box;
}

.vp-controls,
.vp-diagnostics {
  font-family: var(--vp-font);
  color: var(--vp-text);
}

.vp-mount {
  display: flex;
  flex-direction: column;
}

.vp-controls {
  display: flex;
  flex-direction: column;
  background: var(--vp-surface);
  border-top: 1px solid var(--vp-border);
}

.vp-scenes {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--vp-space-1);
  padding: var(--vp-space-2) var(--vp-space-4);
  background: var(--vp-surface-raised);
  border-bottom: 1px solid var(--vp-border);
}

.vp-scene {
  appearance: none;
  -webkit-appearance: none;
  margin: 0;
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 var(--vp-space-3);
  font: 500 12px/1 var(--vp-font);
  color: var(--vp-muted);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 999px;
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
}

.vp-scene:hover {
  color: var(--vp-text);
  background: var(--vp-surface-hover);
}

.vp-scene[aria-selected='true'] {
  color: var(--vp-accent);
  background: var(--vp-accent-wash);
  border-color: var(--vp-accent-line);
}

.vp-timeline {
  display: flex;
  flex-direction: column;
  gap: var(--vp-space-2);
  padding: var(--vp-space-3) var(--vp-space-4) var(--vp-space-2);
}

.vp-transport {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--vp-space-2);
}

.vp-btn {
  appearance: none;
  -webkit-appearance: none;
  margin: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: var(--vp-control-h);
  padding: 0 var(--vp-space-3);
  font: 600 12.5px/1 var(--vp-font);
  color: var(--vp-text);
  background: var(--vp-surface-raised);
  border: 1px solid var(--vp-border);
  border-radius: var(--vp-radius-md);
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.vp-btn:hover:not(:disabled) {
  background: var(--vp-surface-hover);
  border-color: var(--vp-border-strong);
}

.vp-btn:active:not(:disabled) {
  transform: translateY(1px);
}

.vp-btn:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.vp-btn-primary {
  min-width: 84px;
  color: var(--vp-accent-ink);
  background: var(--vp-accent);
  border-color: var(--vp-accent);
  font-weight: 700;
}

.vp-btn-primary:hover:not(:disabled) {
  background: var(--vp-accent-strong);
  border-color: var(--vp-accent-strong);
}

.vp-btn-icon {
  width: var(--vp-control-h);
  padding: 0;
}

.vp-icon {
  display: block;
  width: 14px;
  height: 14px;
}

.vp-readout,
.vp-fps {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 10px;
  font: 500 12px/1 var(--vp-mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  background: var(--vp-surface-raised);
  border: 1px solid var(--vp-border);
  border-radius: var(--vp-radius-sm);
}

.vp-readout {
  margin-left: auto;
  color: var(--vp-text);
}

.vp-fps {
  min-width: 118px;
  justify-content: center;
  color: var(--vp-muted);
}

.vp-scrub {
  --vp-progress: 0%;
  appearance: none;
  -webkit-appearance: none;
  width: 100%;
  height: 22px;
  margin: 0;
  background: transparent;
  cursor: pointer;
}

.vp-scrub::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 999px;
  background: linear-gradient(
    to right,
    var(--vp-accent) 0,
    var(--vp-accent) var(--vp-progress),
    var(--vp-border) var(--vp-progress),
    var(--vp-border) 100%
  );
}

.vp-scrub::-webkit-slider-thumb {
  appearance: none;
  -webkit-appearance: none;
  width: 14px;
  height: 14px;
  margin-top: -5px;
  border: 2px solid var(--vp-accent);
  border-radius: 50%;
  background: var(--vp-text);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.55);
  transition: transform 0.12s ease;
}

.vp-scrub:hover::-webkit-slider-thumb,
.vp-scrub:focus-visible::-webkit-slider-thumb {
  transform: scale(1.15);
}

.vp-scrub::-moz-range-track {
  height: 4px;
  border-radius: 999px;
  background: var(--vp-border);
}

.vp-scrub::-moz-range-progress {
  height: 4px;
  border-radius: 999px;
  background: var(--vp-accent);
}

.vp-scrub::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border: 2px solid var(--vp-accent);
  border-radius: 50%;
  background: var(--vp-text);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.55);
}

.vp-tracks {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--vp-space-1);
  max-height: 172px;
  overflow-y: auto;
  padding: var(--vp-space-1) 0 var(--vp-space-2);
}

.vp-lane {
  position: relative;
  height: 24px;
  border-radius: var(--vp-radius-sm);
  background: rgba(255, 255, 255, 0.03);
}

.vp-lane-markers {
  height: 34px;
  overflow: visible;
  background: transparent;
  border-bottom: 1px solid var(--vp-border);
  margin-bottom: var(--vp-space-1);
}

.vp-marker {
  position: absolute;
  left: var(--vp-at);
  top: 0;
  bottom: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  margin: 0;
  padding: 0;
  appearance: none;
  -webkit-appearance: none;
  background: none;
  border: 0;
  color: var(--vp-muted);
  cursor: pointer;
}

.vp-marker-alt {
  flex-direction: column-reverse;
}

.vp-marker-pin {
  width: 2px;
  height: 8px;
  border-radius: 1px;
  background: var(--vp-border-strong);
}

.vp-marker-label {
  padding-left: 5px;
  font: 500 10.5px/1 var(--vp-font);
  white-space: nowrap;
}

.vp-marker:hover {
  color: var(--vp-text);
}

.vp-marker:hover .vp-marker-pin {
  background: var(--vp-accent);
}

.vp-element {
  position: absolute;
  left: var(--vp-start);
  top: 3px;
  bottom: 3px;
  width: max(calc(var(--vp-end) - var(--vp-start)), 4px);
  margin: 0;
  padding: 0 6px;
  appearance: none;
  -webkit-appearance: none;
  display: flex;
  align-items: center;
  overflow: hidden;
  text-align: left;
  font: 500 11px/1 var(--vp-font);
  color: var(--vp-text);
  background: var(--vp-accent-wash);
  border: 1px solid var(--vp-accent-line);
  border-radius: 4px;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.vp-element:hover {
  background: rgba(88, 213, 255, 0.22);
}

.vp-element-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vp-playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  left: var(--vp-at);
  width: 2px;
  margin-left: -1px;
  background: var(--vp-accent);
  box-shadow: 0 0 8px rgba(88, 213, 255, 0.6);
  pointer-events: none;
  z-index: 2;
}

.vp-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--vp-space-2);
  padding: var(--vp-space-3) var(--vp-space-4);
  background: var(--vp-surface-raised);
  border-top: 1px solid var(--vp-border);
}

.vp-spacer {
  flex: 1 1 auto;
}

.vp-status,
.vp-open-status {
  font: 500 11.5px/1.4 var(--vp-mono);
  color: var(--vp-muted);
}

.vp-status-ok,
.vp-open-status-ok {
  color: var(--vp-accent);
}

.vp-status-error,
.vp-open-status-error {
  color: var(--vp-error);
}

.vp-result {
  display: flex;
  align-items: flex-start;
  gap: var(--vp-space-2);
  flex-wrap: wrap;
}

.vp-result-video {
  display: block;
  max-width: 320px;
  border: 1px solid var(--vp-border);
  border-radius: var(--vp-radius-sm);
}

.vp-result-link {
  font: 500 12px/1.4 var(--vp-font);
  color: var(--vp-accent);
}

.vp-btn:focus-visible,
.vp-scrub:focus-visible,
.vp-marker:focus-visible,
.vp-element:focus-visible,
.vp-scene:focus-visible,
.vp-diagnostic:focus-visible {
  outline: var(--vp-focus);
  outline-offset: 2px;
}

.vp-diagnostics {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px var(--vp-space-4) 12px;
  background: var(--vp-surface);
  border-top: 1px solid var(--vp-border);
}

.vp-diagnostics-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.vp-diagnostics-badge {
  display: inline-flex;
  align-items: center;
  padding: 4px 8px;
  font: 600 10px/1 var(--vp-mono);
  letter-spacing: 0.08em;
  text-transform: uppercase;
  border: 1px solid var(--vp-border);
  border-radius: 999px;
  background: var(--vp-surface-raised);
}

.vp-diagnostic {
  appearance: none;
  -webkit-appearance: none;
  margin: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  width: 100%;
  padding: 8px 10px;
  text-align: left;
  font: 500 12px/1.45 var(--vp-font);
  color: var(--vp-text);
  background: var(--vp-surface-raised);
  border: 1px solid var(--vp-border);
  border-left-width: 3px;
  border-radius: var(--vp-radius-sm);
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.vp-diagnostic:hover {
  background: var(--vp-surface-hover);
}

.vp-diagnostic-error {
  border-left-color: var(--vp-error);
  color: var(--vp-error);
}

.vp-diagnostic-warning {
  border-left-color: var(--vp-warning);
  color: var(--vp-warning);
}

.vp-diagnostic-line {
  color: var(--vp-text);
}

.vp-diagnostic-hint {
  font-size: 11px;
  color: var(--vp-muted);
}

@media (prefers-reduced-motion: reduce) {
  .vp-scene,
  .vp-btn,
  .vp-element,
  .vp-diagnostic,
  .vp-scrub::-webkit-slider-thumb {
    transition: none;
  }
}
`;
