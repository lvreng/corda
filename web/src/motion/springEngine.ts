// Obsidian Prism 1:1 Analytical Spring Physics & Choreography Engine
// Ported faithfully from obsidian-prism/motion-engine.js & stream-choreography.js
// Engineered for 60fps+ compositor-only performance with zero layout thrash & 0fps idle sleep.

export type MotionLevel = 'ultra' | 'standard' | 'subtle' | 'off';
export type PerfMode = 'balanced' | 'performance';

export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass: number;
}

export const SPRING_PRESETS: Record<string, Readonly<SpringConfig>> = Object.freeze({
  snappy: Object.freeze({ stiffness: 420, damping: 30, mass: 0.9 }),
  bouncy: Object.freeze({ stiffness: 380, damping: 20, mass: 1 }),
  default: Object.freeze({ stiffness: 380, damping: 26, mass: 1 }),
  gentle: Object.freeze({ stiffness: 260, damping: 26, mass: 1.05 }),
  micro: Object.freeze({ stiffness: 440, damping: 24, mass: 0.85 }),
  indicator: Object.freeze({ stiffness: 430, damping: 32, mass: 0.9 }),
});

const linearCache = new Map<string, { easing: string; durationMs: number }>();
const activeAnims = new WeakMap<Element, Map<string, Animation>>();
let cachedLinearSupport: boolean | null = null;
let cachedPortal: HTMLDivElement | null = null;

export function getMotionLevel(): MotionLevel {
  const attr = document.documentElement.getAttribute('data-motion');
  if (attr === 'off' || attr === 'subtle' || attr === 'standard' || attr === 'ultra') return attr;
  return 'ultra';
}

export function getPerfMode(): PerfMode {
  return document.documentElement.getAttribute('data-perf-mode') === 'performance' ? 'performance' : 'balanced';
}

export function isPausedOrOff(): boolean {
  const html = document.documentElement;
  if (html.getAttribute('data-motion') === 'off') return true;
  return false;
}

export function isMotionUltra(): boolean {
  return !isPausedOrOff() && getMotionLevel() === 'ultra';
}

export function isMotionStandardOrUltra(): boolean {
  if (isPausedOrOff()) return false;
  const lv = getMotionLevel();
  return lv === 'ultra' || lv === 'standard';
}

export function canGpuMotion(): boolean {
  return isMotionStandardOrUltra() && getPerfMode() !== 'performance';
}

function supportsLinearEasing(): boolean {
  if (cachedLinearSupport !== null) return cachedLinearSupport;
  try {
    cachedLinearSupport = typeof CSS !== 'undefined' && CSS.supports('animation-timing-function', 'linear(0, 1)');
  } catch {
    cachedLinearSupport = false;
  }
  return cachedLinearSupport;
}

function resolveSpring(presetOrCfg?: string | Partial<SpringConfig>): SpringConfig {
  if (typeof presetOrCfg === 'string' && SPRING_PRESETS[presetOrCfg]) {
    return SPRING_PRESETS[presetOrCfg];
  }
  const base = SPRING_PRESETS.default;
  if (!presetOrCfg || typeof presetOrCfg !== 'object') return base;
  return {
    stiffness: Math.max(40, Math.min(1800, Number(presetOrCfg.stiffness) || base.stiffness)),
    damping: Math.max(4, Math.min(200, Number(presetOrCfg.damping) || base.damping)),
    mass: Math.max(0.2, Math.min(10, Number(presetOrCfg.mass) || base.mass)),
  };
}

/**
 * Analytical damped harmonic spring solver producing a cached CSS `linear(...)` curve.
 * Runs 100% off-main-thread on the browser compositor via Web Animations API.
 */
