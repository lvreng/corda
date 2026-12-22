// Obsidian Prism 1:1 Interactive Physics Effort Slider Bar
// Ported faithfully from obsidian-prism/vendor/effort-slider/upstream-client.js:
// - Continuous braking-distance physics stepper (v^2 / (2 * decel))
// - 1/3 travel hysteresis detent
// - 22 deterministic golden-ratio starfield particles (compositor-only CSS)
// - Claude Ultracode 6-row value-noise pixel dither canvas (light & dark LUT)
// - Effort label bloom & glow flash (ces-glow-flash / ces-text-bloom / ces-claude-rise)

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { isPausedOrOff } from '../motion/springEngine';
import type { ModelBrand } from './PrismIcons';

export interface EffortLevelOption {
  key: string;
  label: string;
  modelName: string;
}

interface EffortSliderBarProps {
  title?: string;
  brand: ModelBrand;
  levels: EffortLevelOption[];
  activeKey: string;
  mode: 'light' | 'dark';
  onSelect: (opt: EffortLevelOption) => void;
}

const GOLDEN_RATIO = 0.6180339887498949;
const PARTICLE_COUNT = 22;
const SLOTS = [10, 21, 1, 8, 19, 6, 17, 4, 15, 2, 13, 20, 0, 11, 18, 9, 16, 7, 14, 5, 12, 3];

function starHash01(index: number, salt: number): number {
  const value = ((index + 1) * (salt || 1) * 2654435761) % 4294967296;
  return ((value >>> 8) % 1000) / 1000;
}

function hash01(a: number, b: number, c: number): number {
  let h = (a | 0) * 374761393 + (b | 0) * 668265263 + (c | 0) * 1274126177;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return ((h >>> 0) % 100000) / 100000;
}

function clamp01(v: number): number {
  return !Number.isFinite(v) || v <= 0 ? 0 : v >= 1 ? 1 : v;
}

const PARTICLES = (() => {
  const out = Array.from({ length: PARTICLE_COUNT }, (_, i) => ({
    id: i,
    y: 0,
    phase: ((i + 1) * GOLDEN_RATIO) % 1,
    brightness: Math.round((0.5 + 0.5 * starHash01(i, 61)) * 1000) / 1000,
    dur: 1.5 * (0.92 + 0.16 * starHash01(i, 29)),
  }));
  const byPhase = out.map((_, i) => i).sort((a, b) => out[a].phase - out[b].phase);
  for (let r = 0; r < PARTICLE_COUNT; r++) {
    out[byPhase[r]].y = Math.round((8 + (SLOTS[r] / (PARTICLE_COUNT - 1)) * 84) * 100) / 100;
  }
  return out;
})();

function detentTargetIndex(currentIndex: number, ptrPct: number, count: number): number {
  if (count <= 1) return 0;
  const p = clamp01(ptrPct);
  const step = 1 / (count - 1);
  let idx = Math.max(0, Math.min(count - 1, currentIndex));
  if (p >= idx * step) {
    while (idx < count - 1 && p >= (idx + 1 / 3) * step - 1e-9) idx += 1;
  } else {
    while (idx > 0 && p <= (idx - 1 / 3) * step + 1e-9) idx -= 1;
  }
  return idx;
}

