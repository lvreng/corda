// Obsidian Prism 1:1 Animated Multi-Part SVG Icons, Model Glyph Crystal & Rainbow Orbit Spinner
// Faithfully ported from obsidian-prism/animated-icons.js, model-glyph-crystal.js & style.css

import React from 'react';

export type ModelBrand = 'antigravity' | 'gemini' | 'claude' | 'openai' | 'simulator';
export type EffortTier = 'low' | 'medium' | 'high' | 'xhigh' | 'auto' | 'fixed';

export function resolveModelBrand(provider: string, model: string): ModelBrand {
  const m = String(model || '').toLowerCase();
  const p = String(provider || '').toLowerCase();
  if (/claude|sonnet|opus|haiku/.test(m)) return 'claude';
  if (/gpt|codex|o[134]|openai/.test(m) || p === 'codex') return 'openai';
  if (/gemini|carbon|neon|hydrogen/.test(m)) return 'gemini';
  if (/orchestrator|antigravity|agy/.test(m) || p === 'antigravity') return 'antigravity';
  if (p === 'simulator') return 'simulator';
  return 'antigravity';
}

export function resolveEffortTier(model: string, explicitEffort?: string): EffortTier {
  const s = `${model || ''} ${explicitEffort || ''}`.toLowerCase();
  if (/\b(xhigh|extra|max|ultra)\b/.test(s)) return 'xhigh';
  if (/\bhigh\b/.test(s)) return 'high';
  if (/\b(medium|med)\b/.test(s)) return 'medium';
  if (/\b(low|minimal|lite)\b/.test(s)) return 'low';
  if (/\b(auto|orchestrator)\b/.test(s)) return 'auto';
  return 'high';
}

/**
 * 1:1 Obsidian Prism Model Glyph Crystal (`style.css:493-519` & `model-glyph-crystal.js`)
 * Renders brand-specific crystal body + specular core + xhigh orbital ring & satellites.
 */
export const ModelGlyphCrystal: React.FC<{
  brand: ModelBrand;
  tier?: EffortTier;
  size?: number;
  pulsing?: boolean;
  inRow?: boolean;
}> = ({ brand, tier = 'high', size = 16, pulsing = false, inRow = false }) => {
  const cssBrand = brand === 'simulator' ? 'antigravity' : brand;
  return (
    <span
      className={`ag-cs-model-glyph ${inRow ? 'ag-cs-panel-row-glyph' : ''} ${pulsing ? 'is-pulsing' : ''}`}
      data-brand={cssBrand}
      data-tier={tier}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        {tier === 'xhigh' && (
          <g className="ag-cs-glyph-orbit-group">
            <ellipse
              className="ag-cs-glyph-orbit"
              cx="12"
              cy="12"
              rx="10.2"
              ry="4.2"
              transform="rotate(-28 12 12)"
            />
            <circle className="ag-cs-glyph-sat is-a" cx="20.4" cy="7.5" r="1.45" />
            <circle className="ag-cs-glyph-sat is-b" cx="3.8" cy="16.4" r="1.35" />
          </g>
        )}

        {brand === 'claude' ? (
          <path
            className="ag-cs-glyph-body"
            d="M12 2.4l1.7 5.2 4.7-2.8-2.4 4.9 5.4 1.2-4.8 2.6 3.5 4.2-5.2-1.7L12 21.6l-1.9-5.6-5.2 1.7 3.5-4.2-4.8-2.6 5.4-1.2-2.4-4.9 4.7 2.8L12 2.4Z"
          />
        ) : brand === 'openai' ? (
          <path
            className="ag-cs-glyph-body"
            d="M12 2.8a4.2 4.2 0 0 1 3.7 2.2 4.2 4.2 0 0 1 5.1 4.2 4.2 4.2 0 0 1-.8 5.4 4.2 4.2 0 0 1-4.3 5.2 4.2 4.2 0 0 1-3.7 1.4 4.2 4.2 0 0 1-3.7-2.2 4.2 4.2 0 0 1-5.1-4.2 4.2 4.2 0 0 1 .8-5.4 4.2 4.2 0 0 1 4.3-5.2A4.2 4.2 0 0 1 12 2.8Zm0 5.6-3.1 1.8v3.6L12 15.6l3.1-1.8v-3.6L12 8.4Z"
          />
        ) : (
          // Four-point Gemini / Antigravity crystal star
          <path
            className="ag-cs-glyph-body"
            d="M12 2.2c.35 0 .66.23.75.57.88 3.28 3.19 5.59 6.48 6.48.34.09.57.4.57.75s-.23.66-.57.75c-3.29.89-5.6 3.2-6.48 6.48a.78.78 0 0 1-1.5 0c-.88-3.28-3.19-5.59-6.48-6.48a.78.78 0 0 1 0-1.5c3.29-.89 5.6-3.2 6.48-6.48.09-.34.4-.57.75-.57Z"
          />
        )}
        <circle className="ag-cs-glyph-core" cx="12" cy="12" r="2.2" />
      </svg>
    </span>
  );
};

/**
 * 1:1 Obsidian Prism Rainbow Conic Orbit Loading Spinner (`style.css:657`)
 */
export const StatusLoadingSpinner: React.FC<{ size?: number; subagent?: boolean }> = ({
  size = 16,
  subagent = false,
}) => (
  <span
    className={`prism-orbit-spinner ${subagent ? 'is-sub' : ''}`}
    style={{ width: size, height: size, minWidth: size }}
    aria-hidden="true"
  >
    <span className="prism-orbit-star" />
  </span>
);

/**
 * 1:1 Obsidian Prism Thinking Brand Spark (`style.css:617-630`)
 */
