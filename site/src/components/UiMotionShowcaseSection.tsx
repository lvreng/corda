import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Award, Layers, Pause, Play, Send, Sparkles, Waves } from 'lucide-react';
import type { Lang } from '../data/content';
import {
  useDocumentVisible,
  useInView,
  useReducedMotion,
  useReveal,
  useRovingTabKeys,
} from '../utils/hooks';

interface UiMotionShowcaseSectionProps {
  lang: Lang;
  modalOpen: boolean;
}

type DemoThemeId = 'crystal' | 'alabaster' | 'obsidian' | 'charcoal';

const DEMO_THEMES: Array<{
  id: DemoThemeId;
  labelZh: string;
  labelEn: string;
  swatch: string;
  mode: 'light' | 'dark';
}> = [
  {
    id: 'crystal',
    labelZh: '晶曜浅色',
    labelEn: 'Daylight Crystal',
    swatch: 'linear-gradient(135deg, #e8eef6 48%, #2563eb 100%)',
    mode: 'light',
  },
  {
    id: 'alabaster',
    labelZh: '暖雪花石',
    labelEn: 'Warm Alabaster',
    swatch: 'linear-gradient(135deg, #ebe6dc 48%, #c25934 100%)',
    mode: 'light',
  },
  {
    id: 'obsidian',
    labelZh: '曜黑深色',
    labelEn: 'Obsidian Dark',
    swatch: 'linear-gradient(135deg, #0b0d14 48%, #669df6 100%)',
    mode: 'dark',
  },
  {
    id: 'charcoal',
    labelZh: '暖炭黑',
    labelEn: 'Warm Charcoal',
    swatch: 'linear-gradient(135deg, #161513 48%, #d97757 100%)',
    mode: 'dark',
  },
];

/**
 * Interactive 1D shallow-water physics fluid vial (16 coupled wave nodes).
 * Runs smoothly on requestAnimationFrame when visible, auto-pauses off-screen / hidden tab / reduced motion.
 */
