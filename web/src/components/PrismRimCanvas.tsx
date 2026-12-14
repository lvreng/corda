// Zero-StyleRecalc GPU Canvas Prism Rim (1:1 port of obsidian-prism/prism-rim-canvas.js)
// Paints pointer-following iridescent crystal rim directly on a lightweight transparent canvas
// with exact RIM_PALETTES color stops. Zero CSS variable recalc, 0fps idle sleep!

import React, { useEffect, useRef } from 'react';
import { isPausedOrOff } from '../motion/springEngine';

interface PrismRimCanvasProps {
  mode: 'light' | 'dark';
  accent: string;
  enabled: boolean;
  borderRadius?: number;
}

function getRimStops(mode: 'light' | 'dark', accent: string): Array<[number, string]> {
  if (accent === 'mono') {
    return mode === 'light'
      ? [
          [0, 'rgba(51,65,85,0.92)'],
          [0.36, 'rgba(100,116,139,0.68)'],
          [0.72, 'rgba(148,163,184,0.34)'],
          [1, 'rgba(148,163,184,0)'],
        ]
      : [
          [0, 'rgba(248,250,252,0.88)'],
          [0.34, 'rgba(203,213,225,0.62)'],
          [0.72, 'rgba(148,163,184,0.28)'],
          [1, 'rgba(148,163,184,0)'],
        ];
  }
  if (accent === 'cobalt') {
    return [
      [0, mode === 'light' ? 'rgba(37,99,235,0.95)' : 'rgba(255,255,255,0.92)'],
      [0.32, 'rgba(59,130,246,0.82)'],
      [0.65, 'rgba(56,189,248,0.52)'],
      [1, 'rgba(56,189,248,0)'],
    ];
  }
  if (accent === 'iris') {
    return [
      [0, mode === 'light' ? 'rgba(124,58,237,0.95)' : 'rgba(255,255,255,0.92)'],
      [0.32, 'rgba(139,92,246,0.82)'],
      [0.65, 'rgba(192,132,252,0.52)'],
      [1, 'rgba(192,132,252,0)'],
    ];
  }
  if (accent === 'amber') {
    return [
      [0, mode === 'light' ? 'rgba(217,119,6,0.95)' : 'rgba(255,255,255,0.92)'],
      [0.32, 'rgba(245,158,11,0.82)'],
      [0.65, 'rgba(234,88,12,0.52)'],
      [1, 'rgba(234,88,12,0)'],
    ];
  }
  // Obsidian Prism flagship 4-stop rainbow refraction
  return mode === 'light'
    ? [
        [0, 'rgba(37,99,235,0.92)'],
        [0.3, 'rgba(124,58,237,0.82)'],
        [0.62, 'rgba(234,67,53,0.72)'],
        [0.86, 'rgba(217,119,6,0.62)'],
        [1, 'rgba(217,119,6,0)'],
      ]
    : [
        [0, 'rgba(255,255,255,0.94)'],
        [0.24, 'rgba(66,133,244,0.88)'],
        [0.5, 'rgba(155,114,203,0.78)'],
        [0.75, 'rgba(234,67,53,0.68)'],
        [0.92, 'rgba(251,188,4,0.58)'],
        [1, 'rgba(251,188,4,0)'],
      ];
}

export const PrismRimCanvas: React.FC<PrismRimCanvasProps> = ({
  mode,
  accent,
  enabled,
  borderRadius = 15,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !enabled) return;
    const host = cv.parentElement;
    if (!host) return;
    const ctx = cv.getContext('2d', { alpha: true });
    if (!ctx) return;

    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let W = 0;
    let H = 0;
    let px = -9999;
    let py = -9999;
    let inside = false;
    let alpha = 0;
    let raf = 0;
    let destroyed = false;
    const stops = getRimStops(mode, accent);

    const resize = () => {
      const r = host.getBoundingClientRect();
      W = Math.max(1, Math.round(r.width + 2));
      H = Math.max(1, Math.round(r.height + 2));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    };

    const draw = () => {
      raf = 0;
      if (destroyed) return;
      const targetAlpha = inside && !isPausedOrOff() ? (mode === 'light' ? 0.74 : 0.88) : 0;
      alpha += (targetAlpha - alpha) * 0.24;
      if (Math.abs(targetAlpha - alpha) < 0.01) alpha = targetAlpha;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      if (alpha > 0.01) {
        const grad = ctx.createRadialGradient(px, py, 0, px, py, 210);
        for (const [offset, color] of stops) grad.addColorStop(offset, color);

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.65;
        ctx.beginPath();
        ctx.roundRect(0.85, 0.85, Math.max(1, W - 1.7), Math.max(1, H - 1.7), borderRadius);
        ctx.stroke();
        ctx.restore();
      }

      if (Math.abs(targetAlpha - alpha) >= 0.01) {
        raf = requestAnimationFrame(draw);
      }
    };

    const schedule = () => {
      if (!raf && !destroyed) raf = requestAnimationFrame(draw);
    };

    const onMove = (e: PointerEvent) => {
      if (isPausedOrOff()) return;
      const r = host.getBoundingClientRect();
      const pad = 36;
      const inZone =
        e.clientX >= r.left - pad &&
        e.clientX <= r.right + pad &&
        e.clientY >= r.top - pad &&
        e.clientY <= r.bottom + pad;
      if (inZone) {
        px = e.clientX - r.left + 1;
        py = e.clientY - r.top + 1;
        inside = true;
        schedule();
      } else if (inside) {
        inside = false;
        schedule();
      }
    };

    const onLeave = () => {
      if (inside) {
        inside = false;
        schedule();
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', onLeave, { passive: true });

    return () => {
      destroyed = true;
      ro.disconnect();
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [mode, accent, enabled, borderRadius]);

  if (!enabled) return null;

  return <canvas ref={canvasRef} className="ag-cs-prism-rim-cv" aria-hidden="true" />;
};