export const EffortSliderBar: React.FC<EffortSliderBarProps> = ({
  brand,
  title = '推理强度',
  levels,
  activeKey,
  mode,
  onSelect,
}) => {
  const [preview, setPreview] = useState<number | null>(null);
  const activeIdx = preview !== null && preview < levels.length
    ? preview : Math.max(0, levels.findIndex((l) => l.key === activeKey));
  const count = levels.length;
  const targetPct = count > 1 ? activeIdx / (count - 1) : 1;

  const trackRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const claudeCanvasRef = useRef<HTMLCanvasElement>(null);
  const [displayPct, setDisplayPct] = useState(targetPct);
  const [dragging, setDragging] = useState(false);
  const [glowTick, setGlowTick] = useState(0);
  const physRef = useRef({ x: targetPct, v: 0, target: targetPct });
  const lastIdxRef = useRef(activeIdx);

  const isClaude = brand === 'claude';
  const isGpt = brand === 'openai';
  const energy = count <= 1 ? 0.65 : clamp01(displayPct);
  const isMax = count > 1 && activeIdx === count - 1;

  useEffect(() => {
    physRef.current.target = targetPct;
    if (lastIdxRef.current !== activeIdx) {
      lastIdxRef.current = activeIdx;
      setGlowTick((t) => t + 1);
    }
    if (isPausedOrOff()) {
      physRef.current.x = targetPct;
      physRef.current.v = 0;
      setDisplayPct(targetPct);
      return;
    }

    let raf = 0;
    let lastTs = 0;
    const step = (ts: number) => {
      raf = 0;
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
      lastTs = ts;
      const st = physRef.current;
      const diff = st.target - st.x;
      const dist = Math.abs(diff);
      if (dist <= 0.002 && Math.abs(st.v) <= 0.04) {
        st.x = st.target;
        st.v = 0;
        setDisplayPct(st.x);
        return;
      }
      const dir = diff >= 0 ? 1 : -1;
      const accel = 240;
      const decel = 165;
      const maxSpeed = 16;
      const a = st.v * dir >= 0 && (st.v * st.v) / (2 * decel) >= dist ? -dir * decel : dir * accel;
      const nv = Math.max(-maxSpeed, Math.min(maxSpeed, st.v + a * dt));
      const nx = st.x + nv * dt;
      if ((st.target - st.x) * (st.target - nx) <= 0) {
        st.x = st.target;
        st.v = 0;
        setDisplayPct(st.x);
        return;
      }
      st.v = nv;
      st.x = clamp01(nx);
      setDisplayPct(st.x);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
  }, [targetPct, activeIdx]);

  // Claude Ultracode 6-row pixel dither canvas (only runs while mounted in open menu)
  useEffect(() => {
    if (!isClaude) return;
    const cv = claudeCanvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d', { alpha: true });
    if (!ctx) return;

    let raf = 0;
    let destroyed = false;
    const dark = mode === 'dark';

    const renderDither = (now: number) => {
      raf = 0;
      if (destroyed) return;
      const rect = cv.parentElement?.getBoundingClientRect();
      const w = Math.max(28, Math.round((rect?.width || 220) * Math.max(0.14, displayPct)));
      const h = 28;
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
      }
      ctx.clearRect(0, 0, w, h);
      const tSec = now / 1000;
      const cell = h / 6;
      const cols = Math.ceil(w / cell);

      const grad = ctx.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, dark ? 'rgba(112,78,162,0.12)' : 'rgba(142,118,192,0.18)');
      grad.addColorStop(1, dark ? 'rgba(139,92,246,0.72)' : 'rgba(124,58,237,0.78)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      for (let col = 0; col < cols; col++) {
        const x = col * cell;
        const u = clamp01(x / Math.max(1, w));
        for (let row = 0; row < 6; row++) {
          const base = (0.35 + 0.65 * u) * (0.28 + 0.72 * hash01(col, row, 7));
          if (base < 0.14) continue;
          const phase = (u * 3 + tSec * 0.85 + hash01(col, row, 17)) % 1;
          const glint = Math.pow(1 - phase, 3.2);
          ctx.globalAlpha = Math.min(0.92, base * 0.65 + glint * 0.45);
          ctx.fillStyle = glint > 0.35 ? (dark ? '#EDE9FE' : '#FAF5FF') : dark ? '#C4B5FD' : '#A78BFA';
          ctx.fillRect(x + 0.6, row * cell + 0.6, cell * 0.72, cell * 0.72);
        }
      }
      ctx.globalAlpha = 1;
      if (!isPausedOrOff()) {
        raf = requestAnimationFrame(renderDither);
      }
    };

    raf = requestAnimationFrame(renderDither);
    return () => {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
    };
  }, [isClaude, mode, displayPct]);

  const fillBg = useMemo(() => {
    if (isClaude) return 'linear-gradient(90deg, rgba(142,118,192,0.28) 0%, #8B5CF6 100%)';
    if (isGpt) return 'linear-gradient(90deg, #0F766E 0%, #14B8A6 58%, #2DD4BF 100%)';
    return 'linear-gradient(90deg, #2563EB 0%, #6366F1 55%, #9333EA 100%)';
  }, [isClaude, isGpt]);

  const handlePointer = (clientX: number, immediate: boolean) => {
    const tr = trackRef.current;
    if (!tr || count <= 1) return activeIdx;
    const r = tr.getBoundingClientRect();
    const pad = 14;
    const usable = Math.max(1, r.width - pad * 2);
    const pct = clamp01((clientX - r.left - pad) / usable);
    const nextIdx = immediate
      ? Math.round(pct * (count - 1))
      : detentTargetIndex(activeIdx, pct, count);
    setPreview(nextIdx);
    return nextIdx;
  };

  const fillCss = `calc(14px + (100% - 28px) * ${displayPct.toFixed(4)})`;
  const activeLabel = levels[activeIdx]?.label || 'Auto';

  return (
    <div
      className="ces-ag-effort-row"
      data-brand={isGpt ? 'gpt' : isClaude ? 'claude' : 'gemini'}
      data-ces-max={isMax ? 'true' : 'false'}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="ces-ag-effort-head">
        <span className="ces-ag-effort-title">{title}</span>
        <span
          key={glowTick}
          className={`ces-ag-effort-value ${glowTick > 0 ? 'is-glowing ces-text-rise' : ''}`}
          style={{
            color: isGpt ? '#14B8A6' : isClaude ? '#8B5CF6' : isMax ? '#7C3AED' : 'var(--primary)',
          }}
        >
          {activeLabel}
        </span>
      </div>

      <div
        ref={rootRef}
        className="ces-root"
        data-theme={isClaude ? 'claude' : 'default'}
        data-brand={isGpt ? 'gpt' : isClaude ? 'claude' : 'gemini'}
        data-energy={energy > 0.08 ? '1' : '0'}
        data-ces-dragging={dragging ? '1' : '0'}
        style={
          {
            '--ces-fill': fillCss,
            '--ces-fill-bg': fillBg,
            '--ces-energy': energy.toFixed(3),
            '--ces-star-opacity': energy > 0.15 ? (0.55 + 0.45 * energy).toFixed(3) : '0',
          } as React.CSSProperties
        }
      >
        <div
          ref={trackRef}
          className="ces-track"
          role="slider"
          aria-label={title}
          style={{ touchAction: 'none' }}
          aria-valuemin={0}
          aria-valuemax={Math.max(0, count - 1)}
          aria-valuenow={activeIdx}
          aria-valuetext={activeLabel}
          tabIndex={0}
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            setDragging(true);
            handlePointer(e.clientX, true);
          }}
          onPointerMove={(e) => {
            if (!dragging) return;
            handlePointer(e.clientX, false);
          }}
          onPointerUp={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const chosen = levels[preview ?? handlePointer(e.clientX, true)];
            setPreview(null);
            setDragging(false);
            if (chosen && chosen.key !== activeKey) onSelect(chosen);
            try {
              (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
            } catch {
              // ignore
            }
          }}
          onLostPointerCapture={() => { setDragging(false); setPreview(null); }}
          onKeyDown={(e) => {
            if (e.key === 'Home' || e.key === 'End') {
              e.preventDefault();
              onSelect(levels[e.key === 'Home' ? 0 : count - 1]);
            } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
              e.preventDefault();
              const next = levels[Math.min(count - 1, activeIdx + 1)];
              if (next) onSelect(next);
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
              e.preventDefault();
              const next = levels[Math.max(0, activeIdx - 1)];
              if (next) onSelect(next);
            }
          }}
        >
          <div className="ces-fill" />
          <div className="ces-energy">
            <div className="ces-energy__sweep" />
          </div>

          {/* 22 Deterministic Golden-Ratio Starfield Particles (GPU Compositor Only) */}
          {!isClaude && (
            <div className="ces-stars" aria-hidden="true">
              {PARTICLES.map((p) => (
                <span
                  key={p.id}
                  className="ces-star"
                  style={{
                    top: `${p.y}%`,
                    animationDuration: `${p.dur.toFixed(2)}s`,
                    animationDelay: `${(-p.phase * p.dur).toFixed(2)}s`,
                  }}
                >
                  <span
                    className="ces-star__dot"
                    style={{ '--ces-b': p.brightness } as React.CSSProperties}
                  />
                </span>
              ))}
            </div>
          )}

          {/* Claude Ultracode 6-row pixel dither canvas */}
          {isClaude && <canvas ref={claudeCanvasRef} className="ces-claude-canvas" aria-hidden="true" />}

          {/* Detent Tick Marks */}
          <div className="ces-ticks" aria-hidden="true">
            {levels.map((lv, idx) => {
              const pct = count > 1 ? idx / (count - 1) : 1;
              return (
                <span
                  key={lv.key}
                  className={`ces-tick ${idx <= activeIdx ? 'is-on' : 'is-dim'}`}
                  style={{ left: `calc(14px + (100% - 28px) * ${pct})` }}
                />
              );
            })}
          </div>

          {/* Prismatic Glass Knob */}
          <div className="ces-knob" aria-hidden="true">
            <span className="ces-knob-notch" />
          </div>
        </div>
      </div>
    </div>
  );
};