const InteractiveContextVial: React.FC<{
  fillPct: number;
  impulseSeq: number;
  running: boolean;
  dark: boolean;
}> = ({ fillPct, impulseSeq, running, dark }) => {
  const pathRef = useRef<SVGPathElement | null>(null);
  const colsRef = useRef(Array.from({ length: 16 }, () => ({ h: 0, v: 0 })));
  const fillRef = useRef(fillPct);
  const targetFillRef = useRef(fillPct);
  targetFillRef.current = fillPct;

  useEffect(() => {
    const cols = colsRef.current;
    for (let i = 0; i < cols.length; i++) {
      cols[i].v += (Math.sin(i * 0.9 + impulseSeq) * 2.8 + (i % 2 === 0 ? 1.4 : -1.1));
    }
  }, [impulseSeq]);

  useEffect(() => {
    const drawStatic = () => {
      const yBase = 104 - (fillRef.current / 100) * 84;
      const d = `M 0 ${yBase.toFixed(1)} L 88 ${yBase.toFixed(1)} L 88 112 L 0 112 Z`;
      if (pathRef.current) pathRef.current.setAttribute('d', d);
    };
    if (!running) {
      fillRef.current = targetFillRef.current;
      drawStatic();
      return;
    }

    let raf = 0;
    const step = () => {
      fillRef.current += (targetFillRef.current - fillRef.current) * 0.08;
      const cols = colsRef.current;
      const k = 0.045;
      const damp = 0.94;
      for (let i = 0; i < cols.length; i++) {
        cols[i].v += -k * cols[i].h;
        cols[i].v *= damp;
        cols[i].h += cols[i].v;
      }
      // Shallow-water neighbor coupling
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < cols.length; i++) {
          if (i > 0) cols[i - 1].v += 0.14 * (cols[i].h - cols[i - 1].h);
          if (i < cols.length - 1) cols[i + 1].v += 0.14 * (cols[i].h - cols[i + 1].h);
        }
      }
      const yBase = 104 - (fillRef.current / 100) * 84;
      const dx = 88 / (cols.length - 1);
      let d = `M 0 ${(yBase + cols[0].h).toFixed(1)}`;
      for (let i = 1; i < cols.length; i++) {
        const x = i * dx;
        const y = Math.max(10, Math.min(108, yBase + cols[i].h));
        d += ` L ${x.toFixed(1)} ${y.toFixed(1)}`;
      }
      d += ' L 88 112 L 0 112 Z';
      if (pathRef.current) pathRef.current.setAttribute('d', d);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  const liquidColor =
    fillPct > 75 ? '#ef6461' : fillPct > 52 ? '#e0901a' : dark ? '#669df6' : '#2563eb';

  return (
    <svg viewBox="0 0 88 112" className="ui-vial-svg" aria-hidden="true">
      <defs>
        <clipPath id="corda-demo-vial-clip">
          <rect x="6" y="6" width="76" height="100" rx="20" />
        </clipPath>
        <linearGradient id="corda-demo-liquid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={liquidColor} stopOpacity="0.92" />
          <stop offset="100%" stopColor={liquidColor} stopOpacity="0.48" />
        </linearGradient>
      </defs>
      <rect
        x="6"
        y="6"
        width="76"
        height="100"
        rx="20"
        fill={dark ? 'rgba(255,255,255,0.04)' : 'rgba(21,23,30,0.04)'}
        stroke={dark ? 'rgba(255,255,255,0.22)' : 'rgba(21,23,30,0.16)'}
        strokeWidth="1.5"
      />
      <g clipPath="url(#corda-demo-vial-clip)">
        <path ref={pathRef} d="M 0 64 L 88 64 L 88 112 L 0 112 Z" fill="url(#corda-demo-liquid)" />
      </g>
      {/* Specular glass highlight */}
      <path d="M 18 18 L 18 86" stroke="rgba(255,255,255,0.48)" strokeWidth="2.5" strokeLinecap="round" />
      <text
        x="44"
        y="62"
        textAnchor="middle"
        fontSize="16"
        fontWeight="750"
        fill={dark ? '#ffffff' : '#0f172a'}
        fontFamily="ui-monospace, monospace"
      >
        {fillPct}%
      </text>
    </svg>
  );
};

export const UiMotionShowcaseSection: React.FC<UiMotionShowcaseSectionProps> = ({
  lang,
  modalOpen,
}) => {
  const [revealRef, revealed] = useReveal(0.14);
  const [inViewRef, inView] = useInView(0.16);
  const docVisible = useDocumentVisible();
  const reducedMotion = useReducedMotion();

  const [themeIdx, setThemeIdx] = useState(2); // start on Obsidian Dark so prism & aurora glow pop immediately
  const [paused, setPaused] = useState(false);
  const [vialFill, setVialFill] = useState(46);
  const [vialPulse, setVialPulse] = useState(1);
  const [causticSeq, setCausticSeq] = useState(0);
  const [rippleSeq, setRippleSeq] = useState(0);
  const [pointerPct, setPointerPct] = useState({ x: 64, y: 34 });

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const handleTabKey = useRovingTabKeys(DEMO_THEMES.length, themeIdx, setThemeIdx, tabRefs);

  const setSectionRef = useCallback(
    (node: HTMLElement | null) => {
      revealRef.current = node;
      inViewRef.current = node;
    },
    [revealRef, inViewRef]
  );

  const theme = DEMO_THEMES[themeIdx] || DEMO_THEMES[0];
  const running = !paused && !reducedMotion && inView && docVisible && !modalOpen;

  const fireOpticalPulse = () => {
    setCausticSeq((n) => n + 1);
    setRippleSeq((n) => n + 1);
  };

  return (
    <section
      id="motion-lab"
      ref={setSectionRef}
      className={`sec ${revealed ? 'is-in' : ''}`}
      aria-labelledby="motion-lab-heading"
    >
      <div className="wrap">
        <div className="sec-head">
          <p className="kicker rv" style={{ '--i': 0 } as React.CSSProperties}>
            <i aria-hidden="true" />
            {lang === 'zh' ? 'OBSIDIAN PRISM MOTION LAB · 光学交互与 UI 特效实验室' : 'OBSIDIAN PRISM MOTION LAB'}
          </p>
          <h2 id="motion-lab-heading" className="rv" style={{ '--i': 1 } as React.CSSProperties}>
            {lang === 'zh' ? (
              <>
                高密度信息界面，
                <br />
                <span className="muted">同样拥有物理级光学手感。</span>
              </>
            ) : (
              <>
                Dense technical telemetry.
                <br />
                <span className="muted">Crafted with tactile optical physics.</span>
              </>
            )}
          </h2>
          <p className="sec-lede rv" style={{ '--i': 2 } as React.CSSProperties}>
            {lang === 'zh'
              ? '亲自上手体验 Corda 桌面端内置的四大标志性 UI 特效：四套深浅棱镜主题实时切换、光标追光毛玻璃卡片与焦散扫光、浅水波流体上下文瓶，以及双环配额与多代理微动效（全部为示例数据）。'
              : 'Interact live with Corda’s native desktop optical engine: 4-theme porcelain/obsidian morphing, pointer-tracking prism rims with caustic sweeps, a shallow-water physics context vial, and live dual-ring telemetry (illustrative data).'}
          </p>
        </div>

        {/* Interactive Lab Stage */}
        <div
          className={`ui-lab-stage is-theme-${theme.id} rv`}
          style={{ '--i': 3 } as React.CSSProperties}
        >
          {/* Ambient Bottom Horizon Glow */}
          <div className={`ui-lab-horizon ${running ? 'is-alive' : ''}`} aria-hidden="true" />

          {/* Top Controls: 4-Theme Switcher + Pause Toggle */}
          <div className="ui-lab-bar">
            <div
              className="ui-theme-tabs"
              role="tablist"
              aria-label={lang === 'zh' ? '切换桌面四套深浅主题预览' : 'Switch desktop theme preview'}
            >
              {DEMO_THEMES.map((t, idx) => {
                const active = idx === themeIdx;
                return (
                  <button
                    key={t.id}
                    ref={(el) => {
                      tabRefs.current[idx] = el;
                    }}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    className={`ui-theme-pill ${active ? 'is-active' : ''}`}
                    onClick={() => setThemeIdx(idx)}
                    onKeyDown={(e) => handleTabKey(e, idx)}
                  >
                    <span className="ui-theme-swatch" style={{ background: t.swatch }} aria-hidden="true" />
                    <span>{lang === 'zh' ? t.labelZh : t.labelEn}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="ui-lab-pause"
              onClick={() => setPaused((p) => !p)}
            >
              {paused || reducedMotion ? <Play size={11.5} fill="currentColor" /> : <Pause size={11.5} />}
              <span>{paused || reducedMotion ? (lang === 'zh' ? '恢复动效' : 'Play FX') : lang === 'zh' ? '暂停动效' : 'Pause FX'}</span>
            </button>
          </div>

          {/* 3 Interactive Optical Demo Cards */}
          <div className="ui-lab-grid">
            {/* Demo 1: Pointer-Tracking Prism Rim + Caustic Sweep + Liftoff Shockwave */}
            <div
              className="ui-fx-card ui-prism-card"
              style={
                {
                  '--mx': `${pointerPct.x}%`,
                  '--my': `${pointerPct.y}%`,
                } as React.CSSProperties
              }
              onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                const x = Math.round(((e.clientX - r.left) / Math.max(1, r.width)) * 100);
                const y = Math.round(((e.clientY - r.top) / Math.max(1, r.height)) * 100);
                setPointerPct({ x, y });
              }}
            >
              <div className="ui-prism-rim" aria-hidden="true" />
              {causticSeq > 0 && <div key={`c-${causticSeq}`} className="ui-caustic-beam" aria-hidden="true" />}
              {rippleSeq > 0 && <div key={`r-${rippleSeq}`} className="ui-shockwave-ring" aria-hidden="true" />}

              <div className="ui-fx-head">
                <span className="ui-fx-tag">
                  <Sparkles size={11.5} />
                  {lang === 'zh' ? '折射光边 & 焦散扫光' : 'PRISM RIM & CAUSTIC'}
                </span>
                <span className="ui-fx-badge is-pass">
                  {lang === 'zh' ? '✓ 质检 100%' : '✓ Gate 100%'}
                </span>
              </div>

              <h3 className="ui-fx-title">
                {lang === 'zh' ? '光标追光毛玻璃成品卡' : 'Pointer-Tracking Deliverable Card'}
              </h3>
              <p className="ui-fx-desc">
                {lang === 'zh'
                  ? '移动鼠标观察边缘实时彩虹棱镜折射；点击下方按钮模拟主控「发射波纹」与产物到达时的「焦散扫光」。'
                  : 'Move your cursor across the glass to track real-time spectral rim refraction, or fire a liftoff shockwave and caustic arrival sweep.'}
              </p>

              <div className="ui-fx-preview-strip">
                <span className="ui-mini-pill is-final">
                  <Award size={11} /> {lang === 'zh' ? '示例：API 架构评审报告' : 'Demo: API Architecture Report'}
                </span>
                <span className="ui-mini-pill mono">+48 / -12 Diff</span>
              </div>

              <button type="button" className="ui-fx-action-btn" onClick={fireOpticalPulse}>
                <Send size={12.5} />
                <span>{lang === 'zh' ? '触发发射波纹 & 焦散扫光' : 'Trigger Liftoff & Caustic Sweep'}</span>
              </button>
            </div>

            {/* Demo 2: Living 16-Node Shallow-Water Physics Context Vial */}
            <div className="ui-fx-card ui-vial-card">
              <div className="ui-fx-head">
                <span className="ui-fx-tag">
                  <Waves size={11.5} />
                  {lang === 'zh' ? '浅水波流体物理' : 'FLUID CONTEXT VIAL'}
                </span>
                <span className="ui-fx-mono tabular">{Math.round((vialFill / 100) * 128)}K / 128K</span>
              </div>

              <div className="ui-vial-layout">
                <InteractiveContextVial
                  fillPct={vialFill}
                  impulseSeq={vialPulse}
                  running={running}
                  dark={theme.mode === 'dark'}
                />
                <div className="ui-vial-copy">
                  <h3 className="ui-fx-title">
                    {lang === 'zh' ? '流体上下文棱镜瓶' : 'Living Context Vial'}
                  </h3>
                  <p className="ui-fx-desc">
                    {lang === 'zh'
                      ? '实时耦合弹簧波面算法映射 Token 占用；点击右侧按钮体验注入增长与 LCM 一键无损回落。'
                      : 'Coupled spring-wave surface physics reacting to context fill and LCM lossless compaction.'}
                  </p>
                  <div className="ui-vial-btns">
                    <button
                      type="button"
                      className="ui-fx-btn-ghost"
                      onClick={() => {
                        setVialFill((v) => Math.min(92, v + 18));
                        setVialPulse((p) => p + 1);
                      }}
                    >
                      {lang === 'zh' ? '+18% 新回合' : '+18% Turn'}
                    </button>
                    <button
                      type="button"
                      className="ui-fx-action-btn is-compact"
                      onClick={() => {
                        setVialFill(24);
                        setVialPulse((p) => p + 1);
                      }}
                    >
                      <Layers size={12} />
                      <span>{lang === 'zh' ? 'LCM 无损折叠' : 'LCM Fold'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Demo 3: Dual-Ring 5h/7d Quota Gauges & Live Agent Micro-Interactions */}
            <div className="ui-fx-card ui-telemetry-card">
              <div className="ui-fx-head">
                <span className="ui-fx-tag">
                  {lang === 'zh' ? '双环配额 & 状态微动效' : 'DUAL RINGS & MICRO-FX'}
                </span>
                <span className="ui-fx-mono">{lang === 'zh' ? '示例仪表' : 'Demo Gauges'}</span>
              </div>

              <div className="ui-rings-row">
                {[
                  { label: 'AGY · Pro', p5: 92, p7: 78, c1: '#5b95ff', c2: '#e0901a' },
                  { label: 'Codex', p5: 84, p7: 66, c1: '#34c3a9', c2: '#a288ff' },
                ].map((g) => {
                  const r1 = 24;
                  const r2 = 17;
                  const c1Len = 2 * Math.PI * r1;
                  const c2Len = 2 * Math.PI * r2;
                  return (
                    <div key={g.label} className="ui-dual-ring-box">
                      <svg viewBox="0 0 64 64" className="ui-dual-ring-svg" aria-hidden="true">
                        <circle cx="32" cy="32" r={r1} fill="none" stroke="currentColor" strokeOpacity="0.14" strokeWidth="4" />
                        <circle
                          cx="32"
                          cy="32"
                          r={r1}
                          fill="none"
                          stroke={g.c1}
                          strokeWidth="4"
                          strokeLinecap="round"
                          strokeDasharray={`${(c1Len * g.p5) / 100} ${c1Len}`}
                          transform="rotate(-90 32 32)"
                        />
                        <circle cx="32" cy="32" r={r2} fill="none" stroke="currentColor" strokeOpacity="0.12" strokeWidth="3.5" />
                        <circle
                          cx="32"
                          cy="32"
                          r={r2}
                          fill="none"
                          stroke={g.c2}
                          strokeWidth="3.5"
                          strokeLinecap="round"
                          strokeDasharray={`${(c2Len * g.p7) / 100} ${c2Len}`}
                          transform="rotate(-90 32 32)"
                        />
                        <text x="32" y="35" textAnchor="middle" fontSize="11" fontWeight="750" fill="currentColor">
                          {g.p5}%
                        </text>
                      </svg>
                      <div className="ui-ring-meta">
                        <strong>{g.label}</strong>
                        <span className="tabular">5h {g.p5}% · 7d {g.p7}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="ui-micro-strip">
                <div className="ui-micro-chip">
                  <span className={`ui-orbit-spinner ${running ? 'is-spin' : ''}`} aria-hidden="true" />
                  <span>{lang === 'zh' ? '子代理轨道环' : 'Sub-Agent Orbit'}</span>
                </div>
                <div className="ui-micro-chip">
                  <span className={`ui-eq-bars ${running ? 'is-spin' : ''}`} aria-hidden="true">
                    <i /><i /><i />
                  </span>
                  <span>{lang === 'zh' ? '思考流光脉冲' : 'Thinking Pulse'}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
