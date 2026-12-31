/** @layout Shared stylesheet for preview chrome (scene tabs, transport bar, markers, readouts) */

export const PREVIEW_STYLES = `
:root {
  --vp-bg: #070a11;
  --vp-surface: #0d121d;
  --vp-surface-raised: #131a28;
  --vp-surface-hover: #1b2434;
  --vp-border: #212b3d;
  --vp-border-strong: #35445e;
  --vp-text: #e9eef6;
  --vp-muted: #93a0b5;
  --vp-faint: #647189;
  --vp-accent: #58d5ff;
  --vp-accent-strong: #8ae2ff;
  --vp-accent-ink: #04141c;
  --vp-accent-wash: rgba(88, 213, 255, 0.12);
  --vp-accent-line: rgba(88, 213, 255, 0.38);
  --vp-error: #ff6b8b;
  --vp-warning: #ffcf5c;
  --vp-font: 'Noto Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  --vp-mono: 'Noto Sans Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  --vp-radius-sm: 6px;
  --vp-radius-md: 9px;
  --vp-radius-lg: 14px;
}

.vp-scenes,
.vp-bar,
.vp-markers,
.vp-hints,
.vp-diagnostics,
.vp-diagnostic,
.vp-scene,
.vp-btn,
.vp-chip,
.vp-scrub,
.vp-readout,
.vp-fps,
.vp-open-status {
  box-sizing: border-box;
}

.vp-scenes,
.vp-bar,
.vp-markers,
.vp-hints,
.vp-diagnostics {
  font-family: var(--vp-font);
  color: var(--vp-text);
}

.vp-scenes {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 10px 14px;
  background: var(--vp-surface-raised);
  border-bottom: 1px solid var(--vp-border);
}

.vp-scenes::before {
  content: 'Scenes';
  margin: 0 6px 0 2px;
  font: 600 10px/1 var(--vp-mono);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--vp-faint);
}

.vp-scene {
  appearance: none;
  -webkit-appearance: none;
  margin: 0;
  display: inline-flex;
  align-items: center;
  padding: 6px 12px;
  font: 500 12.5px/1.2 var(--vp-font);
  letter-spacing: 0.01em;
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

.vp-scene:focus-visible,
.vp-btn:focus-visible,
.vp-chip:focus-visible,
.vp-scrub:focus-visible {
  outline: 2px solid var(--vp-accent-strong);
  outline-offset: 2px;
}

.vp-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 14px;
  background: var(--vp-surface);
  border-top: 1px solid var(--vp-border);
}

.vp-group {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.vp-readouts {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  flex: none;
}

.vp-btn {
  appearance: none;
  -webkit-appearance: none;
  margin: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 32px;
  padding: 0 12px;
  font: 600 12.5px/1 var(--vp-font);
  letter-spacing: 0.01em;
  color: var(--vp-text);
  background: var(--vp-surface-raised);
  border: 1px solid var(--vp-border);
  border-radius: var(--vp-radius-md);
  cursor: pointer;
  user-select: none;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.vp-btn:hover {
  background: var(--vp-surface-hover);
  border-color: var(--vp-border-strong);
}

.vp-btn:active {
  transform: translateY(1px);
}

.vp-btn:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.vp-btn:disabled:hover {
  background: var(--vp-surface-raised);
  border-color: var(--vp-border);
}

.vp-btn:disabled:active {
  transform: none;
}

.vp-btn-primary {
  min-width: 86px;
  color: var(--vp-accent-ink);
  background: var(--vp-accent);
  border-color: var(--vp-accent);
  font-weight: 700;
}

.vp-btn-primary:hover {
  background: var(--vp-accent-strong);
  border-color: var(--vp-accent-strong);
}

.vp-btn[data-hint]::after {
  content: attr(data-hint);
  padding: 3px 5px;
  font: 500 10px/1 var(--vp-mono);
  color: var(--vp-muted);
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.09);
  border-radius: 4px;
}

.vp-btn-primary[data-hint]::after {
  color: rgba(4, 20, 28, 0.72);
  background: rgba(4, 20, 28, 0.1);
  border-color: rgba(4, 20, 28, 0.16);
}

.vp-scrub {
  --vp-progress: 0%;
  appearance: none;
  -webkit-appearance: none;
  flex: 1 1 220px;
  min-width: 140px;
  height: 28px;
  margin: 0 4px;
  background: transparent;
  border-radius: 999px;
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

.vp-readout,
.vp-fps {
  padding: 8px 10px;
  font: 500 12px/1 var(--vp-mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  background: var(--vp-surface-raised);
  border: 1px solid var(--vp-border);
  border-radius: var(--vp-radius-sm);
}

.vp-readout {
  min-width: 126px;
  text-align: center;
  color: var(--vp-text);
}

.vp-fps {
  min-width: 122px;
  text-align: center;
  color: var(--vp-muted);
}

.vp-markers {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 14px 12px;
  background: var(--vp-surface);
  border-top: 1px solid var(--vp-border);
}

.vp-markers::before {
  content: 'Markers';
  margin-right: 4px;
  font: 600 10px/1 var(--vp-mono);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--vp-faint);
}

.vp-chip {
  appearance: none;
  -webkit-appearance: none;
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  font: 500 12px/1.2 var(--vp-font);
  color: var(--vp-muted);
  background: transparent;
  border: 1px solid var(--vp-border);
  border-radius: 999px;
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
}

.vp-chip:hover {
  color: var(--vp-text);
  background: var(--vp-surface-raised);
  border-color: var(--vp-border-strong);
}

.vp-chip:active {
  transform: translateY(1px);
}

.vp-chip-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.vp-chip-name::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--vp-border-strong);
}

.vp-chip:hover .vp-chip-name::before {
  background: var(--vp-accent);
}

.vp-chip-time {
  font: 500 10.5px/1 var(--vp-mono);
  color: var(--vp-faint);
}

.vp-open-status {
  align-self: center;
  max-width: 260px;
  font: 500 11px/1.35 var(--vp-mono);
  color: var(--vp-muted);
}

.vp-open-status:empty {
  display: none;
}

.vp-open-status[data-tone='ok'] {
  color: var(--vp-accent);
}

.vp-open-status[data-tone='error'] {
  color: var(--vp-error);
}

.vp-hints {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 16px;
  padding: 8px 14px 10px;
  background: var(--vp-surface);
  border-top: 1px solid var(--vp-border);
  font: 400 11px/1.4 var(--vp-font);
  color: var(--vp-faint);
}

.vp-hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.vp-hints kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  font: 500 10px/1 var(--vp-mono);
  color: var(--vp-muted);
  background: var(--vp-surface-raised);
  border: 1px solid var(--vp-border);
  border-bottom-color: var(--vp-border-strong);
  border-radius: 5px;
}


.vp-diagnostics {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 14px 12px;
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

.vp-diagnostic:focus-visible {
  outline: 2px solid var(--vp-accent-strong);
  outline-offset: 2px;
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
  .vp-chip,
  .vp-scrub::-webkit-slider-thumb {
    transition: none;
  }
}
`;
