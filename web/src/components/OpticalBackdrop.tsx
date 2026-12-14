import React, { useEffect, useRef } from 'react';
import {
  RIPPLE,
  computeHorizonOptics,
  createGlyphField,
  createWaveField,
  mountBrandHorizonGlow,
  resolveSpectrumCode,
  type AuraPointerState,
  type BrandHorizonController,
  type GlyphFieldController,
  type HorizonPhase,
  type WaveField,
} from '../motion/rippleEngine';

interface OpticalBackdropProps {
  mode: 'light' | 'dark';
  palette: 'obsidian' | 'warm';
  accent: string;
  isActive: boolean;
  ambientEnabled: boolean;
  rippleEnabled: boolean;
  horizonAuraEnabled: boolean;
  prismRimEnabled: boolean;
  paused: boolean;
  perfMode?: 'balanced' | 'performance';
  videoUrl?: string;
  videoOpacity?: number;
}

const INK_BY_THEME: Record<string, { ink: [number, number, number]; wave: [number, number, number] }> = {
  'obsidian:light': { ink: [74, 90, 118], wave: [37, 99, 235] },
  'warm:light': { ink: [110, 92, 74], wave: [194, 89, 52] },
  'obsidian:dark': { ink: [148, 156, 178], wave: [216, 226, 248] },
  'warm:dark': { ink: [176, 166, 152], wave: [244, 212, 186] },
};