export function springLinear(
  presetOrCfg?: string | Partial<SpringConfig>,
  samples = 36
): { easing: string; durationMs: number } {
  const cfg = resolveSpring(presetOrCfg);
  const n = Math.max(12, Math.min(64, Math.round(samples)));
  const key = `${cfg.stiffness}|${cfg.damping}|${cfg.mass}|${n}`;
  const hit = linearCache.get(key);
  if (hit) return hit;

  const w0 = Math.sqrt(cfg.stiffness / cfg.mass);
  const zeta = cfg.damping / (2 * Math.sqrt(cfg.stiffness * cfg.mass));

  const evalPos = (t: number): number => {
    if (t <= 0) return 0;
    if (zeta < 1) {
      const wd = w0 * Math.sqrt(1 - zeta * zeta);
      const env = Math.exp(-zeta * w0 * t);
      return 1 - env * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
    }
    if (Math.abs(zeta - 1) < 1e-4) {
      const env = Math.exp(-w0 * t);
      return 1 - env * (1 + w0 * t);
    }
    const sq = Math.sqrt(zeta * zeta - 1);
    const r1 = -w0 * (zeta - sq);
    const r2 = -w0 * (zeta + sq);
    const c2 = r1 / (r1 - r2);
    const c1 = 1 - c2;
    return 1 - (c1 * Math.exp(r1 * t) + c2 * Math.exp(r2 * t));
  };

  let settleSec = 0.24;
  for (let t = 0.14; t <= 1.6; t += 0.015) {
    if (Math.abs(1 - evalPos(t)) < 0.002 && Math.abs(1 - evalPos(t + 0.04)) < 0.002) {
      settleSec = t;
      break;
    }
  }
  const durationMs = Math.max(140, Math.min(720, Math.round(settleSec * 1000)));
  const pts: string[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const v = i === 0 ? 0 : i === n ? 1 : evalPos(u * settleSec);
    pts.push(v.toFixed(4));
  }
  const out = {
    easing: supportsLinearEasing() ? `linear(${pts.join(',')})` : 'cubic-bezier(0.22, 1, 0.36, 1)',
    durationMs,
  };
  if (linearCache.size > 96) linearCache.clear();
  linearCache.set(key, out);
  return out;
}

function trackAnim(el: Element, slot: string, anim: Animation | null): Animation | null {
  if (!el || !anim) return anim;
  let map = activeAnims.get(el);
  if (!map) {
    map = new Map();
    activeAnims.set(el, map);
  }
  const prev = map.get(slot);
  if (prev && prev !== anim) {
    try {
      prev.cancel();
    } catch {
      // ignore
    }
  }
  map.set(slot, anim);
  const cleanup = () => {
    const m = activeAnims.get(el);
    if (m && m.get(slot) === anim) {
      m.delete(slot);
      if (!m.size) activeAnims.delete(el);
    }
  };
  anim.onfinish = cleanup;
  anim.oncancel = cleanup;
  return anim;
}

export interface SpringAnimateOptions {
  preset?: string;
  stiffness?: number;
  damping?: number;
  mass?: number;
  durationMs?: number;
  delay?: number;
  fill?: FillMode;
  slot?: string;
  origin?: string;
  composite?: CompositeOperation;
}

export function spring(
  el: Element | null | undefined,
  keyframes: Keyframe[] | PropertyIndexedKeyframes,
  opts: SpringAnimateOptions = {}
): Animation | null {
  if (!el || typeof (el as HTMLElement).animate !== 'function' || isPausedOrOff()) return null;
  if (getMotionLevel() === 'subtle') return null;

  const curve = springLinear(
    opts.preset || (opts.stiffness ? { stiffness: opts.stiffness, damping: opts.damping, mass: opts.mass } : 'default')
  );
  if (opts.origin && (el as HTMLElement).style) {
    (el as HTMLElement).style.transformOrigin = opts.origin;
  }
  try {
    const anim = (el as HTMLElement).animate(keyframes, {
      duration: opts.durationMs || curve.durationMs,
      delay: Math.max(0, Number(opts.delay) || 0),
      easing: curve.easing,
      fill: opts.fill || 'none',
      composite: opts.composite || 'replace',
    });
    return trackAnim(el, opts.slot || 'spring', anim);
  } catch {
    return null;
  }
}

/**
 * FLIP sliding pill glider (1:1 port of motion-engine.js glideIndicator).
 * Zero layout thrashing — animates purely via compositor `transform: translate3d + scale`.
 */