export const ThinkingSpark: React.FC<{
  brand?: ModelBrand;
  streaming?: boolean;
  error?: boolean;
}> = ({ brand = 'antigravity', streaming = false, error = false }) => (
  <span
    className="ag-cs-thinking-spark"
    data-brand={brand === 'simulator' ? 'antigravity' : brand}
    data-state={error ? 'error' : streaming ? 'streaming' : 'done'}
    aria-hidden="true"
  >
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 1.8c.3 0 .56.2.64.5.94 3.44 3.42 5.92 6.86 6.86.3.08.5.34.5.64s-.2.56-.5.64c-3.44.94-5.92 3.42-6.86 6.86a.66.66 0 0 1-1.28 0c-.94-3.44-3.42-5.92-6.86-6.86a.66.66 0 0 1 0-1.28c3.44-.94 5.92-3.42 6.86-6.86.08-.3.34-.5.64-.5Z" />
    </svg>
  </span>
);

/**
 * Multi-part Animated SVG Icons (`animated-icons.js`)
 * Hovering or pressing their parent button triggers spring physics automatically via springEngine.ts!
 */
export const AnimSettingsGearIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    className="ag-anim-icon"
    data-anim-icon="settings-gear"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.85"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <g className="ai-part-gear">
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </g>
  </svg>
);

export const AnimPlusSpinIcon: React.FC<{ size?: number }> = ({ size = 15 }) => (
  <svg
    className="ag-anim-icon"
    data-anim-icon="plus-spin"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.1"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <g className="ai-part-plus">
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </g>
  </svg>
);

export const AnimArrowUpLaunchIcon: React.FC<{ size?: number }> = ({ size = 15 }) => (
  <svg
    className="ag-anim-icon"
    data-anim-icon="arrow-up-launch"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <g className="ai-part-arrow">
      <path d="M12 19V5.5" />
      <path d="M6 11.5l6-6 6 6" />
    </g>
  </svg>
);

export const AnimSunMoonIcon: React.FC<{ mode: 'light' | 'dark'; size?: number }> = ({ mode, size = 14 }) => (
  <svg
    className="ag-anim-icon"
    data-anim-icon="sun-moon"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {mode === 'light' ? (
      <>
        <circle className="ai-part-celestial" cx="12" cy="12" r="4.2" />
        <g className="ai-part-rays">
          <path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" />
        </g>
      </>
    ) : (
      <path className="ai-part-celestial" d="M20.4 14.5A8.5 8.5 0 1 1 9.5 3.6a6.7 6.7 0 0 0 10.9 10.9Z" />
    )}
  </svg>
);

export const AnimPanelIcon: React.FC<{ side: 'left' | 'right'; size?: number }> = ({ side, size = 15 }) => (
  <svg
    className="ag-anim-icon"
    data-anim-icon={side === 'left' ? 'panel-left' : 'panel-right'}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.85"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path className="ai-part-rail" d={side === 'left' ? 'M9 4v16' : 'M15 4v16'} />
  </svg>
);

export const AnimLayersIcon: React.FC<{ size?: number }> = ({ size = 13 }) => (
  <svg
    className="ag-anim-icon"
    data-anim-icon="layers-stack"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path className="ai-part-top" d="M12 3 2.5 8l9.5 5 9.5-5L12 3Z" />
    <path d="M2.5 12.2 12 17.2l9.5-5" />
    <path className="ai-part-bot" d="M2.5 16.4 12 21.4l9.5-5" />
  </svg>
);

export const AnimTrashSweepIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    className="ag-anim-icon"
    data-anim-icon="trash-sweep"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.85"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <g className="ai-part-lid">
      <path d="M3.5 6.5h17" />
      <path d="M9 6.5V4.4a1.2 1.2 0 0 1 1.2-1.2h3.6a1.2 1.2 0 0 1 1.2 1.2v2.1" />
    </g>
    <g className="ai-part-bin">
      <path d="M6.2 6.5 7.2 19a2 2 0 0 0 2 1.8h5.6a2 2 0 0 0 2-1.8l1-12.5" />
      <path d="M10.2 11v5.5M13.8 11v5.5" />
    </g>
  </svg>
);

export const AnimCopyCheckIcon: React.FC<{ copied?: boolean; size?: number }> = ({ copied = false, size = 12 }) => (
  <svg
    className="ag-anim-icon ag-icon-copy-check"
    data-anim-icon="copy-check"
    data-icon-state={copied ? 'check' : 'copy'}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {copied ? (
      <path className="ai-part-check" d="M4.5 12.8 9.6 18 19.5 6.8" />
    ) : (
      <>
        <rect className="ai-part-copy-back" x="9" y="9" width="11" height="11" rx="2" />
        <path className="ai-part-copy-front" d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5" />
      </>
    )}
  </svg>
);

export const AnimMoreDotsIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    className="ag-anim-icon"
    data-anim-icon="more-horizontal"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
  >
    <circle className="ai-part-d1" cx="5.5" cy="12" r="1.75" />
    <circle className="ai-part-d2" cx="12" cy="12" r="1.75" />
    <circle className="ai-part-d3" cx="18.5" cy="12" r="1.75" />
  </svg>
);

export const AnimSlidersIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    className="ag-anim-icon"
    data-anim-icon="sliders-tune"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M4 6.5h16M4 12h16M4 17.5h16" />
    <circle className="ai-part-k1" cx="9" cy="6.5" r="2.1" fill="var(--bg)" />
    <circle className="ai-part-k2" cx="15" cy="12" r="2.1" fill="var(--bg)" />
    <circle className="ai-part-k3" cx="10" cy="17.5" r="2.1" fill="var(--bg)" />
  </svg>
);
