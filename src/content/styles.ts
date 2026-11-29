export const PANEL_STYLES = `
:host {
  all: initial;
  font-family: "Google Sans", Roboto, RobotoDraft, Helvetica, Arial, sans-serif;
}

.ggf-root {
  --ggf-bg: #ffffff;
  --ggf-surface: #f0f4f9;
  --ggf-surface-subtle: #f6f8fc;
  --ggf-surface-hover: rgba(68, 71, 70, 0.08);
  --ggf-border: #e0e2e0;
  --ggf-border-strong: #c4c7c5;
  --ggf-text: #1f1f1f;
  --ggf-text-secondary: #444746;
  --ggf-text-muted: #5f6368;
  --ggf-primary: #0b57d0;
  --ggf-primary-hover: #0842a0;
  --ggf-primary-text: #ffffff;
  --ggf-tonal-bg: #d3e3fd;
  --ggf-tonal-text: #041e49;
  --ggf-chip-bg: #edf2fa;
  --ggf-chip-text: #1f1f1f;
  --ggf-success-bg: #e6f4ea;
  --ggf-success-text: #137333;
  --ggf-error-bg: #fce8e6;
  --ggf-error-text: #c5221f;
  --ggf-warn-bg: #fef7e0;
  --ggf-warn-text: #b06000;
  --ggf-shadow: -2px 0 12px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.06);

  position: fixed;
  top: 64px;
  right: 16px;
  bottom: 16px;
  width: 400px;
  max-width: calc(100vw - 32px);
  background: var(--ggf-bg);
  color: var(--ggf-text);
  border: 1px solid var(--ggf-border);
  border-radius: 16px;
  box-shadow: var(--ggf-shadow);
  display: flex;
  flex-direction: column;
  z-index: 9999;
  overflow: hidden;
  font-family: "Google Sans", Roboto, RobotoDraft, Helvetica, Arial, sans-serif;
  font-size: 13px;
  line-height: 1.45;
  box-sizing: border-box;
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.ggf-root[data-theme="dark"] {
  --ggf-bg: #1e1f20;
  --ggf-surface: #282a2c;
  --ggf-surface-subtle: #131314;
  --ggf-surface-hover: rgba(227, 227, 227, 0.08);
  --ggf-border: #3c4043;
  --ggf-border-strong: #5f6368;
  --ggf-text: #e3e3e3;
  --ggf-text-secondary: #c4c7c5;
  --ggf-text-muted: #9aa0a6;
  --ggf-primary: #a8c7fa;
  --ggf-primary-hover: #8ab4f8;
  --ggf-primary-text: #062e6f;
  --ggf-tonal-bg: #004a77;
  --ggf-tonal-text: #c2e7ff;
  --ggf-chip-bg: #2d2f31;
  --ggf-chip-text: #e3e3e3;
  --ggf-success-bg: #0f3a24;
  --ggf-success-text: #81c995;
  --ggf-error-bg: #4c1b1a;
  --ggf-error-text: #f28b82;
  --ggf-warn-bg: #423315;
  --ggf-warn-text: #fdd663;
  --ggf-shadow: -2px 0 18px rgba(0, 0, 0, 0.45);
}

.ggf-root.ggf-hidden {
  display: none;
}

.ggf-root *, .ggf-root *::before, .ggf-root *::after {
  box-sizing: border-box;
}

/* Header */
.ggf-header {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px 12px 16px;
  border-bottom: 1px solid var(--ggf-border);
  background: var(--ggf-bg);
  flex-shrink: 0;
}

/* Gmail Material 3 indeterminate linear progress bar */
.ggf-progress-track {
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 3px;
  background: var(--ggf-tonal-bg);
  overflow: hidden;
}

.ggf-progress-bar {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 45%;
  background: linear-gradient(90deg, transparent 0%, var(--ggf-primary) 30%, #8ab4f8 70%, transparent 100%);
  border-radius: 3px;
  animation: ggf-indeterminate 1.4s cubic-bezier(0.4, 0, 0.2, 1) infinite;
}

@keyframes ggf-indeterminate {
  0% {
    transform: translateX(-110%);
  }
  100% {
    transform: translateX(320%);
  }
}

.ggf-header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.ggf-logo {
  width: 24px;
  height: 24px;
  flex-shrink: 0;
}

.ggf-title-group {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.ggf-title {
  font-size: 15px;
  font-weight: 500;
  color: var(--ggf-text);
  margin: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ggf-subtitle {
  font-size: 11px;
  color: var(--ggf-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ggf-header-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.ggf-icon-btn {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: none;
  background: transparent;
  color: var(--ggf-text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background 0.12s ease;
  padding: 0;
}

.ggf-icon-btn:hover {
  background: var(--ggf-surface-hover);
}

.ggf-icon-btn[aria-pressed="true"] {
  background: var(--ggf-tonal-bg);
  color: var(--ggf-tonal-text);
}

/* Tabs */
.ggf-tabs {
  display: flex;
  border-bottom: 1px solid var(--ggf-border);
  background: var(--ggf-bg);
  flex-shrink: 0;
  padding: 0 12px;
  gap: 4px;
}

.ggf-tab {
  flex: 1;
  border: none;
  background: transparent;
  color: var(--ggf-text-secondary);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  padding: 10px 8px;
  cursor: pointer;
  position: relative;
  transition: color 0.14s ease, background 0.14s ease;
  border-radius: 8px 8px 0 0;
}

.ggf-tab:hover {
  background: var(--ggf-surface-hover);
  color: var(--ggf-text);
}

.ggf-tab[aria-selected="true"] {
  color: var(--ggf-primary);
}

.ggf-tab[aria-selected="true"]::after {
  content: '';
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 0;
  height: 3px;
  background: var(--ggf-primary);
  border-radius: 3px 3px 0 0;
}

/* Floating Toast / Snackbar (never shifts layout) */
.ggf-toast-wrap {
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: 58px;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 6px;
  pointer-events: none;
}

.ggf-toast-wrap .ggf-banner {
  pointer-events: auto;
  justify-content: space-between;
  align-items: center;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.16);
}

.ggf-toast-close {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 4px;
  opacity: 0.75;
  flex-shrink: 0;
}

.ggf-toast-close:hover {
  opacity: 1;
}

.ggf-body {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  min-width: 0;
  padding: 14px 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ggf-body > * {
  min-width: 0;
  max-width: 100%;
}

/* Alerts & Banners */
.ggf-banner {
  padding: 10px 12px;
  border-radius: 12px;
  font-size: 12px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  line-height: 1.4;
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.ggf-banner-info {
  background: var(--ggf-surface);
  color: var(--ggf-text-secondary);
}

.ggf-banner-error {
  background: var(--ggf-error-bg);
  color: var(--ggf-error-text);
}

.ggf-banner-success {
  background: var(--ggf-success-bg);
  color: var(--ggf-success-text);
}

.ggf-banner-warn {
  background: var(--ggf-warn-bg);
  color: var(--ggf-warn-text);
}

/* Cards */
.ggf-card {
  background: var(--ggf-surface-subtle);
  border: 1px solid var(--ggf-border);
  border-radius: 14px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}

.ggf-details {
  background: var(--ggf-surface-subtle);
  border: 1px solid var(--ggf-border);
  border-radius: 14px;
  padding: 10px 14px;
  min-width: 0;
  max-width: 100%;
}

.ggf-details summary {
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
  color: var(--ggf-text-secondary);
  user-select: none;
}

.ggf-details[open] summary {
  margin-bottom: 8px;
}

.ggf-section-label {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.4px;
  color: var(--ggf-text-muted);
  margin: 0;
}

/* Form controls */
.ggf-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ggf-field label {
  font-size: 12px;
  font-weight: 500;
  color: var(--ggf-text-secondary);
}

.ggf-input,
.ggf-select,
.ggf-textarea {
  width: 100%;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--ggf-border-strong);
  background: var(--ggf-bg);
  color: var(--ggf-text);
  font-family: inherit;
  font-size: 13px;
  outline: none;
  transition: border-color 0.12s ease;
}

.ggf-input:focus,
.ggf-select:focus,
.ggf-textarea:focus {
  border-color: var(--ggf-primary);
}

.ggf-textarea {
  resize: vertical;
  min-height: 58px;
}

.ggf-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ggf-row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* Buttons (Gmail M3 Pills) */
.ggf-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 20px;
  border: none;
  padding: 8px 16px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.14s ease, box-shadow 0.14s ease, opacity 0.14s ease;
  white-space: nowrap;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ggf-btn-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.ggf-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.ggf-btn-primary {
  background: var(--ggf-primary);
  color: var(--ggf-primary-text);
}

.ggf-btn-primary:hover:not(:disabled) {
  background: var(--ggf-primary-hover);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}

.ggf-btn-tonal {
  background: var(--ggf-tonal-bg);
  color: var(--ggf-tonal-text);
}

.ggf-btn-tonal:hover:not(:disabled) {
  filter: brightness(0.96);
}

.ggf-btn-outlined {
  background: transparent;
  color: var(--ggf-text);
  border: 1px solid var(--ggf-border-strong);
}

.ggf-btn-outlined:hover:not(:disabled) {
  background: var(--ggf-surface-hover);
}

.ggf-btn-text {
  background: transparent;
  color: var(--ggf-primary);
  padding: 6px 10px;
}

.ggf-btn-text:hover:not(:disabled) {
  background: var(--ggf-surface-hover);
}

.ggf-btn-sm {
  padding: 5px 12px;
  font-size: 12px;
}

/* Rule Cards */
.ggf-rule-card {
  background: var(--ggf-bg);
  border: 1px solid var(--ggf-border);
  border-radius: 14px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  transition: opacity 0.14s ease, border-color 0.14s ease;
}

.ggf-rule-card.ggf-rule-selected {
  border-color: var(--ggf-primary);
}

.ggf-rule-card.ggf-rule-unselected {
  opacity: 0.62;
}

.ggf-rule-card.ggf-rule-applied {
  border-color: var(--ggf-success-text);
  opacity: 1;
}

.ggf-rule-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.ggf-rule-title-wrap {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}

.ggf-rule-check {
  margin-top: 2px;
  width: 15px;
  height: 15px;
  accent-color: var(--ggf-primary);
  cursor: pointer;
  flex-shrink: 0;
}

.ggf-selection-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 2px 0;
  font-size: 12px;
  color: var(--ggf-text-secondary);
}

.ggf-selection-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.ggf-refine-card {
  background: var(--ggf-surface);
  border: 1px solid var(--ggf-border);
  border-radius: 14px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ggf-refine-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

/* Visual Refactor Diff Box */
.ggf-diff-box {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
}

.ggf-diff-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--ggf-border);
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.ggf-diff-before {
  background: var(--ggf-error-bg);
  border-color: transparent;
}

.ggf-diff-after {
  background: var(--ggf-success-bg);
  border-color: transparent;
}

.ggf-diff-tag {
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.4px;
}

.ggf-diff-before .ggf-diff-tag {
  color: var(--ggf-error-text);
}

.ggf-diff-after .ggf-diff-tag {
  color: var(--ggf-success-text);
}

.ggf-diff-arrow {
  text-align: center;
  font-size: 12px;
  line-height: 1;
  color: var(--ggf-text-muted);
  user-select: none;
}

.ggf-diff-meta {
  font-size: 11px;
  color: var(--ggf-text-secondary);
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}

/* Inline Coherence Confirmation / Redirect Box */
.ggf-coherence-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--ggf-warn-bg);
  color: var(--ggf-warn-text);
  font-size: 12px;
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.ggf-coherence-box.ggf-coherence-conflict {
  background: var(--ggf-error-bg);
  color: var(--ggf-error-text);
}

.ggf-coherence-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: flex-end;
}

.ggf-rule-title {
  font-size: 14px;
  font-weight: 500;
  color: var(--ggf-text);
  margin: 0;
}

.ggf-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 12px;
  font-size: 11px;
  font-weight: 500;
  flex-shrink: 0;
}

.ggf-badge-high {
  background: var(--ggf-success-bg);
  color: var(--ggf-success-text);
}

.ggf-badge-medium {
  background: var(--ggf-tonal-bg);
  color: var(--ggf-tonal-text);
}

.ggf-badge-low {
  background: var(--ggf-warn-bg);
  color: var(--ggf-warn-text);
}

.ggf-reasoning {
  margin: 0;
  font-size: 12px;
  color: var(--ggf-text-secondary);
}

.ggf-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ggf-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 8px;
  background: var(--ggf-chip-bg);
  color: var(--ggf-chip-text);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ggf-label-input-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.ggf-label-input-row .ggf-input {
  padding: 5px 8px;
  font-size: 12px;
}

.ggf-toggles {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 12px;
  color: var(--ggf-text-secondary);
}

.ggf-checkbox-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  user-select: none;
  font-size: 12px;
  color: var(--ggf-text-secondary);
}

.ggf-subjects {
  margin: 0;
  padding-left: 16px;
  font-size: 11px;
  color: var(--ggf-text-muted);
}

.ggf-subjects li {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ggf-rule-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--ggf-border);
}

/* Footer */
.ggf-footer {
  padding: 10px 16px;
  border-top: 1px solid var(--ggf-border);
  background: var(--ggf-bg);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

/* Gemini Sparkle Pulse (replaces generic spinner) */
.ggf-sparkle-loading {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  animation: ggf-sparkle-pulse 1.5s ease-in-out infinite;
}

@keyframes ggf-sparkle-pulse {
  0%, 100% {
    transform: scale(0.88);
    opacity: 0.65;
  }
  50% {
    transform: scale(1.12);
    opacity: 1;
  }
}

/* Gmail M3 Shimmer Skeleton Loader */
.ggf-skeleton-card {
  background: var(--ggf-bg);
  border: 1px solid var(--ggf-border);
  border-radius: 14px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ggf-skeleton-line {
  height: 11px;
  border-radius: 6px;
  background: linear-gradient(
    90deg,
    var(--ggf-surface) 0%,
    var(--ggf-tonal-bg) 50%,
    var(--ggf-surface) 100%
  );
  background-size: 200% 100%;
  animation: ggf-shimmer 1.6s ease-in-out infinite;
}

.ggf-skeleton-line.ggf-sk-title {
  height: 14px;
  width: 55%;
}

.ggf-skeleton-line.ggf-sk-med {
  width: 85%;
}

.ggf-skeleton-line.ggf-sk-short {
  width: 40%;
}

@keyframes ggf-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

.ggf-mono-box {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  background: var(--ggf-bg);
  border: 1px solid var(--ggf-border);
  border-radius: 8px;
  padding: 6px 8px;
  word-break: break-all;
  color: var(--ggf-text-secondary);
}

.ggf-help-text {
  font-size: 11px;
  color: var(--ggf-text-muted);
  margin: 0;
}
`;