export const OpticalBackdrop: React.FC<OpticalBackdropProps> = ({
  mode,
  palette,
  accent,
  isActive,
  ambientEnabled,
  rippleEnabled,
  horizonAuraEnabled,
  prismRimEnabled,
  paused,
  perfMode = 'balanced',
  videoUrl = '',
  videoOpacity = 0.86,
}) => {
  const rippleCanvasRef = useRef<HTMLCanvasElement>(null);
  const horizonHostRef = useRef<HTMLDivElement>(null);
  const horizonCanvasRef = useRef<HTMLCanvasElement>(null);

  // Keep reactive props in refs so WebGL2 contexts stay alive across theme/active flips without recreating shaders!
  const propsRef = useRef({
    mode,
    palette,
    accent,
    isActive,
    ambientEnabled,
    rippleEnabled,
    horizonAuraEnabled,
    paused,
    perfMode,
  });
  propsRef.current = {
    mode,
    palette,
    accent,
    isActive,
    ambientEnabled,
    rippleEnabled,
    horizonAuraEnabled,
    paused,
    perfMode,
  };

  // Global lightweight pointer-tracking Prism Rim Mirror on .prism-rim-card surfaces
  useEffect(() => {
    if (!prismRimEnabled) {
      document.documentElement.setAttribute('data-prism-rim', 'off');
      return;
    }
    document.documentElement.removeAttribute('data-prism-rim');
    let raf = 0;
    let lastX = 0;
    let lastY = 0;
    let lastTarget: HTMLElement | null = null;

    const onMove = (e: PointerEvent) => {
      const target = (e.target as HTMLElement | null)?.closest?.('.prism-rim-card') as HTMLElement | null;
      if (!target) return;
      lastX = e.clientX;
      lastY = e.clientY;
      lastTarget = target;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!lastTarget) return;
        const r = lastTarget.getBoundingClientRect();
        lastTarget.style.setProperty('--px', `${Math.round(lastX - r.left)}px`);
        lastTarget.style.setProperty('--py', `${Math.round(lastY - r.top)}px`);
      });
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [prismRimEnabled]);

  // 1:1 Obsidian Prism Dual WebGL2/2D Engine:
  // (A) Dense 7x15 Micro-Glyph 2D Wave-Equation Field + 3 Nebula Lobes + Pointer Spectral Aura
  // (B) Bottom Brand Horizon Glow (HORIZON_FRAGMENT_SHADER + Halftone Dot Matrix + Conv-Aura State Machine)
  useEffect(() => {
    const rippleCv = rippleCanvasRef.current;
    const horizonCv = horizonCanvasRef.current;
    const horizonHost = horizonHostRef.current;
    if (!rippleCv || !horizonCv || !horizonHost) return;

    let destroyed = false;
    let rafId = 0;

    // --- Setup Wave & Glyph Field ---
    let cssW = Math.max(320, window.innerWidth);
    let cssH = Math.max(240, window.innerHeight);
    let cols = Math.max(8, Math.ceil(cssW / RIPPLE.cellWidth));
    let rows = Math.max(8, Math.ceil(cssH / RIPPLE.cellHeight));
    let rippleDpr = Math.min(1.5, window.devicePixelRatio || 1);
    rippleCv.width = Math.max(1, Math.round(cols * RIPPLE.cellWidth * rippleDpr));
    rippleCv.height = Math.max(1, Math.round(rows * RIPPLE.cellHeight * rippleDpr));

    let waves: WaveField = createWaveField(cols, rows);
    const field: GlyphFieldController = createGlyphField(rippleCv, cols, rows, waves);
    if (field.mode === '2d') {
      rippleDpr = 1;
      rippleCv.width = cols * RIPPLE.cellWidth;
      rippleCv.height = rows * RIPPLE.cellHeight;
      field.invalidate();
    }

    // --- Setup Bottom Brand Horizon Glow ---
    const horizon: BrandHorizonController = mountBrandHorizonGlow(horizonCv);
    let hPhase: HorizonPhase = propsRef.current.isActive ? 'running' : 'idle';
    let hPhaseAt = performance.now();
    let prevIsActive = propsRef.current.isActive;

    const syncHorizonBounds = () => {
      const stageEl =
        document.querySelector<HTMLElement>('.center-stage') ||
        document.querySelector<HTMLElement>('.board-container') ||
        document.querySelector<HTMLElement>('.studio-container');
      const rect = stageEl?.getBoundingClientRect();
      const left = rect && rect.width > 200 ? Math.max(0, Math.round(rect.left)) : 0;
      const width = rect && rect.width > 200 ? Math.round(rect.width) : window.innerWidth;
      const height = Math.max(160, Math.round(window.innerHeight * 0.36));
      horizonHost.style.left = `${left}px`;
      horizonHost.style.width = `${width}px`;
      horizonHost.style.height = `${height}px`;
      const rawDpr = window.devicePixelRatio || 1;
      const targetDpr =
        horizon.mode === 'webgl2'
          ? propsRef.current.perfMode === 'performance'
            ? Math.min(0.65, rawDpr * 0.55)
            : Math.min(1.15, rawDpr * 0.72)
          : 0.52;
      horizon.resize(width, height, targetDpr);
    };
    syncHorizonBounds();

    // Pointer Aura & Wake Skimmer state
    const aura: AuraPointerState = {
      active: false,
      x: cssW * 0.5,
      y: cssH * 0.5,
      radius: 235,
      strength: 0,
    };
    let pointerInWindow = false;
    let lastPtrX = -999;
    let lastPtrY = -999;
    let lastPtrT = 0;

    let lastStepAt = performance.now();
    let lastRippleDrawAt = 0;
    let lastHorizonDrawAt = 0;
    let resizeTimer = 0;

    // Expose diagnostics cleanly on window for verification without console spam
    const isSoftwareFallback = field.mode === '2d' && horizon.mode === '2d';
    if (isSoftwareFallback) {
      document.documentElement.setAttribute('data-gpu-fallback', '1');
    } else {
      document.documentElement.removeAttribute('data-gpu-fallback');
    }
    (window as unknown as Record<string, unknown>).__prismOpticalModes = {
      ripple: field.mode,
      horizon: horizon.mode,
      softwareFallback: isSoftwareFallback,
    };

    const getPalettePack = () => {
      const p = propsRef.current;
      const dark = p.mode === 'dark';
      const colors = INK_BY_THEME[`${p.palette}:${p.mode}`] || INK_BY_THEME['obsidian:light'];
      return {
        dark,
        spectrumCode: resolveSpectrumCode(p.palette, p.accent),
        ink: colors.ink,
        wave: colors.wave,
        fontFamily: '"JetBrains Mono", ui-monospace, monospace',
        ambientIntensity: p.ambientEnabled ? 1 : 0,
        aura: aura.strength > 0.01 ? aura : null,
        nebula: true,
        alphaScale: p.perfMode === 'performance' ? 0.85 : 1,
        prismStrength: 1,
      };
    };

    const handleResize = () => {
      cssW = Math.max(320, window.innerWidth);
      cssH = Math.max(240, window.innerHeight);
      const nextCols = Math.max(8, Math.ceil(cssW / RIPPLE.cellWidth));
      const nextRows = Math.max(8, Math.ceil(cssH / RIPPLE.cellHeight));
      rippleDpr = field.mode === 'webgl2' ? Math.min(1.5, window.devicePixelRatio || 1) : 1;
      if (nextCols !== cols || nextRows !== rows) {
        cols = nextCols;
        rows = nextRows;
        waves = createWaveField(cols, rows);
        rippleCv.width = Math.max(1, Math.round(cols * RIPPLE.cellWidth * rippleDpr));
        rippleCv.height = Math.max(1, Math.round(rows * RIPPLE.cellHeight * rippleDpr));
        field.resize(cols, rows, waves);
      }
      syncHorizonBounds();
      field.invalidate();
      scheduleFrame();
    };

    const onResizeDebounced = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(handleResize, 90);
    };

    // Observe layout width shifts (sidebar collapse / telemetry toggle / tab switches)
    const shellEl = document.querySelector('.app-shell');
    const ro =
      typeof ResizeObserver !== 'undefined' && shellEl
        ? new ResizeObserver(() => {
            syncHorizonBounds();
            scheduleFrame();
          })
        : null;
    if (ro && shellEl) {
      ro.observe(shellEl);
    }

    // Also re-align horizon bounds when sidebar, telemetry rail, or tab view mutates
    const mo = shellEl
      ? new MutationObserver(() => {
          requestAnimationFrame(() => {
            syncHorizonBounds();
            scheduleFrame();
          });
          window.setTimeout(() => {
            syncHorizonBounds();
            scheduleFrame();
          }, 300);
        })
      : null;
    if (mo && shellEl) {
      mo.observe(shellEl, { attributes: true, attributeFilter: ['class'], childList: true });
    }

    const isMotionAllowed = () => {
      const html = document.documentElement;
      const motionOff = html.getAttribute('data-motion') === 'off';
      return !motionOff;
    };

    const advanceHorizonPhase = (now: number) => {
      const activeNow = propsRef.current.isActive;
      if (activeNow && !prevIsActive) {
        hPhase = 'start';
        hPhaseAt = now;
        field.triggerTideSwell();
      } else if (!activeNow && prevIsActive) {
        hPhase = 'complete';
        hPhaseAt = now;
      }
      prevIsActive = activeNow;

      const elapsed = now - hPhaseAt;
      if (hPhase === 'start' && elapsed >= 1150) {
        hPhase = activeNow ? 'running' : 'idle';
        hPhaseAt = now;
      } else if (hPhase === 'complete' && elapsed >= 1400) {
        hPhase = 'idle';
        hPhaseAt = now;
      } else if (hPhase === 'error-halted' && elapsed >= 900) {
        hPhase = 'idle';
        hPhaseAt = now;
      }
    };

    const drawSingleStatic = (now: number) => {
      const p = propsRef.current;
      const pal = getPalettePack();
      if (p.ambientEnabled && p.rippleEnabled) {
        field.draw(now, pal, true);
      } else if (field.mode === '2d') {
        rippleCv.getContext('2d')?.clearRect(0, 0, rippleCv.width, rippleCv.height);
      }
      if (p.ambientEnabled && p.horizonAuraEnabled) {
        const opt = computeHorizonOptics('idle', now, now, pal.dark, false);
        horizon.draw(now, pal.dark, opt, pal.spectrumCode, 1, true);
      } else {
        horizon.clear();
      }
    };

    const tick = (now: number) => {
      rafId = 0;
      if (destroyed) return;
      const p = propsRef.current;
      const flowing = isMotionAllowed();

      const dtSec = Math.min(0.05, Math.max(0.001, (now - lastStepAt) / 1000));
      lastStepAt = now;

      // Smooth pointer aura fade in/out
      const targetAura = pointerInWindow && flowing ? 1 : 0;
      const ptrAge = now - lastPtrT;
      const wantStrength = targetAura > 0 && ptrAge < 2200 ? 1 : 0;
      aura.strength += (wantStrength - aura.strength) * Math.min(1, dtSec * (wantStrength > aura.strength ? 10 : 3.2));
      if (aura.strength < 0.008) {
        aura.strength = 0;
        aura.active = false;
      } else {
        aura.active = true;
      }

      if (!flowing) {
        drawSingleStatic(now);
        return; // True 0fps sleep while blurred/hidden/paused!
      }

      const pal = getPalettePack();
      const isPerf = p.perfMode === 'performance';

      // 1. Advance 2D Wave PDE & Render Dense Micro-Glyph Field
      if (p.ambientEnabled && p.rippleEnabled) {
        if (waves.active()) {
          waves.advance(dtSec, isPerf ? 10 : 18);
        }
        const activeWave = field.busy() || aura.active;
        const rippleGap =
          field.mode === 'webgl2'
            ? activeWave
              ? isPerf
                ? 24
                : 15
              : isPerf
                ? 55
                : 34
            : activeWave
              ? 80
              : 180;
        if (now - lastRippleDrawAt >= rippleGap) {
          lastRippleDrawAt = now;
          field.draw(now, pal, false);
        }
      }

      // 2. Advance Conv-Aura State Machine & Render Bottom Brand Horizon Glow
      if (p.ambientEnabled && p.horizonAuraEnabled) {
        advanceHorizonPhase(now);
        const hBusy = hPhase !== 'idle';
        const horizonGap =
          horizon.mode === 'webgl2'
            ? hBusy
              ? isPerf
                ? 24
                : 16
              : isPerf
                ? 48
                : 32
            : hBusy
              ? 75
              : 130;
        if (now - lastHorizonDrawAt >= horizonGap) {
          lastHorizonDrawAt = now;
          const opt = computeHorizonOptics(hPhase, hPhaseAt, now, pal.dark, p.isActive);
          horizon.draw(now, pal.dark, opt, pal.spectrumCode, 1, false);
        }
      } else {
        horizon.clear();
      }

      if (p.ambientEnabled && (p.rippleEnabled || p.horizonAuraEnabled)) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const scheduleFrame = () => {
      if (!rafId && !destroyed) {
        lastStepAt = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    // Trigger a welcoming soft startup ripple & immediate first frame so background & bottom glow shine instantly!
    waves.disturb(Math.round(cols * 0.5), Math.round(rows * 0.78), {
      amplitudeScale: 0.95,
      radiusScale: 1.5,
      duration: 0.45,
      frequency: 5.2,
    });
    scheduleFrame();

    // Pointer listeners for continuous wake skimmer + spectral aura + click bursts
    const onPointerMove = (e: PointerEvent) => {
      if (!isMotionAllowed() || !propsRef.current.ambientEnabled || !propsRef.current.rippleEnabled) return;
      const now = performance.now();
      pointerInWindow = true;
      aura.x = e.clientX;
      aura.y = e.clientY;
      aura.active = true;
      const dx = e.clientX - lastPtrX;
      const dy = e.clientY - lastPtrY;
      const dist = Math.hypot(dx, dy);
      const dt = Math.max(8, now - lastPtrT);
      if (dist >= 14) {
        const speedNorm = Math.min(1, dist / (dt * 1.4));
        const col = e.clientX / RIPPLE.cellWidth;
        const row = e.clientY / RIPPLE.cellHeight;
        waves.skimmer(col, row, speedNorm);
        lastPtrX = e.clientX;
        lastPtrY = e.clientY;
      }
      lastPtrT = now;
      scheduleFrame();
    };

    const onPointerLeave = () => {
      pointerInWindow = false;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!isMotionAllowed() || !propsRef.current.ambientEnabled || !propsRef.current.rippleEnabled) return;
      const col = e.clientX / RIPPLE.cellWidth;
      const row = e.clientY / RIPPLE.cellHeight;
      waves.disturb(col, row, {
        amplitudeScale: 1.15,
        radiusScale: 1.15,
        duration: 0.36,
      });
      scheduleFrame();
    };

    const onLiftoffWave = (ev: Event) => {
      const d = (ev as CustomEvent<{ x?: number; y?: number }>).detail;
      const nx = typeof d?.x === 'number' ? d.x / Math.max(1, cssW) : 0.5;
      const ny = typeof d?.y === 'number' ? d.y / Math.max(1, cssH) : 0.78;
      field.triggerLiftoffBurst(nx, ny);
      hPhase = 'start';
      hPhaseAt = performance.now();
      scheduleFrame();
    };

    const onHorizonPhaseEvent = (ev: Event) => {
      const d = (ev as CustomEvent<{ phase?: HorizonPhase }>).detail;
      if (d?.phase) {
        hPhase = d.phase;
        hPhaseAt = performance.now();
        if (d.phase === 'start') field.triggerTideSwell();
        scheduleFrame();
      }
    };

    const onFocusOrVis = () => {
      syncHorizonBounds();
      field.invalidate();
      lastRippleDrawAt = 0;
      lastHorizonDrawAt = 0;
      scheduleFrame();
    };

    window.addEventListener('resize', onResizeDebounced);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('prism:liftoff-wave', onLiftoffWave);
    window.addEventListener('prism:horizon-phase', onHorizonPhaseEvent);
    window.addEventListener('prism:optical-sync', onFocusOrVis);
    window.addEventListener('focus', onFocusOrVis);
    window.addEventListener('blur', onFocusOrVis);
    document.addEventListener('visibilitychange', onFocusOrVis);

    return () => {
      destroyed = true;
      window.clearTimeout(resizeTimer);
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener('resize', onResizeDebounced);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('prism:liftoff-wave', onLiftoffWave);
      window.removeEventListener('prism:horizon-phase', onHorizonPhaseEvent);
      window.removeEventListener('prism:optical-sync', onFocusOrVis);
      window.removeEventListener('focus', onFocusOrVis);
      window.removeEventListener('blur', onFocusOrVis);
      document.removeEventListener('visibilitychange', onFocusOrVis);
      field.dispose();
      horizon.dispose();
    };
  }, []);

  // Re-trigger immediate repaint whenever theme / toggles / active state change
  useEffect(() => {
    window.dispatchEvent(new Event('prism:optical-sync'));
  }, [mode, palette, accent, isActive, ambientEnabled, rippleEnabled, horizonAuraEnabled, paused, perfMode]);

  return (
    <div className="optical-backdrop" aria-hidden="true">
      {videoUrl && ambientEnabled && !paused && (
        <video
          src={videoUrl}
          autoPlay
          loop
          muted
          playsInline
          style={{
            position: 'fixed',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            opacity: Math.max(0.15, Math.min(0.85, 1 - (videoOpacity - 0.15))),
            pointerEvents: 'none',
            zIndex: 0,
          }}
        />
      )}
      <canvas
        ref={rippleCanvasRef}
        className={`optical-ripple-canvas ${!ambientEnabled || !rippleEnabled ? 'is-off' : ''}`}
      />
      <div
        ref={horizonHostRef}
        className={`optical-horizon-host ${!ambientEnabled || !horizonAuraEnabled ? 'is-off' : ''} ${
          isActive ? 'is-active' : ''
        }`}
      >
        <canvas ref={horizonCanvasRef} className="optical-horizon-canvas" />
      </div>
    </div>
  );
};
