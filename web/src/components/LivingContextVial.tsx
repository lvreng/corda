// Obsidian Prism 1:1 Living Shallow-Water Physics Context Vial
// Faithfully ported from obsidian-prism/vial-core.js:
// 24-node 1D damped shallow-water PDE + damped gravity pendulum + rising bubbles + pointer-poke waves
// Zero-idle-CPU: sleeps at 0fps immediately when surface wave energy decays!

import React, { useEffect, useRef } from 'react';
import { isPausedOrOff } from '../motion/springEngine';

interface LivingContextVialProps {
  fillPct: number; // 0..100
  mode: 'light' | 'dark';
  pulseSeq?: number;
  size?: number;
}

const N = 24;

export const LivingContextVial: React.FC<LivingContextVialProps> = ({
  fillPct,
  mode,
  pulseSeq = 0,
  size = 20,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef({
    h: new Float32Array(N),
    v: new Float32Array(N),
    fill: Math.max(0.08, Math.min(0.96, fillPct / 100)),
    targetFill: Math.max(0.08, Math.min(0.96, fillPct / 100)),
    tilt: 0,
    tiltV: 0,
    bubbles: [
      { x: 0.34, y: 0.88, r: 0.9, spd: 0.34 },
      { x: 0.64, y: 0.62, r: 0.72, spd: 0.46 },
    ],
    wake: null as null | ((energy?: number) => void),
  });

  // Update target fill and slosh gently when fillPct or pulseSeq changes
  useEffect(() => {
    const s = stateRef.current;
    const next = Math.max(0.08, Math.min(0.96, fillPct / 100));
    if (Math.abs(next - s.targetFill) > 0.005 || pulseSeq > 0) {
      s.targetFill = next;
      const mid = Math.floor(N * 0.42);
      s.v[mid] += 0.24;
      if (mid + 1 < N) s.v[mid + 1] += 0.16;
      s.tiltV += 0.55;
      s.wake?.();
    }
  }, [fillPct, pulseSeq]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d', { alpha: true });
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = size;
    const H = size;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);

    let raf = 0;
    let lastTs = 0;
    let destroyed = false;

    const liquidPalette = (f: number) => {
      if (f >= 0.82) {
        return mode === 'light'
          ? { top: '#F59E0B', bot: '#DC2626', rim: '#FEF3C7' }
          : { top: '#FBBF24', bot: '#EF4444', rim: '#FFFBEB' };
      }
      if (f >= 0.62) {
        return mode === 'light'
          ? { top: '#8B5CF6', bot: '#2563EB', rim: '#E0E7FF' }
          : { top: '#C084FC', bot: '#669DF6', rim: '#F3E8FF' };
      }
      return mode === 'light'
        ? { top: '#38BDF8', bot: '#2563EB', rim: '#E0F2FE' }
        : { top: '#5CC6FC', bot: '#3186FF', rim: '#E0F7FF' };
    };

    const draw = () => {
      const s = stateRef.current;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const pad = 1.6;
      const vw = W - pad * 2;
      const vh = H - pad * 2;
      const r = vw * 0.46;

      // Clip to crystal capsule vial
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(pad, pad, vw, vh, r);
      ctx.clip();

      // Subtle inner cavity well
      ctx.fillStyle = mode === 'light' ? 'rgba(15, 23, 42, 0.06)' : 'rgba(255, 255, 255, 0.05)';
      ctx.fillRect(pad, pad, vw, vh);

      // Shallow-water wave liquid polygon
      const pal = liquidPalette(s.fill);
      const baseY = pad + vh * (1 - s.fill);
      const grad = ctx.createLinearGradient(0, baseY - 2, 0, pad + vh);
      grad.addColorStop(0, pal.top);
      grad.addColorStop(1, pal.bot);

      ctx.beginPath();
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1);
        const x = pad + u * vw;
        const tiltOff = (u - 0.5) * s.tilt * 6.5;
        const y = baseY + s.h[i] * 3.8 + tiltOff;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineTo(pad + vw, pad + vh + 2);
      ctx.lineTo(pad, pad + vh + 2);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Luminous surface meniscus highlight
      ctx.beginPath();
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1);
        const x = pad + u * vw;
        const tiltOff = (u - 0.5) * s.tilt * 6.5;
        const y = baseY + s.h[i] * 3.8 + tiltOff;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = pal.rim;
      ctx.lineWidth = 1.1;
      ctx.globalAlpha = mode === 'light' ? 0.85 : 0.72;
      ctx.stroke();

      // Micro rising bubbles inside liquid
      ctx.globalAlpha = 0.62;
      ctx.fillStyle = '#FFFFFF';
      for (const b of s.bubbles) {
        const by = pad + vh * b.y;
        if (by > baseY + 1.5 && by < pad + vh - 1) {
          ctx.beginPath();
          ctx.arc(pad + vw * b.x, by, b.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // Crystal glass specular tube highlight & crisp rim
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(pad, pad, vw, vh, r);
      ctx.strokeStyle = mode === 'light' ? 'rgba(15, 23, 42, 0.24)' : 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1.15;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(pad + 2.6, pad + 3.5);
      ctx.lineTo(pad + 2.6, pad + vh - 3.5);
      ctx.strokeStyle = mode === 'light' ? 'rgba(255, 255, 255, 0.78)' : 'rgba(255, 255, 255, 0.34)';
      ctx.lineWidth = 1.1;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    };

    const tick = (ts: number) => {
      raf = 0;
      if (destroyed) return;
      const dt = lastTs ? Math.min(0.032, (ts - lastTs) / 1000) : 0.016;
      lastTs = ts;

      if (isPausedOrOff()) {
        draw();
        return;
      }

      const s = stateRef.current;
      // Smooth fill interpolation
      s.fill += (s.targetFill - s.fill) * Math.min(1, dt * 8);

      // 1D damped shallow-water PDE (wave speed c=14, damping=3.2)
      const c2 = 220;
      const damp = Math.exp(-3.4 * dt);
      let energy = Math.abs(s.targetFill - s.fill) * 10;

      for (let i = 0; i < N; i++) {
        const left = i > 0 ? s.h[i - 1] : s.h[i];
        const right = i < N - 1 ? s.h[i + 1] : s.h[i];
        const lap = left + right - 2 * s.h[i];
        s.v[i] = (s.v[i] + (c2 * lap - 18 * s.h[i]) * dt) * damp;
      }
      for (let i = 0; i < N; i++) {
        s.h[i] += s.v[i] * dt;
        energy += Math.abs(s.h[i]) + Math.abs(s.v[i]) * 0.2;
      }

      // Damped gravity pendulum tilt
      const tiltAcc = -42 * s.tilt - 5.2 * s.tiltV;
      s.tiltV += tiltAcc * dt;
      s.tilt += s.tiltV * dt;
      energy += Math.abs(s.tilt) + Math.abs(s.tiltV) * 0.2;

      // Rising micro-bubbles while awake
      for (const b of s.bubbles) {
        b.y -= b.spd * dt;
        if (b.y < 1 - s.fill + 0.05) b.y = 0.94;
      }

      draw();

      // True 0fps idle sleep once settled!
      if (energy > 0.008) {
        raf = requestAnimationFrame(tick);
      } else {
        lastTs = 0;
      }
    };

    const wake = () => {
      if (destroyed) return;
      if (isPausedOrOff()) {
        draw();
        return;
      }
      if (!raf) {
        lastTs = 0;
        raf = requestAnimationFrame(tick);
      }
    };
    stateRef.current.wake = wake;
    draw();
    wake();

    return () => {
      destroyed = true;
      stateRef.current.wake = null;
      if (raf) cancelAnimationFrame(raf);
    };
  }, [mode, size]);

  const poke = (dir = 1) => {
    const s = stateRef.current;
    const idx = Math.floor(N * (dir > 0 ? 0.35 : 0.65));
    s.v[idx] += 0.42 * dir;
    if (idx + 1 < N) s.v[idx + 1] += 0.28 * dir;
    if (idx - 1 >= 0) s.v[idx - 1] += 0.28 * dir;
    s.tiltV += 0.85 * dir;
    s.wake?.();
  };

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      style={{ width: size, height: size, display: 'block', flexShrink: 0 }}
      onPointerEnter={() => poke(1)}
      onPointerDown={() => poke(-1)}
      aria-hidden="true"
    />
  );
};