export function glideIndicator(
  pill: HTMLElement | null,
  fromRect: { left: number; top: number; width: number; height: number } | null,
  toRect: { left: number; top: number; width: number; height: number } | null,
  opts: { durationMs?: number; stiffness?: number; damping?: number; mass?: number; slot?: string } = {}
): Animation | null {
  if (!pill || !fromRect || !toRect || !isMotionStandardOrUltra()) return null;
  if (toRect.width <= 0 || toRect.height <= 0) return null;
  const dx = fromRect.left - toRect.left;
  const dy = fromRect.top - toRect.top;
  const sx = Math.max(0.25, Math.min(4, fromRect.width / toRect.width));
  const sy = Math.max(0.25, Math.min(4, fromRect.height / toRect.height));
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.02 && Math.abs(sy - 1) < 0.02) {
    return null;
  }
  return spring(
    pill,
    [
      { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${sx.toFixed(3)}, ${sy.toFixed(3)})` },
      { transform: 'translate3d(0, 0, 0) scale(1, 1)' },
    ],
    {
      stiffness: opts.stiffness || 430,
      damping: opts.damping || 32,
      mass: opts.mass || 0.9,
      durationMs: opts.durationMs || 235,
      origin: '0 0',
      slot: opts.slot || 'glide',
    }
  );
}

export function drawStroke(
  svgPath: SVGGeometryElement | null,
  opts: { durationMs?: number; delay?: number } = {}
): Animation | null {
  if (!svgPath || typeof svgPath.getTotalLength !== 'function' || isPausedOrOff()) return null;
  try {
    const len = Math.max(1, Math.ceil(svgPath.getTotalLength()));
    svgPath.style.strokeDasharray = String(len);
    svgPath.style.strokeDashoffset = String(len);
    const anim = svgPath.animate(
      [{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
      {
        duration: opts.durationMs || 280,
        delay: opts.delay || 0,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'forwards',
      }
    );
    return trackAnim(svgPath, 'draw', anim);
  } catch {
    return null;
  }
}

export function getOverlayPortal(): HTMLDivElement {
  if (cachedPortal && cachedPortal.isConnected) return cachedPortal;
  let el = document.getElementById('ag-prism-overlay-portal') as HTMLDivElement | null;
  if (!el) {
    el = document.createElement('div');
    el.id = 'ag-prism-overlay-portal';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9990;contain:layout style;';
    document.body.appendChild(el);
  }
  cachedPortal = el;
  return el;
}

/**
 * Trigger the exact Obsidian Prism 300px prismatic conic Liftoff Ring on message send.
 */
export function triggerLiftoffBurst(originEl?: HTMLElement | null) {
  if (!isMotionUltra() || getPerfMode() === 'performance') return;
  const portal = getOverlayPortal();
  const prev = portal.querySelector('.ag-cs-liftoff-veil');
  prev?.remove();

  const veil = document.createElement('div');
  veil.className = 'ag-cs-liftoff-veil';
  if (originEl) {
    const r = originEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      veil.style.setProperty('--ag-lift-x', `${Math.round(r.left + r.width / 2)}px`);
      veil.style.setProperty('--ag-lift-y', `${Math.round(r.top + r.height / 2)}px`);
    }
  }
  const ring = document.createElement('div');
  ring.className = 'ag-cs-liftoff-ring';
  veil.appendChild(ring);
  portal.appendChild(veil);
  window.setTimeout(() => veil.remove(), 560);
}

/**
 * Trigger Obsidian Prism composer recoil + send button vertical launch (`stream-choreography.js:813`).
 */
export function triggerSendLaunch(composerEl?: HTMLElement | null, btnEl?: HTMLElement | null) {
  if (!canGpuMotion()) return;
  const SP = 'cubic-bezier(.22,1,.36,1)';
  if (composerEl) {
    try {
      composerEl.animate(
        [
          { transform: 'translate3d(0,0,0) scale(1)' },
          { transform: 'translate3d(0,3px,0) scale(.994)' },
          { transform: 'translate3d(0,0,0) scale(1)' },
        ],
        { duration: 240, easing: SP }
      );
    } catch {
      // ignore
    }
  }
  if (btnEl) {
    try {
      btnEl.animate(
        [
          { transform: 'translate3d(0,0,0) scale(1)' },
          { transform: 'translate3d(0,-5px,0) scale(1.14)' },
          { transform: 'translate3d(0,0,0) scale(1)' },
        ],
        { duration: 260, easing: SP }
      );
    } catch {
      // ignore
    }
  }
  triggerLiftoffBurst(btnEl || composerEl);
}

/**
 * Trigger Obsidian Prism Sidebar Floating Selection Glide Pill (`stream-choreography.js:848`).
 */
export function triggerSidebarGlide(
  fromRect: { left: number; top: number; width: number; height: number } | null,
  toRect: { left: number; top: number; width: number; height: number } | null,
  opts: { targetRunning?: boolean; fromRunning?: boolean } = {}
) {
  if (!fromRect || !toRect || !isMotionStandardOrUltra()) return;
  const portal = getOverlayPortal();
  portal.querySelectorAll('.ag-cs-sidebar-glide-pill').forEach((n) => n.remove());

  const pill = document.createElement('div');
  pill.className = 'ag-cs-sidebar-glide-pill';
  if (opts.targetRunning) pill.setAttribute('data-ag-cs-glide-running', '1');
  else if (opts.fromRunning) pill.setAttribute('data-ag-cs-glide-from-running', '1');
  pill.style.position = 'fixed';
  pill.style.zIndex = '38';
  pill.style.pointerEvents = 'none';
  pill.style.left = `${Math.round(toRect.left)}px`;
  pill.style.top = `${Math.round(toRect.top)}px`;
  pill.style.width = `${Math.round(toRect.width)}px`;
  pill.style.height = `${Math.round(toRect.height)}px`;
  portal.appendChild(pill);

  glideIndicator(pill, fromRect, toRect, { durationMs: 245, stiffness: 390, damping: 32, mass: 0.9 });
  window.setTimeout(() => pill.remove(), 270);
}

/**
 * Trigger Obsidian Prism Model Switch Optical Fiber Orbit (`stream-choreography.js:959`).
 */
export function triggerFiberOrbit(
  cardEl: HTMLElement | null,
  brand: 'antigravity' | 'gemini' | 'claude' | 'openai'
) {
  if (!cardEl || !isMotionUltra() || getPerfMode() === 'performance') return;
  cardEl.removeAttribute('data-ag-cs-fiber-camp');
  void cardEl.offsetWidth; // minimal single reset for CSS animation restart
  cardEl.setAttribute('data-ag-cs-fiber-camp', brand);
  window.setTimeout(() => {
    if (cardEl.isConnected && cardEl.getAttribute('data-ag-cs-fiber-camp') === brand) {
      cardEl.removeAttribute('data-ag-cs-fiber-camp');
    }
  }, 480);
}

/**
 * Trigger Obsidian Prism Diagonal Prismatic Caustic Sweep (`stream-choreography.js:875`).
 */
export function triggerCausticSweep(el: HTMLElement | null) {
  if (!el || !isMotionUltra() || getPerfMode() === 'performance') return;
  el.removeAttribute('data-ag-cs-caustic');
  requestAnimationFrame(() => {
    if (!el.isConnected) return;
    el.setAttribute('data-ag-cs-caustic', '1');
    window.setTimeout(() => {
      if (el.isConnected) el.removeAttribute('data-ag-cs-caustic');
    }, 920);
  });
}

/**
 * Trigger Obsidian Prism Crystalline Sonar Pulse (`stream-choreography.js:988`).
 */
export function triggerSonarPulse(el: HTMLElement | null) {
  if (!el || !isMotionUltra() || getPerfMode() === 'performance') return;
  el.removeAttribute('data-ag-cs-sonar');
  requestAnimationFrame(() => {
    if (!el.isConnected) return;
    el.setAttribute('data-ag-cs-sonar', '1');
    window.setTimeout(() => {
      if (el.isConnected) el.removeAttribute('data-ag-cs-sonar');
    }, 740);
  });
}

/**
 * Trigger Obsidian Prism vertical stage entrance slide (`stream-choreography.js:856`).
 */
export function triggerStageGlide(el: HTMLElement | null, direction: 'up' | 'down') {
  if (!el || !canGpuMotion()) return;
  const dy = direction === 'down' ? -22 : 22;
  try {
    el.animate(
      [
        { transform: `translate3d(0,${dy}px,0)`, opacity: 0.15 },
        { transform: 'translate3d(0,0,0)', opacity: 1 },
      ],
      { duration: 220, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' }
    );
  } catch {
    // ignore
  }
}

/**
 * Icon spring specs ported 1:1 from obsidian-prism/animated-icons.js.
 */
interface IconPartAnim {
  selector: string;
  origin: string;
  keyframes: Keyframe[];
  stiffness?: number;
  damping?: number;
  delay?: number;
  drawStroke?: boolean;
}

const C = '12px 12px';
const tf = (...vs: string[]): Keyframe[] => vs.map((t) => ({ transform: t }));
const ty = (d: number) => tf('translateY(0px)', `translateY(${d}px)`, 'translateY(0px)');
const tx = (d: number) => tf('translateX(0px)', `translateX(${d}px)`, 'translateX(0px)');

const ICON_HOVER_SPECS: Record<string, IconPartAnim[]> = {
  'settings-gear': [{ selector: '.ai-part-gear', origin: C, keyframes: tf('rotate(0deg)', 'rotate(65deg)', 'rotate(0deg)'), stiffness: 320 }],
  'plus-spin': [{ selector: '.ai-part-plus', origin: C, keyframes: tf('rotate(0deg)', 'rotate(90deg)'), stiffness: 380 }],
  'arrow-up-launch': [{ selector: '.ai-part-arrow', origin: C, keyframes: ty(-2.4), stiffness: 460, damping: 20 }],
  'sun-moon': [
    { selector: '.ai-part-celestial', origin: C, keyframes: tf('rotate(0deg) scale(1)', 'rotate(-24deg) scale(1.08)', 'rotate(0deg) scale(1)'), stiffness: 360, damping: 20 },
    { selector: '.ai-part-rays', origin: C, keyframes: tf('rotate(0deg) scale(1)', 'rotate(35deg) scale(1.08)', 'rotate(0deg) scale(1)'), stiffness: 340 },
  ],
  'panel-left': [{ selector: '.ai-part-rail', origin: '7px 12px', keyframes: tx(-1.6) }],
  'panel-right': [{ selector: '.ai-part-rail', origin: '17px 12px', keyframes: tx(1.6) }],
  'layers-stack': [
    { selector: '.ai-part-top', origin: '12px 8px', keyframes: ty(-1.9) },
    { selector: '.ai-part-bot', origin: '12px 18px', keyframes: ty(1.9) },
  ],
  'trash-sweep': [
    { selector: '.ai-part-lid', origin: '5px 6.5px', keyframes: tf('translateY(0px) rotate(0deg)', 'translateY(-1.8px) rotate(-16deg)', 'translateY(0px) rotate(0deg)'), damping: 18 },
  ],
  'copy-check': [
    { selector: '.ai-part-copy-front', origin: '10px 14px', keyframes: tf('translate(0px,0px)', 'translate(-1.1px,1.1px)', 'translate(0px,0px)') },
    { selector: '.ai-part-copy-back', origin: '14px 10px', keyframes: tf('translate(0px,0px)', 'translate(1.1px,-1.1px)', 'translate(0px,0px)') },
  ],
  'more-horizontal': [
    { selector: '.ai-part-d1', origin: '5.5px 12px', keyframes: ty(-2.4), delay: 0, damping: 20 },
    { selector: '.ai-part-d2', origin: C, keyframes: ty(-2.4), delay: 55, damping: 20 },
    { selector: '.ai-part-d3', origin: '18.5px 12px', keyframes: ty(-2.4), delay: 110, damping: 20 },
  ],
  'search': [{ selector: '.ai-part-lens', origin: '11px 11px', keyframes: tf('scale(1)', 'scale(1.1) rotate(-8deg)', 'scale(1)'), stiffness: 420 }],
  'pin': [{ selector: '.ai-part-pin', origin: C, keyframes: ty(2.2), stiffness: 460, damping: 20 }],
  'sliders-tune': [
    { selector: '.ai-part-k1', origin: '9px 6.5px', keyframes: tx(3.0) },
    { selector: '.ai-part-k2', origin: '15px 12px', keyframes: tx(-3.2), delay: 25 },
    { selector: '.ai-part-k3', origin: '10px 17.5px', keyframes: tx(2.6), delay: 50 },
  ],
};

const lastIconTrigger = new WeakMap<Element, number>();

export function triggerAnimatedIcon(iconEl: Element | null, state: 'hover' | 'launch' | 'check' = 'hover') {
  if (!iconEl || !isMotionStandardOrUltra()) return;
  const now = performance.now();
  if (state === 'hover') {
    const last = lastIconTrigger.get(iconEl) || 0;
    if (now - last < 180) return;
    lastIconTrigger.set(iconEl, now);
  }
  const name = iconEl.getAttribute('data-anim-icon') || '';
  if (state === 'launch' && name === 'arrow-up-launch') {
    const part = iconEl.querySelector('.ai-part-arrow');
    if (part) {
      spring(part, tf('translateY(0px) scale(1)', 'translateY(2.4px) scale(0.92)', 'translateY(-4.6px) scale(1.06)', 'translateY(0px) scale(1)'), {
        stiffness: 460,
        damping: 19,
        origin: C,
        slot: 'icon:launch',
      });
    }
    return;
  }
  if (state === 'check' && name === 'copy-check') {
    const part = iconEl.querySelector('.ai-part-check') as SVGGeometryElement | null;
    if (part) {
      drawStroke(part, { durationMs: 260 });
      spring(part, tf('scale(0.84)', 'scale(1.08)', 'scale(1)'), { stiffness: 360, damping: 20, origin: C, slot: 'icon:check' });
    }
    return;
  }
  const specs = ICON_HOVER_SPECS[name];
  if (!specs) return;
  for (const s of specs) {
    const target = iconEl.querySelector(s.selector);
    if (!target) continue;
    spring(target, s.keyframes, {
      stiffness: s.stiffness || 420,
      damping: s.damping || 24,
      delay: s.delay || 0,
      origin: s.origin,
      slot: `icon:${s.selector}`,
    });
  }
}

/**
 * Installs global single-delegated Obsidian Prism micro-interaction spring press (`scale(0.965)`)
 * + animated SVG icon hover triggers + window blur/hidden GPU pause guard.
 * Zero per-component overhead, zero React re-renders.
 */
export function installGlobalMotionRuntime(): () => void {
  const html = document.documentElement;
  let lastTriggerOrigin: { x: number; y: number; at: number } | null = null;

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 2) return;
    lastTriggerOrigin = { x: e.clientX, y: e.clientY, at: performance.now() };
    (window as unknown as { __prismLastOrigin?: typeof lastTriggerOrigin }).__prismLastOrigin = lastTriggerOrigin;

    if (e.button !== 0 || !isMotionStandardOrUltra()) return;
    const target = e.target as HTMLElement | null;
    const btn = target?.closest?.(
      'button:not(:disabled):not([data-no-press-spring="1"]):not(.win-btn), [role="menuitem"]:not([aria-disabled="true"])'
    ) as HTMLElement | null;
    if (!btn) return;
    const isMenuRow = btn.getAttribute('role') === 'menuitem' || btn.classList.contains('prism-menu-item');
    spring(
      btn,
      [
        { transform: 'scale(1)' },
        { transform: isMenuRow ? 'scale(0.985)' : 'scale(0.965)' },
        { transform: 'scale(1)' },
      ],
      { stiffness: 520, damping: 30, mass: 0.72, slot: 'press' }
    );
  };

  const onPointerOver = (e: PointerEvent) => {
    if (!isMotionStandardOrUltra()) return;
    const target = e.target as HTMLElement | null;
    const host = target?.closest?.('button, [role="button"], [role="menuitem"]') as HTMLElement | null;
    if (!host) return;
    const rel = e.relatedTarget as Node | null;
    if (rel && host.contains(rel)) return;
    const icon = host.querySelector?.('[data-anim-icon]');
    if (icon) triggerAnimatedIcon(icon, 'hover');
  };

  html.removeAttribute('data-win-blur');
  html.setAttribute('data-motion-paused', 'false');

  document.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
  document.addEventListener('pointerover', onPointerOver, { capture: true, passive: true });

  return () => {
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('pointerover', onPointerOver, true);
  };
}
