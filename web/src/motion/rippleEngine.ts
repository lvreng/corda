// 1:1 Port of Obsidian Prism Optical Wave Field & Brand Horizon Glow Engine
// Faithful TypeScript port of ~/.gemini/config/plugins/obsidian-prism/ripple-core.js
// + conv-aura.js optics state machine.
//
// Features:
// 1. Dense 7x15 monospace micro-glyph matrix (0-9, a-z, A-Z) with GPU cloud drift & spatial breathing
// 2. Real 2D shallow-water wave PDE (createWaveField) with fractal speed turbulence,
//    continuous pointer wake skimmer, click ripples, and message liftoff dual-bursts
// 3. Wave-slope prism refraction + 3 drifting nebula lobes + 230px pointer spectral aura
// 4. WebGL2 fullscreen-triangle GPU shaders (1 draw call each!) + optimized 2D canvas fallbacks
// 5. Authentic Bottom Brand Horizon Glow (HORIZON_FRAGMENT_SHADER) with organic FBM rising curtains,
//    perspective-warped halftone dot matrix, Daylight Jewel Ink Wash (light) & Deep Space Aurora (dark),
//    plus live conv-aura state machine (idle / start surge / running / complete chime / error-halted)

const M = Math;
const TAU = M.PI * 2;
const WAVE_STEP = 1 / 600;
const MAX_ADVANCE = 0.05;
const REST_HEIGHT = 0.003;
const DIGITS = '0123456789';
const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const GLYPHS = DIGITS + LETTERS;
const COVERAGE_TO_THRESHOLD = 0.39;
const INVISIBLE_ALPHA = 0.01;
const PRISM_LEVELS = 7;
const HUE_LEVELS = 32;
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

export const RIPPLE = {
  fontSize: 10,
  cellWidth: 7,
  cellHeight: 15,
  changeRate: 2,
  digitRatio: 0.3,
  cloudScale: 100,
  cloudCoverage: 1,
  cloudSoftness: 0.1,
  cloudDrift: 8,
  idleAlphaLight: 0.185,
  idleAlphaDark: 0.145,
  speedNear: 1100,
  speedFar: 80,
  speedFalloff: 240,
  damping: 1,
  borderCells: 6,
  turbulence: 0.45,
  turbulenceScale: 180,
  sourceFrequency: 6,
  sourceRadius: 36,
  sourceAmplitude: 1.4,
  waveGain: 3.5,
  glowDecay: 1.2,
  glowAlpha: 0.3,
  waveAlpha: 0.85,
  patchScale: 60,
  patchFloor: 0.3,
  edgeFeather: 0.04,
  breathPeriod: 10.5,
  breathDepth: 0.24,
  breathScale: 280,
  calmAlpha: 0.45,
  calmFeather: 36,
  lightAlphaScale: 0.78,
  lightInkCool: [74, 90, 118] as [number, number, number],
  lightWaveCool: [37, 99, 235] as [number, number, number],
  lightCoolMix: 0.68,
  waveAlphaCap: 0.72,
  injectSoftness: 0.8,
  injectLoadDecay: 0.9,
  heightKnee: 0.9,
  heightCap: 1.6,
  auraTint: 0.54,
  auraLift: 0.86,
  prismTint: 0.74,
  prismCap: 0.78,
  prismBands: 3,
  prismSlopeScale: 60,
  prismThreshold: 0.18,
  nebulaTint: 0.62,
  nebulaLift: 1.12,
  nebulaFrameMs: 28,
  idleUploadMs: 500,
  nebulaPeriods: [8.4, 10.8, 12.8],
};

type RGB = [number, number, number];

const SPECTRUM: RGB[] = [
  [66, 133, 244],
  [155, 114, 203],
  [234, 67, 53],
  [251, 188, 4],
];

const SPECTRUM_LIGHT: RGB[] = [
  [37, 99, 235],
  [124, 58, 237],
  [234, 67, 53],
  [217, 119, 6],
];

const GLYPH_SPECTRA_DARK: Record<number, RGB[]> = {
  0: SPECTRUM,
  1: [[148, 74, 52], [217, 119, 87], [238, 155, 122], [246, 189, 96]],
  2: [[27, 73, 178], [49, 134, 255], [92, 198, 252], [140, 224, 255]],
  3: [[91, 33, 182], [139, 92, 246], [165, 138, 248], [221, 214, 254]],
  4: [[146, 64, 14], [217, 119, 6], [242, 184, 75], [253, 230, 138]],
  5: [[100, 116, 139], [148, 163, 184], [203, 213, 225], [241, 245, 249]],
};

const GLYPH_SPECTRA_LIGHT: Record<number, RGB[]> = {
  0: SPECTRUM_LIGHT,
  1: [[154, 52, 18], [194, 89, 52], [217, 119, 87], [217, 119, 6]],
  2: [[29, 78, 216], [37, 99, 235], [2, 132, 199], [56, 189, 248]],
  3: [[76, 29, 149], [109, 40, 217], [124, 58, 237], [147, 51, 234]],
  4: [[120, 53, 15], [180, 83, 9], [217, 119, 6], [234, 88, 12]],
  5: [[30, 41, 59], [51, 65, 85], [71, 85, 105], [100, 116, 139]],
};

const HORIZON_SPECTRUM_MODES: Record<string, number> = {
  default: 0,
  follow: 0,
  warm: 1,
  alabaster: 1,
  claude: 1,
  cobalt: 2,
  iris: 3,
  amber: 4,
  mono: 5,
  graphite: 5,
  neon: 6,
};

const HORIZON_SEMANTIC_MODES: Record<string, number> = {
  none: 0,
  'awaiting-decision': 1,
  decision: 1,
  'error-halted': 2,
  error: 2,
  'long-task-complete': 3,
  'complete-jade': 3,
};

const TANH_LUT = new Float32Array(513);
for (let i = 0; i < 513; i++) TANH_LUT[i] = M.tanh(i * 0.01);
const fTanh = (x: number): number => {
  const a = x < 0 ? -x : x;
  const v = a >= 5.12 ? 1 : TANH_LUT[(a * 100 + 0.5) | 0];
  return x < 0 ? -v : v;
};

function clampFinite(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? M.max(min, M.min(max, n)) : fallback;
}

function clampDim(n: number): number {
  return n > 0 && Number.isFinite(n) ? M.floor(n) : 0;
}

function hash(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = M.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number): number {
  const x0 = M.floor(x);
  const y0 = M.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const top = hash(x0, y0) + (hash(x0 + 1, y0) - hash(x0, y0)) * sx;
  const bottom = hash(x0, y0 + 1) + (hash(x0 + 1, y0 + 1) - hash(x0, y0 + 1)) * sx;
  return top + (bottom - top) * sy;
}

function fractalNoise(x: number, y: number): number {
  return (
    (valueNoise(x, y) * 4 +
      valueNoise(x * 2.1 + 7, y * 2.1 + 3) * 2 +
      valueNoise(x * 4.3 + 13, y * 4.3 + 11)) /
    7
  );
}

function glyphIndex(column: number, row: number, tick: number): number {
  const digit = hash(column * 7 + tick * 13, row * 11 + tick * 3) < RIPPLE.digitRatio;
  const pick = hash(column * 131 + tick, row * 197 + tick * 7);
  return digit ? M.floor(pick * DIGITS.length) : DIGITS.length + M.floor(pick * LETTERS.length);
}

function smooth(value: number): number {
  const clamped = M.max(0, M.min(1, value));
  return clamped * clamped * (3 - 2 * clamped);
}

function cloudClear(x: number, y: number): number {
  const noise = fractalNoise(x / RIPPLE.cloudScale, y / RIPPLE.cloudScale);
  const threshold = 0.5 + (RIPPLE.cloudCoverage - 0.5) * COVERAGE_TO_THRESHOLD;
  const cloud = smooth((noise - threshold + RIPPLE.cloudSoftness) / (2 * RIPPLE.cloudSoftness));
  return 0.22 + 0.78 * cloud;
}

function patchClear(x: number, y: number): number {
  const noise = fractalNoise(x / RIPPLE.patchScale + 31, y / RIPPLE.patchScale + 17);
  return RIPPLE.patchFloor + (1 - RIPPLE.patchFloor) * smooth((noise - 0.35) / 0.3);
}

export function resolveSpectrumCode(palette: 'obsidian' | 'warm', accent: string): number {
  const ac = String(accent || 'follow').trim().toLowerCase();
  if (ac && ac !== 'follow' && ac !== 'default') {
    return HORIZON_SPECTRUM_MODES[ac] ?? 0;
  }
  return palette === 'warm' ? 1 : 0;
}

function resolveSemanticCode(sem: string | number | undefined): number {
  if (typeof sem === 'number' && Number.isFinite(sem)) return M.max(0, M.min(3, M.round(sem)));
  return HORIZON_SEMANTIC_MODES[String(sem || 'none').trim().toLowerCase()] ?? 0;
}

function getGlyphSpectrumStops(dark: boolean, specCode: number): RGB[] {
  const bank = dark ? GLYPH_SPECTRA_DARK : GLYPH_SPECTRA_LIGHT;
  return bank[specCode] || (dark ? SPECTRUM : SPECTRUM_LIGHT);
}

function spectrumRgb(t: number, out: number[], dark = true, spectrumCode = 0): number[] {
  const stops = getGlyphSpectrumStops(dark, spectrumCode);
  let f = (t - M.floor(t)) * 4;
  const i = M.min(3, M.floor(f));
  f -= i;
  const a = stops[i];
  const b = stops[(i + 1) & 3];
  out[0] = a[0] + (b[0] - a[0]) * f;
  out[1] = a[1] + (b[1] - a[1]) * f;
  out[2] = a[2] + (b[2] - a[2]) * f;
  return out;
}

interface NebulaLobe {
  x: number;
  y: number;
  radius: number;
  strength: number;
  hue: number;
}

const NEBULA_PHASES = [0.35, 2.45, 4.55];
const NEBULA_ANGLES = [2.85, 0.52, 4.62];
const NEBULA_HUES = [0.04, 0.54, 0.8];

function computeNebulaLobes(
  seconds: number,
  width: number,
  height: number,
  still: boolean,
  out: NebulaLobe[]
): NebulaLobe[] {
  const t = still ? 2.4 : seconds;
  const w = M.max(1, width);
  const h = M.max(1, height);
  const diag = M.sqrt(w * w + h * h);
  const periods = RIPPLE.nebulaPeriods;
  for (let i = 0; i < 3; i++) {
    const period = M.max(1, periods[i] || 10);
    const rawSin = 0.5 + 0.5 * M.sin((TAU * t) / period + NEBULA_PHASES[i]);
    const env = rawSin * rawSin * (3 - 2 * rawSin);
    const strength = still ? 0.34 : 0.1 + 0.9 * M.pow(env, 1.25);
    const dir = i === 1 ? -1 : 1;
    const ang = NEBULA_ANGLES[i] + 0.52 * M.sin(t * (0.13 + i * 0.023) + i * 1.7) + dir * t * (0.045 + i * 0.006);
    const ringR = 0.34 + 0.045 * M.cos(t * (0.11 + i * 0.019) + i * 1.1);
    const lobe = out[i];
    lobe.x = (0.5 + ringR * 1.06 * M.cos(ang)) * w;
    lobe.y = (0.5 + ringR * 0.92 * M.sin(ang)) * h;
    lobe.radius = diag * (0.3 + 0.06 * strength);
    lobe.strength = strength;
    const hue = NEBULA_HUES[i] + 0.14 * M.sin(t * 0.09 + i * 2.1);
    lobe.hue = hue - M.floor(hue);
  }
  return out;
}

// ============================================================================
// 1. 2D Shallow-Water Wave Equation PDE Field (`createWaveField`)
// ============================================================================

interface WaveSource {
  column: number;
  row: number;
  time: number;
  delay: number;
  duration: number;
  radiusScale: number;
  amplitudeScale: number;
  frequency: number;
  skimmer: boolean;
}

export interface DisturbOptions {
  wake?: boolean;
  speedNorm?: number;
  duration?: number;
  radiusScale?: number;
  amplitudeScale?: number;
  frequency?: number;
  loadWeight?: number;
  delay?: number;
}

export interface WaveField {
  height: Float32Array;
  active: () => boolean;
  disturb: (column: number, row: number, opts?: DisturbOptions) => void;
  skimmer: (column: number, row: number, speedNorm?: number) => void;
  advance: (dtSec: number, maxSubsteps?: number) => void;
}

export function createWaveField(columnsIn: number, rowsIn: number): WaveField {
  const columns = clampDim(columnsIn);
  const rows = clampDim(rowsIn);
  const cells = columns * rows;
  const height = new Float32Array(cells);
  const velocity = new Float32Array(cells);
  const speedSquared = new Float32Array(cells);
  const speedFactor = new Float32Array(cells);
  const damping = new Float32Array(cells);
  const seed = M.random() * 1000;
  const { cellWidth, cellHeight } = RIPPLE;
  const invW2 = 1 / (cellWidth * cellWidth);
  const invH2 = 1 / (cellHeight * cellHeight);
  const loadDecay = M.exp(-WAVE_STEP / RIPPLE.injectLoadDecay);
  const wakeLoadDecay = M.exp(-WAVE_STEP / 0.2);
  const knee = RIPPLE.heightKnee;
  const span = M.max(0.01, RIPPLE.heightCap - RIPPLE.heightKnee);
  const sources: WaveSource[] = [];
  let moving = false;
  let behind = 0;
  let load = 0;
  let wakeLoad = 0;
  let baseSpeedPrimed = false;
  let actC0 = columns;
  let actC1 = -1;
  let actR0 = rows;
  let actR1 = -1;
  let rExp = new Float64Array(32);
  let cExp = new Float64Array(64);

  const setCell = (cell: number, col: number, row: number, noise: number) => {
    speedFactor[cell] = M.min(1.4, M.max(0.3, 1 + RIPPLE.turbulence * (noise - 0.5) * 3.2));
    const edge = M.min(col, row, columns - 1 - col, rows - 1 - row);
    const border = M.max(0, 1 - edge / RIPPLE.borderCells);
    damping[cell] = RIPPLE.damping + border * border * 12;
  };

  if (columns >= 32 && rows >= 16) {
    const gCols = M.ceil(columns / 2) + 1;
    const gRows = M.ceil(rows / 2) + 1;
    const coarse = new Float32Array(gCols * gRows);
    for (let gr = 0; gr < gRows; gr++) {
      const r = M.min(rows - 1, gr * 2);
      const ny = (r * cellHeight) / RIPPLE.turbulenceScale + seed;
      for (let gc = 0; gc < gCols; gc++) {
        const c = M.min(columns - 1, gc * 2);
        coarse[gr * gCols + gc] = fractalNoise((c * cellWidth) / RIPPLE.turbulenceScale + seed, ny);
      }
    }
    for (let row = 0; row < rows; row++) {
      const gr = row >> 1;
      const ty = (row & 1) * 0.5;
      const rowOff0 = gr * gCols;
      const rowOff1 = M.min(gRows - 1, gr + 1) * gCols;
      for (let column = 0; column < columns; column++) {
        const gc = column >> 1;
        const gc1 = M.min(gCols - 1, gc + 1);
        const tx = (column & 1) * 0.5;
        const n0 = coarse[rowOff0 + gc] + (coarse[rowOff0 + gc1] - coarse[rowOff0 + gc]) * tx;
        const n1 = coarse[rowOff1 + gc] + (coarse[rowOff1 + gc1] - coarse[rowOff1 + gc]) * tx;
        setCell(row * columns + column, column, row, n0 + (n1 - n0) * ty);
      }
    }
  } else {
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        setCell(
          row * columns + column,
          column,
          row,
          fractalNoise(
            (column * cellWidth) / RIPPLE.turbulenceScale + seed,
            (row * cellHeight) / RIPPLE.turbulenceScale + seed
          )
        );
      }
    }
  }

  function primeFarBaseline() {
    if (baseSpeedPrimed) return;
    const far = RIPPLE.speedFar;
    for (let i = 0; i < cells; i++) {
      const s = far * speedFactor[i];
      const sq = s * s;
      if (sq > speedSquared[i]) speedSquared[i] = sq;
    }
    baseSpeedPrimed = true;
  }

  function boostSpeeds(column: number, row: number, reachPx: number, boost: number, falloff: number) {
    primeFarBaseline();
    const maxSq = reachPx * reachPx;
    const rC = M.ceil(reachPx / cellWidth);
    const rR = M.ceil(reachPx / cellHeight);
    const r0 = M.max(0, row - rR);
    const r1 = M.min(rows - 1, row + rR);
    const c0 = M.max(0, column - rC);
    const c1 = M.min(columns - 1, column + rC);
    for (let r = r0; r <= r1; r++) {
      const dy = (r - row) * cellHeight;
      const dy2 = dy * dy;
      const rB = r * columns;
      for (let c = c0; c <= c1; c++) {
        const dx = (c - column) * cellWidth;
        const d2 = dx * dx + dy2;
        if (d2 > maxSq) continue;
        const cell = rB + c;
        const sp = (RIPPLE.speedFar + boost * M.exp(-M.sqrt(d2) / falloff)) * speedFactor[cell];
        const sq = sp * sp;
        if (sq > speedSquared[cell]) speedSquared[cell] = sq;
      }
    }
  }

  const raiseSpeeds = (c: number, r: number) =>
    boostSpeeds(c, r, RIPPLE.speedFalloff * 4.6, RIPPLE.speedNear - RIPPLE.speedFar, RIPPLE.speedFalloff);
  const raiseWakeSpeeds = (c: number, r: number, sn: number) =>
    boostSpeeds(
      c,
      r,
      RIPPLE.speedFalloff * 0.65,
      (RIPPLE.speedNear - RIPPLE.speedFar) * (0.14 + 0.14 * sn),
      RIPPLE.speedFalloff * 0.55
    );

  const softGain = (k: number, ld: number) => {
    const n = 1 + ld;
    return M.tanh(k * n) / (M.tanh(k) * n);
  };
  const injectGain = () => softGain(RIPPLE.injectSoftness, load);
  const skimmerGain = () => softGain(0.85, wakeLoad);

  function drive() {
    let keep = 0;
    for (let s = 0; s < sources.length; s++) {
      const source = sources[s];
      if (source.delay > 0) {
        source.delay -= WAVE_STEP;
        sources[keep++] = source;
        continue;
      }
      const freq = source.frequency || RIPPLE.sourceFrequency;
      const envelope = M.sin((M.PI * source.time) / source.duration);
      const rate = M.cos(TAU * freq * source.time) * TAU * RIPPLE.sourceFrequency;
      const radius = RIPPLE.sourceRadius * source.radiusScale;
      const inv2r2 = 1 / (2 * radius * radius);
      const gain = RIPPLE.sourceAmplitude * source.amplitudeScale * envelope * rate * WAVE_STEP;
      const reachColumns = M.ceil((radius * 3) / cellWidth);
      const reachRows = M.ceil((radius * 3) / cellHeight);
      const r0 = M.max(0, source.row - reachRows);
      const r1 = M.min(rows - 1, source.row + reachRows);
      const c0 = M.max(0, source.column - reachColumns);
      const c1 = M.min(columns - 1, source.column + reachColumns);
      if (r0 < actR0) actR0 = r0;
      if (r1 > actR1) actR1 = r1;
      if (c0 < actC0) actC0 = c0;
      if (c1 > actC1) actC1 = c1;
      const rL = r1 - r0 + 1;
      const cL = c1 - c0 + 1;
      if (rL > rExp.length) rExp = new Float64Array(rL);
      if (cL > cExp.length) cExp = new Float64Array(cL);
      for (let r = r0; r <= r1; r++) {
        const dy = (r - source.row) * cellHeight;
        rExp[r - r0] = M.exp(-(dy * dy) * inv2r2);
      }
      for (let c = c0; c <= c1; c++) {
        const dx = (c - source.column) * cellWidth;
        cExp[c - c0] = M.exp(-(dx * dx) * inv2r2);
      }
      for (let r = r0; r <= r1; r++) {
        const rG = gain * rExp[r - r0];
        const rB = r * columns;
        for (let c = c0; c <= c1; c++) {
          const i = rB + c;
          let v = height[i] + rG * cExp[c - c0];
          const av = v < 0 ? -v : v;
          if (av > knee) v = (v < 0 ? -1 : 1) * (knee + span * fTanh((av - knee) / span));
          height[i] = v;
        }
      }
      source.time += WAVE_STEP;
      if (source.time < source.duration) sources[keep++] = source;
    }
    sources.length = keep;
  }

  function step() {
    let peak = 0;
    if (actC0 <= actC1 && actR0 <= actR1) {
      const rStart = M.max(0, actR0 - 1);
      const rEnd = M.min(rows - 1, actR1 + 1);
      const cStart = M.max(0, actC0 - 1);
      const cEnd = M.min(columns - 1, actC1 + 1);
      const decayMul = 1 - 0.35 * WAVE_STEP;
      for (let r = rStart; r <= rEnd; r++) {
        const rowBase = r * columns;
        const hasAbove = r > 0;
        const hasBelow = r < rows - 1;
        for (let c = cStart; c <= cEnd; c++) {
          const cell = rowBase + c;
          const here = height[cell];
          const left = c > 0 ? height[cell - 1] : here;
          const right = c < columns - 1 ? height[cell + 1] : here;
          const above = hasAbove ? height[cell - columns] : here;
          const below = hasBelow ? height[cell + columns] : here;
          const laplacian = (left + right - 2 * here) * invW2 + (above + below - 2 * here) * invH2;
          velocity[cell] += (speedSquared[cell] * laplacian - damping[cell] * velocity[cell]) * WAVE_STEP;
        }
      }
      let nC0 = columns;
      let nC1 = -1;
      let nR0 = rows;
      let nR1 = -1;
      for (let r = rStart; r <= rEnd; r++) {
        const rowBase = r * columns;
        for (let c = cStart; c <= cEnd; c++) {
          const cell = rowBase + c;
          const vel = velocity[cell];
          const h = (height[cell] + vel * WAVE_STEP) * decayMul;
          const a = h < 0 ? -h : h;
          const av = vel < 0 ? -vel : vel;
          if (a > peak) peak = a;
          if (a > 1e-5 || av > 5e-5) {
            height[cell] = h;
            if (c < nC0) nC0 = c;
            if (c > nC1) nC1 = c;
            if (r < nR0) nR0 = r;
            if (r > nR1) nR1 = r;
          } else if (h !== 0 || vel !== 0) {
            height[cell] = 0;
            velocity[cell] = 0;
          }
        }
      }
      actC0 = nC0;
      actC1 = nC1;
      actR0 = nR0;
      actR1 = nR1;
    }
    drive();
    if (peak === 0 && actC0 <= actC1) {
      for (let r = actR0; r <= actR1; r++) {
        const rowBase = r * columns;
        for (let c = actC0; c <= actC1; c++) {
          const a = M.abs(height[rowBase + c]);
          if (a > peak) peak = a;
        }
      }
    }
    load *= loadDecay;
    wakeLoad *= wakeLoadDecay;
    moving = sources.length > 0 || peak > REST_HEIGHT;
    if (!moving) {
      if (actC0 <= actC1 && actR0 <= actR1) {
        for (let r = actR0; r <= actR1; r++) {
          const s = r * columns + actC0;
          const e = r * columns + actC1 + 1;
          height.fill(0, s, e);
          velocity.fill(0, s, e);
        }
      } else {
        height.fill(0);
        velocity.fill(0);
      }
      speedSquared.fill(0);
      load = 0;
      wakeLoad = 0;
      baseSpeedPrimed = false;
      actC0 = columns;
      actC1 = -1;
      actR0 = rows;
      actR1 = -1;
    }
  }

  return {
    height,
    active: () => moving,
    disturb(column, row, opts) {
      if (columns <= 0 || rows <= 0 || !Number.isFinite(column) || !Number.isFinite(row)) return;
      const c = M.max(0, M.min(columns - 1, M.floor(column)));
      const r = M.max(0, M.min(rows - 1, M.floor(row)));
      if (opts?.wake) {
        raiseWakeSpeeds(c, r, Number.isFinite(opts.speedNorm) ? M.max(0, M.min(1, opts.speedNorm!)) : 0.5);
      } else {
        raiseSpeeds(c, r);
      }
      const nP = (v: number | undefined, fb: number) => (Number.isFinite(v) && (v as number) > 0 ? (v as number) : fb);
      const nZ = (v: number | undefined, fb: number) => (Number.isFinite(v) ? M.max(0, v as number) : fb);
      sources.push({
        column: c,
        row: r,
        time: 0,
        delay: nZ(opts?.delay, 0),
        duration: nP(opts?.duration, (2 + M.floor(M.random() * 2)) / RIPPLE.sourceFrequency),
        radiusScale: nP(opts?.radiusScale, 0.78 + M.random() * 0.92),
        amplitudeScale: nZ(opts?.amplitudeScale, 0.78 + M.random() * 0.72) * injectGain(),
        frequency: nP(opts?.frequency, RIPPLE.sourceFrequency),
        skimmer: false,
      });
      load += nZ(opts?.loadWeight, 1);
      moving = true;
    },
    skimmer(column, row, speedNorm = 0.5) {
      if (columns <= 0 || rows <= 0 || !Number.isFinite(column) || !Number.isFinite(row)) return;
      const c = M.max(0, M.min(columns - 1, M.floor(column)));
      const r = M.max(0, M.min(rows - 1, M.floor(row)));
      const s = Number.isFinite(speedNorm) ? M.max(0, M.min(1, speedNorm)) : 0.5;
      raiseWakeSpeeds(c, r, s);
      const amp = (0.055 + 0.095 * s) * skimmerGain();
      const last = sources.length > 0 ? sources[sources.length - 1] : null;
      if (last && last.skimmer && M.abs(last.column - c) <= 2 && M.abs(last.row - r) <= 2 && last.time < 0.036) {
        last.column = c;
        last.row = r;
        last.amplitudeScale = M.min(0.16, M.max(last.amplitudeScale, amp));
        moving = true;
        return;
      }
      if (sources.length >= 24) {
        const dropIdx = sources.findIndex((src) => src.skimmer);
        if (dropIdx >= 0) sources.splice(dropIdx, 1);
      }
      const duration = 0.11;
      sources.push({
        column: c,
        row: r,
        time: 0,
        delay: 0,
        duration,
        radiusScale: 0.54,
        amplitudeScale: amp,
        frequency: 1.5 / duration,
        skimmer: true,
      });
      wakeLoad = M.min(2.4, wakeLoad + 0.28);
      moving = true;
    },
    advance(dtSec, maxSubsteps = 18) {
      const d = M.min(dtSec, MAX_ADVANCE);
      behind = maxSubsteps > 0 ? M.min(behind + d, MAX_ADVANCE * 2) : behind + d;
      let n = 0;
      while (behind >= WAVE_STEP && (!(maxSubsteps > 0) || n < maxSubsteps)) {
        step();
        behind -= WAVE_STEP;
        n += 1;
      }
    },
  };
}

// ============================================================================
// 2. WebGL2 Helper & Exact Obsidian Prism Micro-Glyph Shaders
// ============================================================================

function linkGlProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string,
  uniformNames: string[]
): { prog: WebGLProgram; u: Record<string, WebGLUniformLocation | null> } {
  const comp = (t: number, s: string) => {
    const sh = gl.createShader(t);
    if (!sh) throw new Error('createShader failed');
    gl.shaderSource(sh, s);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const l = gl.getShaderInfoLog(sh) || 'shader err';
      gl.deleteShader(sh);
      throw new Error(l);
    }
    return sh;
  };
  const vs = comp(gl.VERTEX_SHADER, vsSrc);
  const fs = comp(gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('createProgram failed');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || 'link err');
  }
  gl.useProgram(prog);
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (const n of uniformNames) u[n] = gl.getUniformLocation(prog, n);
  return { prog, u };
}

const VERTEX_SHADER = `#version 300 es
void main() {
vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision mediump float;
uniform sampler2D cells;
uniform sampler2D atlas;
uniform highp vec2 size;
uniform vec2 grid;
uniform highp vec2 cellPixels;
uniform highp vec2 atlasCell;
uniform float glyphCount;
uniform vec3 ink;
uniform vec3 wave;
uniform highp vec4 aura;
uniform vec4 optics;
uniform float auraLift;
uniform float auraPhase;
uniform float lightMode;
uniform highp vec4 neb0;
uniform highp vec4 neb1;
uniform highp vec4 neb2;
uniform vec4 nebOpt;
uniform float nebulaLift;
uniform vec3 uSpec0;
uniform vec3 uSpec1;
uniform vec3 uSpec2;
uniform vec3 uSpec3;
uniform highp vec4 uIdleParams;
uniform highp vec4 uIdleMetrics;
out vec4 color;
vec3 spectrum(float t) {
float f = fract(t) * 4.0;
vec3 a = mix(uSpec0, uSpec1, clamp(f, 0.0, 1.0));
vec3 b = mix(a, uSpec2, clamp(f - 1.0, 0.0, 1.0));
vec3 c = mix(b, uSpec3, clamp(f - 2.0, 0.0, 1.0));
return mix(c, uSpec0, clamp(f - 3.0, 0.0, 1.0));
}
float fastAtan2Turns(vec2 v) {
float ax = abs(v.x), ay = abs(v.y);
float mn = min(ax, ay), mx = max(ax, ay) + 1e-6;
float a = mn / mx;
float s = a * a;
float r = ((-0.04649647 * s + 0.15931422) * s - 0.32762276) * s * a + a;
if (ay > ax) r = 1.5707963 - r;
if (v.x < 0.0) r = 3.1415927 - r;
if (v.y < 0.0) r = -r;
return r * 0.15915494;
}
float hash2Gpu(highp vec2 p) {
highp vec2 q = fract(p * vec2(0.1031, 0.1030));
q += dot(q, q.yx + 33.33);
return fract((q.x + q.y) * q.x);
}
float vNoiseGpu(highp vec2 p) {
highp vec2 i = floor(p);
vec2 f = fract(p);
vec2 u = f * f * (3.0 - 2.0 * f);
return mix(mix(hash2Gpu(i), hash2Gpu(i + vec2(1.0, 0.0)), u.x),
mix(hash2Gpu(i + vec2(0.0, 1.0)), hash2Gpu(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fNoiseGpu(highp vec2 p) {
return (vNoiseGpu(p) * 4.0 + vNoiseGpu(p * 2.1 + vec2(7.0, 3.0)) * 2.0 + vNoiseGpu(p * 4.3 + vec2(13.0, 11.0))) * (1.0 / 7.0);
}
void main() {
highp vec2 position = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
highp vec2 cell = min(floor(position / cellPixels), grid - 1.0);
vec4 data = texelFetch(cells, ivec2(cell), 0);
if (data.g <= 0.0) { color = vec4(0.0); return; }
highp vec2 local = position - cell * cellPixels;
float glyph = floor(data.r * 255.0 + 0.5);
highp vec2 inAtlas = vec2(glyph * atlasCell.x + local.x * atlasCell.x / cellPixels.x, local.y * atlasCell.y / cellPixels.y);
float coverage = texture(atlas, inAtlas / vec2(glyphCount * atlasCell.x, atlasCell.y)).a;
if (coverage <= 0.001) { color = vec4(0.0); return; }
vec3 rgb = mix(ink, wave, data.b);
float alpha = data.g;
if (uIdleParams.w > 0.5 && data.b <= 0.001) {
highp vec2 cssPos = (cell + 0.5) * uIdleMetrics.xy;
float cNoise = fNoiseGpu(vec2((cssPos.x + uIdleParams.x) * uIdleMetrics.z, cssPos.y * uIdleMetrics.z));
float cCloud = 0.22 + 0.78 * smoothstep(0.595, 0.795, cNoise);
float bPhase = fNoiseGpu(cssPos * uIdleMetrics.w + vec2(53.0, 71.0)) * 10.681415;
float breath = 1.0 - 0.12 * (1.0 + uIdleParams.y * cos(bPhase) + uIdleParams.z * sin(bPhase));
alpha *= cCloud * breath;
if (alpha < 0.01) { color = vec4(0.0); return; }
}
float packed = floor(data.a * 255.0 + 0.5);
float level = floor(packed / 32.0);
float prismAmt = level / 7.0;
float hue = (packed - level * 32.0) / 32.0;
float wAura = 0.0;
vec3 auraRgb = uSpec0;
if (aura.w > 0.001) {
vec2 rel = position - aura.xy;
float ar = max(1.0, aura.z);
if (abs(rel.x) < ar && abs(rel.y) < ar) {
float d2 = dot(rel, rel);
if (d2 < ar * ar) {
float invD = inversesqrt(max(d2, 1e-6));
float rNorm = (d2 * invD) / ar;
float u = 1.0 - rNorm;
float s = u * u * (3.0 - 2.0 * u);
wAura = s * (0.35 + 0.65 * s);
float ang = fastAtan2Turns(rel) + 0.5;
auraRgb = spectrum(ang - rNorm * 0.45 + auraPhase);
}
}
}
float wNeb = 0.0;
vec3 nebAcc = vec3(0.0);
for (int i = 0; i < 3; i++) {
vec4 nb = i == 0 ? neb0 : (i == 1 ? neb1 : neb2);
float nh = i == 0 ? nebOpt.x : (i == 1 ? nebOpt.y : nebOpt.z);
if (nb.w > 0.001) {
vec2 nr = position - nb.xy;
float rad = max(1.0, nb.z);
if (abs(nr.x) < rad && abs(nr.y) < rad) {
float nd2 = dot(nr, nr);
if (nd2 < rad * rad) {
float invNd = inversesqrt(max(nd2, 1e-6));
float rn = (nd2 * invNd) / rad;
float u = 1.0 - rn;
float s = u * u * (3.0 - 2.0 * u);
float wi = s * (0.30 + 0.70 * s) * nb.w;
float nang = fastAtan2Turns(nr);
wNeb += wi;
nebAcc += spectrum(nh + nang * 0.22 - rn * 0.26) * wi;
}
}
}
}
vec3 nebRgb = wNeb > 0.0001 ? nebAcc / wNeb : uSpec0;
float wNebC = min(1.0, wNeb);
float nebT = wNebC * nebOpt.w;
float auraT = wAura * optics.x * aura.w;
float prismT = prismAmt * optics.y * optics.w * (0.88 + 0.12 * wAura);
float total = auraT + prismT + nebT;
if (lightMode > 0.5) {
alpha = min(0.88, alpha * (1.0 + (auraLift + 0.72) * wAura * aura.w + prismT * 0.62 + nebulaLift * 0.66 * wNebC));
} else if (wAura > 0.0 || wNebC > 0.0) {
alpha = min(1.0, alpha * (1.0 + auraLift * wAura * aura.w + nebulaLift * wNebC));
}
if (total > 0.0001) {
float capped = min(optics.z, total);
float mixAmt = mix(capped, min(0.96, capped * 1.36), lightMode);
vec3 tintRgb = (auraRgb * auraT + spectrum(hue) * prismT + nebRgb * nebT) / total;
rgb = mix(rgb, tintRgb, mixAmt);
}
float a = alpha * coverage;
color = vec4(rgb * a, a);
}`;

export interface AuraPointerState {
  active: boolean;
  x: number;
  y: number;
  radius: number;
  strength: number;
}

export interface GlyphFieldPalette {
  dark: boolean;
  spectrumCode: number;
  ink: RGB;
  wave: RGB;
  fontFamily?: string;
  ambientIntensity?: number;
  aura?: AuraPointerState | null;
  nebula?: boolean;
  alphaScale?: number;
  prismStrength?: number;
}

interface EffectiveFieldPalette {
  dark: boolean;
  ink: RGB;
  wave: RGB;
  fontFamily: string;
  aura: AuraPointerState | null;
  nebula: NebulaLobe[] | null;
  prismStrength: number;
  auraPhase: number;
  ambientIntensity: number;
  spectrumCode: number;
  alphaScale: number;
  nebulaLiftScale: number;
  auraLiftScale: number;
  cloudDriftPx: number;
  breathSinW: number;
  breathCosW: number;
}

interface FieldRenderer {
  mode: 'webgl2' | '2d';
  gpuIdleMod: boolean;
  data: Uint8Array;
  build: () => void;
  resize: (nc: number, nr: number) => boolean;
  draw: (pal: EffectiveFieldPalette, dpr: number, uploadCells?: boolean) => void;
  dispose: () => void;
}

function createWebGL2FieldRenderer(canvas: HTMLCanvasElement, columns: number, rows: number): FieldRenderer | null {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    preserveDrawingBuffer: false,
  });
  if (!gl || gl.isContextLost()) return null;

  const atlasCanvas = document.createElement('canvas');
  const atlasCtx = atlasCanvas.getContext('2d');
  if (!atlasCtx) return null;

  let cols = columns;
  let rowsN = rows;
  let data = new Uint8Array(cols * rowsN * 4);
  let program: WebGLProgram | null = null;
  let cellTexture: WebGLTexture | null = null;
  let atlasTexture: WebGLTexture | null = null;
  let uniforms: Record<string, WebGLUniformLocation | null> = {};
  let atlasKey = '';

  const createTex = (unit: number, filter: number) => {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  };

  const allocCellTex = () => {
    if (cellTexture) gl.deleteTexture(cellTexture);
    cellTexture = createTex(0, gl.NEAREST);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, cols, rowsN);
  };

  const free = () => {
    if (program) gl.deleteProgram(program);
    if (cellTexture) gl.deleteTexture(cellTexture);
    if (atlasTexture) gl.deleteTexture(atlasTexture);
    program = null;
    cellTexture = null;
    atlasTexture = null;
  };

  function build() {
    free();
    const built = linkGlProgram(
      gl!,
      VERTEX_SHADER,
      FRAGMENT_SHADER,
      'cells,atlas,size,grid,cellPixels,atlasCell,glyphCount,ink,wave,aura,optics,auraLift,auraPhase,lightMode,neb0,neb1,neb2,nebOpt,nebulaLift,uSpec0,uSpec1,uSpec2,uSpec3,uIdleParams,uIdleMetrics'.split(
        ','
      )
    );
    program = built.prog;
    uniforms = built.u;
    allocCellTex();
    atlasTexture = createTex(1, gl!.LINEAR);
    gl!.uniform1i(uniforms.cells, 0);
    gl!.uniform1i(uniforms.atlas, 1);
    if (uniforms.uIdleMetrics) {
      gl!.uniform4f(
        uniforms.uIdleMetrics,
        RIPPLE.cellWidth,
        RIPPLE.cellHeight,
        1 / RIPPLE.cloudScale,
        1 / RIPPLE.breathScale
      );
    }
    atlasKey = '';
  }

  function buildAtlas(font: string, dpr: number) {
    const key = `${font}|${dpr.toFixed(2)}`;
    if (key === atlasKey) return;
    const w = M.max(1, M.ceil(RIPPLE.cellWidth * dpr));
    const h = M.max(1, M.ceil(RIPPLE.cellHeight * dpr));
    atlasCanvas.width = w * GLYPHS.length;
    atlasCanvas.height = h;
    atlasCtx!.setTransform(w / RIPPLE.cellWidth, 0, 0, h / RIPPLE.cellHeight, 0, 0);
    atlasCtx!.clearRect(0, 0, RIPPLE.cellWidth * GLYPHS.length, RIPPLE.cellHeight);
    atlasCtx!.font = `${RIPPLE.fontSize}px ${font}`;
    atlasCtx!.textBaseline = 'middle';
    atlasCtx!.textAlign = 'center';
    atlasCtx!.fillStyle = '#fff';
    for (let i = 0; i < GLYPHS.length; i++) {
      atlasCtx!.fillText(GLYPHS[i], i * RIPPLE.cellWidth + RIPPLE.cellWidth / 2, RIPPLE.cellHeight / 2);
    }
    gl!.activeTexture(gl!.TEXTURE1);
    gl!.bindTexture(gl!.TEXTURE_2D, atlasTexture);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, atlasCanvas);
    gl!.uniform2f(uniforms.atlasCell, w, h);
    gl!.uniform1f(uniforms.glyphCount, GLYPHS.length);
    atlasKey = key;
  }

  try {
    build();
  } catch {
    free();
    return null;
  }

  const u3 = (l: WebGLUniformLocation | null, v: number[]) => {
    if (l) gl.uniform3f(l, v[0], v[1], v[2]);
  };
  const u4 = (l: WebGLUniformLocation | null, v: number[]) => {
    if (l) gl.uniform4f(l, v[0], v[1], v[2], v[3]);
  };
  const n255 = (c: RGB) => [c[0] / 255, c[1] / 255, c[2] / 255];

  const api: FieldRenderer = {
    mode: 'webgl2',
    gpuIdleMod: true,
    data,
    build,
    resize(nc, nr) {
      if (!program || gl.isContextLost() || nc <= 0 || nr <= 0) return false;
      cols = nc;
      rowsN = nr;
      data = new Uint8Array(cols * rowsN * 4);
      api.data = data;
      allocCellTex();
      return true;
    },
    draw(pal, dpr, uploadCells = true) {
      if (!program || gl.isContextLost()) return;
      const amb = clampFinite(pal.ambientIntensity, 1, 0, 1);
      const sc = pal.spectrumCode;
      const st = getGlyphSpectrumStops(pal.dark, sc);
      const au = pal.aura?.active ? pal.aura : null;
      const neb = pal.nebula;
      const nL = pal.nebulaLiftScale;
      const mkN = (b?: NebulaLobe) => (b ? [b.x * dpr, b.y * dpr, b.radius * dpr, b.strength * amb] : [0, 0, 1, 0]);

      gl.useProgram(program);
      buildAtlas(pal.fontFamily, dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uniforms.size, canvas.width, canvas.height);
      gl.uniform2f(uniforms.grid, cols, rowsN);
      gl.uniform2f(uniforms.cellPixels, RIPPLE.cellWidth * dpr, RIPPLE.cellHeight * dpr);
      u3(uniforms.ink, n255(pal.ink));
      u3(uniforms.wave, n255(pal.wave));
      u4(
        uniforms.aura,
        au
          ? [au.x * dpr, au.y * dpr, M.max(1, au.radius) * dpr, clampFinite(au.strength, 1, 0, 1) * amb]
          : [0, 0, 230 * dpr, 0]
      );
      u4(uniforms.optics, [
        RIPPLE.auraTint * (sc === 5 ? 0.55 : 1),
        RIPPLE.prismTint * (sc === 5 ? 0.45 : 1),
        RIPPLE.prismCap,
        pal.prismStrength,
      ]);
      gl.uniform1f(uniforms.auraLift, RIPPLE.auraLift * amb * pal.auraLiftScale);
      gl.uniform1f(uniforms.auraPhase, pal.auraPhase);
      gl.uniform1f(uniforms.lightMode, pal.dark ? 0 : 1);
      u3(uniforms.uSpec0, n255(st[0]));
      u3(uniforms.uSpec1, n255(st[1]));
      u3(uniforms.uSpec2, n255(st[2]));
      u3(uniforms.uSpec3, n255(st[3]));
      u4(uniforms.uIdleParams, [pal.cloudDriftPx, pal.breathSinW, pal.breathCosW, 1]);
      u4(uniforms.neb0, mkN(neb?.[0]));
      u4(uniforms.neb1, mkN(neb?.[1]));
      u4(uniforms.neb2, mkN(neb?.[2]));
      u4(uniforms.nebOpt, [
        neb?.[0]?.hue || 0,
        neb?.[1]?.hue || 0,
        neb?.[2]?.hue || 0,
        RIPPLE.nebulaTint * amb * (sc === 5 ? 0.45 : 1) * (0.35 + 0.65 * nL),
      ]);
      gl.uniform1f(uniforms.nebulaLift, RIPPLE.nebulaLift * amb * nL);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, cellTexture);
      if (uploadCells !== false) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rowsN, gl.RGBA, gl.UNSIGNED_BYTE, data);
      }
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      free();
    },
  };
  return api;
}

function create2DFieldRenderer(canvas: HTMLCanvasElement, columns: number, rows: number): FieldRenderer | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const atlas = document.createElement('canvas');
  const atlasCtx = atlas.getContext('2d', { willReadFrequently: true });
  if (!atlasCtx) return null;

  let cols = columns;
  let rowsN = rows;
  let data = new Uint8Array(cols * rowsN * 4);
  const auraTintRgb = [0, 0, 0];
  const prismTintRgb = [0, 0, 0];
  const nebSampleRgb = [0, 0, 0];
  const nebLobeScaled = [
    { x: 0, y: 0, r: 1, r2: 1, s: 0, hue: 0 },
    { x: 0, y: 0, r: 1, r2: 1, s: 0, hue: 0 },
    { x: 0, y: 0, r: 1, r2: 1, s: 0, hue: 0 },
  ];
  let mask: Uint8Array | null = null;
  let atlasKey = '';
  let gw = 1;
  let gh = 1;
  let image: ImageData | null = null;
  let pixels: Uint32Array | null = null;

  function buildAtlas(font: string, dpr: number) {
    const key = `${font}|${dpr.toFixed(2)}`;
    if (key === atlasKey && mask) return;
    const { cellWidth, cellHeight } = RIPPLE;
    gw = M.max(1, M.ceil(cellWidth * dpr));
    gh = M.max(1, M.ceil(cellHeight * dpr));
    atlas.width = gw * GLYPHS.length;
    atlas.height = gh;
    atlasCtx!.setTransform(gw / cellWidth, 0, 0, gh / cellHeight, 0, 0);
    atlasCtx!.clearRect(0, 0, cellWidth * GLYPHS.length, cellHeight);
    atlasCtx!.font = `${RIPPLE.fontSize}px ${font}`;
    atlasCtx!.textBaseline = 'middle';
    atlasCtx!.textAlign = 'center';
    atlasCtx!.fillStyle = '#fff';
    for (let i = 0; i < GLYPHS.length; i++) {
      atlasCtx!.fillText(GLYPHS[i], i * cellWidth + cellWidth / 2, cellHeight / 2);
    }
    const src = atlasCtx!.getImageData(0, 0, atlas.width, gh).data;
    const stride = atlas.width;
    mask = new Uint8Array(GLYPHS.length * gw * gh);
    for (let g = 0; g < GLYPHS.length; g++) {
      for (let y = 0; y < gh; y++) {
        for (let x = 0; x < gw; x++) {
          mask[(g * gh + y) * gw + x] = src[(y * stride + g * gw + x) * 4 + 3];
        }
      }
    }
    atlasKey = key;
  }

  function ensureImage() {
    const w = M.max(1, canvas.width);
    const h = M.max(1, canvas.height);
    if (!image || image.width !== w || image.height !== h) {
      image = ctx!.createImageData(w, h);
      pixels = new Uint32Array(image.data.buffer);
    }
  }

  const api2d: FieldRenderer = {
    mode: '2d',
    gpuIdleMod: false,
    data,
    build() {
      atlasKey = '';
    },
    resize(nc, nr) {
      if (nc <= 0 || nr <= 0) return false;
      cols = nc;
      rowsN = nr;
      data = new Uint8Array(cols * rowsN * 4);
      api2d.data = data;
      return true;
    },
    draw(pal, dpr) {
      buildAtlas(pal.fontFamily, dpr);
      ensureImage();
      if (!image || !pixels || !mask) return;
      pixels.fill(0);
      const W = image.width;
      const H = image.height;
      const ink = pal.ink;
      const wave = pal.wave;
      const isLight = !pal.dark;
      const amb = clampFinite(pal.ambientIntensity, 1, 0, 1);
      const specCode = pal.spectrumCode;
      const au = pal.aura?.active ? pal.aura : null;
      const auraStrength = au ? clampFinite(au.strength, 1, 0, 1) * amb : 0;
      const auraOn = auraStrength > 0.001;
      const auraPhase = pal.auraPhase;
      const ax = (au?.x || 0) * dpr;
      const ay = (au?.y || 0) * dpr;
      const ar = M.max(1, au?.radius || 230) * dpr;
      const ar2 = ar * ar;
      let nebActiveCount = 0;
      for (let i = 0; i < 3; i++) {
        const srcLobe = pal.nebula?.[i];
        const dstLobe = nebLobeScaled[i];
        if (srcLobe && srcLobe.strength * amb > 0.001) {
          dstLobe.x = srcLobe.x * dpr;
          dstLobe.y = srcLobe.y * dpr;
          dstLobe.r = M.max(1, srcLobe.radius * dpr);
          dstLobe.r2 = dstLobe.r * dstLobe.r;
          dstLobe.s = srcLobe.strength * amb;
          dstLobe.hue = srcLobe.hue;
          nebActiveCount++;
        } else {
          dstLobe.s = 0;
        }
      }
      const auraTintScale = RIPPLE.auraTint * (specCode === 5 ? 0.55 : 1);
      const auraLiftScale = RIPPLE.auraLift * pal.auraLiftScale;
      const nebL = pal.nebulaLiftScale;
      const nebTintScale = RIPPLE.nebulaTint * amb * (specCode === 5 ? 0.45 : 1) * (0.35 + 0.65 * nebL);
      const nebLiftScale = RIPPLE.nebulaLift * amb * nebL;
      const prismGain = RIPPLE.prismTint * pal.prismStrength * (specCode === 5 ? 0.45 : 1);
      const stepX = RIPPLE.cellWidth * dpr;
      const stepY = RIPPLE.cellHeight * dpr;
      const cellArea = gw * gh;

      for (let r = 0; r < rowsN; r++) {
        const dy0 = M.round(r * stepY);
        if (dy0 >= H) break;
        const hRows = M.min(gh, H - dy0);
        const cyPx = r * stepY + stepY / 2;
        const py = cyPx - ay;
        const py2 = py * py;
        const ndy0 = cyPx - nebLobeScaled[0].y;
        const ndy1 = cyPx - nebLobeScaled[1].y;
        const ndy2 = cyPx - nebLobeScaled[2].y;
        const ndy02 = ndy0 * ndy0;
        const ndy12 = ndy1 * ndy1;
        const ndy22 = ndy2 * ndy2;
        for (let c = 0; c < cols; c++) {
          const at = (r * cols + c) * 4;
          let alpha = data[at + 1] / 255;
          if (alpha <= 0) continue;
          const mixT = data[at + 2] / 255;
          let cr = ink[0] + (wave[0] - ink[0]) * mixT;
          let cg = ink[1] + (wave[1] - ink[1]) * mixT;
          let cb = ink[2] + (wave[2] - ink[2]) * mixT;
          const packed = data[at + 3];
          const cxPx = c * stepX + stepX / 2;
          let wAura = 0;
          let auraT = 0;
          let auraHue = 0;
          if (auraOn) {
            const px = cxPx - ax;
            const d2 = px * px + py2;
            if (d2 < ar2) {
              const rNorm = M.sqrt(d2) / ar;
              const u = 1 - rNorm;
              const s = u * u * (3 - 2 * u);
              wAura = s * (0.35 + 0.65 * s);
              auraT = wAura * auraTintScale * auraStrength;
              const ang = M.atan2(py, px + 1e-5) / TAU + 0.5;
              auraHue = ang - rNorm * 0.45 + auraPhase;
            }
          }
          let wNeb = 0;
          let nebR = 0;
          let nebG = 0;
          let nebB = 0;
          if (nebActiveCount > 0) {
            for (let i = 0; i < 3; i++) {
              const lb = nebLobeScaled[i];
              if (lb.s <= 0) continue;
              const ndx = cxPx - lb.x;
              const ndy = i === 0 ? ndy0 : i === 1 ? ndy1 : ndy2;
              const nd2 = ndx * ndx + (i === 0 ? ndy02 : i === 1 ? ndy12 : ndy22);
              if (nd2 < lb.r2) {
                const rn = M.sqrt(nd2) / lb.r;
                const u = 1 - rn;
                const s = u * u * (3 - 2 * u);
                const wi = s * (0.3 + 0.7 * s) * lb.s;
                const nang = M.atan2(ndy, ndx + 1e-5) / TAU;
                spectrumRgb(lb.hue + nang * 0.22 - rn * 0.26, nebSampleRgb, !isLight, specCode);
                wNeb += wi;
                nebR += nebSampleRgb[0] * wi;
                nebG += nebSampleRgb[1] * wi;
                nebB += nebSampleRgb[2] * wi;
              }
            }
          }
          const wNebC = wNeb > 1 ? 1 : wNeb;
          const nebT = wNebC * nebTintScale;
          const prismT = packed > 31 ? ((packed >> 5) / PRISM_LEVELS) * prismGain * (0.88 + 0.12 * wAura) : 0;
          if (isLight) {
            alpha = M.min(
              0.88,
              alpha * (1 + (auraLiftScale + 0.72) * wAura * auraStrength + prismT * 0.62 + nebLiftScale * 0.66 * wNebC)
            );
          } else if (wAura > 0 || wNebC > 0) {
            alpha = M.min(1, alpha * (1 + auraLiftScale * wAura * auraStrength + nebLiftScale * wNebC));
          }
          const total = auraT + prismT + nebT;
          if (total > 0.0001) {
            const capped = M.min(RIPPLE.prismCap, total);
            const mixAmt = isLight ? M.min(0.96, capped * 1.36) : capped;
            if (auraT > 0) spectrumRgb(auraHue, auraTintRgb, !isLight, specCode);
            if (prismT > 0) spectrumRgb((packed & 31) / HUE_LEVELS, prismTintRgb, !isLight, specCode);
            const nr = wNeb > 0.0001 ? nebR / wNeb : 0;
            const ng = wNeb > 0.0001 ? nebG / wNeb : 0;
            const nb = wNeb > 0.0001 ? nebB / wNeb : 0;
            const tr = (auraTintRgb[0] * auraT + prismTintRgb[0] * prismT + nr * nebT) / total;
            const tg = (auraTintRgb[1] * auraT + prismTintRgb[1] * prismT + ng * nebT) / total;
            const tb = (auraTintRgb[2] * auraT + prismTintRgb[2] * prismT + nb * nebT) / total;
            cr += (tr - cr) * mixAmt;
            cg += (tg - cg) * mixAmt;
            cb += (tb - cb) * mixAmt;
          }
          const a8 = M.round(alpha * 256);
          const R = M.round(cr) & 255;
          const G = M.round(cg) & 255;
          const B = M.round(cb) & 255;
          const rgb = LITTLE_ENDIAN ? (B << 16) | (G << 8) | R : (R << 24) | (G << 16) | (B << 8);
          const dx0 = M.round(c * stepX);
          if (dx0 >= W) continue;
          const wCols = M.min(gw, W - dx0);
          const m0 = (data[at] % GLYPHS.length) * cellArea;
          let o = dy0 * W + dx0;
          for (let y = 0, m = m0; y < hRows; y++, m += gw, o += W) {
            for (let x = 0; x < wCols; x++) {
              const v = mask[m + x];
              if (v === 0) continue;
              const av = (v * a8) >> 8;
              pixels[o + x] = LITTLE_ENDIAN ? ((av << 24) | rgb) >>> 0 : (rgb | av) >>> 0;
            }
          }
        }
      }
      ctx.putImageData(image, 0, 0);
    },
    dispose() {},
  };
  return api2d;
}

export interface GlyphFieldController {
  mode: 'webgl2' | '2d' | 'none';
  resize: (nextCols: number, nextRows: number, nextWaves: WaveField) => boolean;
  invalidate: () => void;
  busy: () => boolean;
  triggerLiftoffBurst: (normX?: number, normY?: number) => boolean;
  triggerTideSwell: () => boolean;
  draw: (now: number, palette: GlyphFieldPalette, still?: boolean) => void;
  dispose: () => void;
}

export function createGlyphField(
  canvas: HTMLCanvasElement,
  columnsIn: number,
  rowsIn: number,
  wavesIn: WaveField
): GlyphFieldController {
  let columns = clampDim(columnsIn);
  let rows = clampDim(rowsIn);
  let waves = wavesIn;
  const renderer =
    columns > 0 && rows > 0
      ? createWebGL2FieldRenderer(canvas, columns, rows) || create2DFieldRenderer(canvas, columns, rows)
      : null;
  const isGpuMod = Boolean(renderer && renderer.gpuIdleMod);
  const { cellWidth, cellHeight } = RIPPLE;

  let cells = 0;
  let glow = new Float32Array(0);
  let patch = new Float32Array(0);
  let glyphs = new Uint8Array(0);
  let edge = new Float32Array(0);
  let mask = new Float32Array(0);
  let breathSin = new Float32Array(0);
  let breathCos = new Float32Array(0);
  let wasLit = new Uint8Array(0);
  let colClouds: Array<Float32Array | null> = [];
  const cloudColumns = new Map<number, Float32Array>();

  const nebulaState: NebulaLobe[] = [
    { x: 0, y: 0, radius: 1, strength: 0, hue: 0 },
    { x: 0, y: 0, radius: 1, strength: 0, hue: 0 },
    { x: 0, y: 0, radius: 1, strength: 0, hue: 0 },
  ];

  const effective: EffectiveFieldPalette = {
    dark: true,
    ink: [146, 148, 156],
    wave: [214, 218, 228],
    fontFamily: '"JetBrains Mono", ui-monospace, monospace',
    aura: null,
    nebula: nebulaState,
    prismStrength: 1,
    auraPhase: 0,
    ambientIntensity: 1,
    spectrumCode: 0,
    alphaScale: 1,
    nebulaLiftScale: 1,
    auraLiftScale: 1,
    cloudDriftPx: 0,
    breathSinW: 0,
    breathCosW: 1,
  };

  let lastIdleRefreshMs = -Infinity;
  let lastIdleDark: boolean | null = null;
  let lastIdleAlphaScale = -1;
  let lastTick = -1;
  let lastDrift = -1;
  let lastDraw = -Infinity;
  let glowing = false;
  let prismBurst = 0;
  let stale = true;

  function initGrid(cN: number, rN: number) {
    columns = clampDim(cN);
    rows = clampDim(rN);
    cells = columns * rows;
    glow = new Float32Array(cells);
    patch = new Float32Array(cells);
    glyphs = new Uint8Array(cells);
    edge = new Float32Array(cells);
    mask = new Float32Array(cells);
    breathSin = new Float32Array(cells);
    breathCos = new Float32Array(cells);
    wasLit = new Uint8Array(cells);
    colClouds = new Array(M.max(0, columns)).fill(null);
    cloudColumns.clear();
    lastTick = -1;
    lastDrift = -1;
    lastIdleRefreshMs = -Infinity;
    glowing = false;
    stale = true;
    const featherCols = M.max(1, columns * RIPPLE.edgeFeather);
    const featherRows = M.max(1, rows * RIPPLE.edgeFeather);
    for (let row = 0; row < rows; row++) {
      const y = row * cellHeight + cellHeight / 2;
      const ey = smooth((M.min(row, rows - 1 - row) + 0.5) / featherRows);
      const rowBase = row * columns;
      for (let column = 0; column < columns; column++) {
        const cell = rowBase + column;
        const x = column * cellWidth + cellWidth / 2;
        patch[cell] = patchClear(x, y);
        const ex = smooth((M.min(column, columns - 1 - column) + 0.5) / featherCols);
        edge[cell] = mask[cell] = ex * ey;
        const phase = fractalNoise(x / RIPPLE.breathScale + 53, y / RIPPLE.breathScale + 71) * TAU * 1.7;
        breathSin[cell] = M.sin(phase);
        breathCos[cell] = M.cos(phase);
      }
    }
  }
  initGrid(columns, rows);

  const onContextLost = (e: Event) => {
    e.preventDefault();
  };
  const onContextRestored = () => {
    try {
      renderer?.build();
    } catch {
      // ignore
    }
    stale = true;
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  function cloudColumn(absolute: number): Float32Array {
    let col = cloudColumns.get(absolute);
    if (!col) {
      col = new Float32Array(rows);
      for (let row = 0; row < rows; row++) {
        col[row] = cloudClear(absolute * cellWidth + cellWidth / 2, row * cellHeight + cellHeight / 2);
      }
      cloudColumns.set(absolute, col);
    }
    return col;
  }

  function prepareEffective(pal: GlyphFieldPalette, seconds: number, still: boolean): EffectiveFieldPalette {
    const dark = pal.dark;
    const specCode = pal.spectrumCode;
    const ambient = clampFinite(pal.ambientIntensity, 1, 0, 1);
    const useCoolLightMix = !dark && (specCode === 0 || specCode === 2);
    const mix = useCoolLightMix ? RIPPLE.lightCoolMix : 0;
    for (let i = 0; i < 3; i++) {
      effective.ink[i] = M.round(pal.ink[i] + (RIPPLE.lightInkCool[i] - pal.ink[i]) * mix);
      effective.wave[i] = M.round(pal.wave[i] + (RIPPLE.lightWaveCool[i] - pal.wave[i]) * mix * 0.65);
    }
    effective.dark = dark;
    effective.fontFamily = pal.fontFamily || '"JetBrains Mono", ui-monospace, monospace';
    effective.aura = ambient <= 0.001 ? null : pal.aura || null;
    effective.ambientIntensity = ambient;
    effective.spectrumCode = specCode;
    effective.alphaScale = clampFinite(pal.alphaScale, 1, 0, 1.5);
    effective.nebulaLiftScale = 1;
    effective.auraLiftScale = 1;
    effective.nebula =
      pal.nebula === false || ambient <= 0.001
        ? null
        : computeNebulaLobes(seconds, columns * cellWidth, rows * cellHeight, still, nebulaState);
    effective.prismStrength = clampFinite(pal.prismStrength, 1, 0, 1) * ambient;
    const ph = seconds * 0.12;
    effective.auraPhase = ph - M.floor(ph);
    return effective;
  }

  return {
    mode: renderer ? renderer.mode : 'none',
    invalidate() {
      stale = true;
    },
    busy: () => Boolean(waves.active()) || glowing || prismBurst > 0,
    resize(nextCols, nextRows, nextWaves) {
      waves = nextWaves;
      const nc = clampDim(nextCols);
      const nr = clampDim(nextRows);
      if (!renderer || nc <= 0 || nr <= 0) return false;
      if (nc === columns && nr === rows) {
        stale = true;
        return true;
      }
      if (!renderer.resize(nc, nr)) return false;
      initGrid(nc, nr);
      return true;
    },
    triggerLiftoffBurst(normX = 0.5, normY = 0.72) {
      if (columns <= 0 || rows <= 0) return false;
      const col = M.max(0, M.min(columns - 1, M.round(clampFinite(normX, 0.5, 0, 1) * (columns - 1))));
      const row = M.max(0, M.min(rows - 1, M.round(clampFinite(normY, 0.72, 0, 1) * (rows - 1))));
      waves.disturb(col, row, {
        amplitudeScale: 1.55,
        radiusScale: 1.45,
        duration: 0.42,
        frequency: 6.4,
        loadWeight: 0.22,
      });
      waves.disturb(col, M.max(0, row - 1), {
        amplitudeScale: 1.28,
        radiusScale: 2.35,
        duration: 0.56,
        frequency: 4.5,
        delay: 0.035,
        loadWeight: 0.22,
      });
      prismBurst = 1;
      stale = true;
      return true;
    },
    triggerTideSwell() {
      if (columns <= 0 || rows <= 0) return false;
      const baseRow = M.max(0, rows - 1 - M.min(2, M.floor(rows * 0.06)));
      for (const [nx, delay, amplitudeScale, radiusScale, duration, frequency] of [
        [0.5, 0, 0.78, 1.32, 0.62, 3.2],
        [0.22, 0.07, 0.66, 1.18, 0.6, 3.1],
        [0.78, 0.14, 0.66, 1.18, 0.6, 3.1],
      ]) {
        waves.disturb(M.max(0, M.min(columns - 1, M.round(nx * (columns - 1)))), baseRow, {
          amplitudeScale,
          radiusScale,
          duration,
          frequency,
          delay,
          loadWeight: 0.16,
        });
      }
      stale = true;
      return true;
    },
    draw(now, pal, still = false) {
      if (columns <= 0 || rows <= 0 || !renderer) return;
      const rawDt = lastDraw > -Infinity ? M.max(0, (now - lastDraw) / 1000) : 0;
      const seconds = still ? 0 : now / 1000;
      const eff = prepareEffective(pal, seconds, still);
      const burst = prismBurst;
      if (burst > 0) {
        eff.prismStrength = M.min(1.35, M.max(eff.prismStrength, 0.96) + 0.34 * burst);
      }
      const tick = still ? 0 : M.floor((now / 1000) * RIPPLE.changeRate);
      const waveActive = waves.active();
      const omega = (TAU / RIPPLE.breathPeriod) * seconds;
      const bs = M.sin(omega);
      const bc = M.cos(omega);
      eff.cloudDriftPx = seconds * RIPPLE.cloudDrift;
      eff.breathSinW = bs;
      eff.breathCosW = bc;

      const idleUploadGap = isGpuMod ? RIPPLE.idleUploadMs : RIPPLE.nebulaFrameMs;
      const needIdleRefresh =
        stale ||
        tick !== lastTick ||
        eff.dark !== lastIdleDark ||
        eff.alphaScale !== lastIdleAlphaScale ||
        !isGpuMod ||
        M.abs(now - lastIdleRefreshMs) >= idleUploadGap;
      const curDpr = canvas.width / M.max(1, columns * cellWidth);

      if (isGpuMod && !needIdleRefresh && !waveActive && !glowing && burst <= 0) {
        renderer.draw(eff, curDpr, false);
        lastDraw = now;
        return;
      }

      if (tick !== lastTick) {
        for (let row = 0; row < rows; row++) {
          for (let column = 0; column < columns; column++) {
            glyphs[row * columns + column] = glyphIndex(column, row, tick);
          }
        }
      }

      const needCpuCloud = !isGpuMod || waveActive || glowing || burst > 0;
      const drift = needCpuCloud ? M.floor((seconds * RIPPLE.cloudDrift) / cellWidth) : 0;
      if (needIdleRefresh) {
        if (needCpuCloud) {
          for (const abs of cloudColumns.keys()) {
            if (abs < drift) cloudColumns.delete(abs);
          }
        }
        lastIdleRefreshMs = now;
        lastIdleDark = eff.dark;
        lastIdleAlphaScale = eff.alphaScale;
      }

      const decay = still ? 0 : rawDt > 0 ? M.exp(-rawDt / RIPPLE.glowDecay) : waveActive ? 1 : 0.88;
      const idleAlpha = eff.dark ? RIPPLE.idleAlphaDark : RIPPLE.idleAlphaLight;
      const themeScale = (eff.dark ? 1 : RIPPLE.lightAlphaScale) * eff.alphaScale;
      const breathHalf = RIPPLE.breathDepth * 0.5;
      const cap = RIPPLE.waveAlphaCap;
      const slopeScaleSq = RIPPLE.prismSlopeScale * RIPPLE.prismSlopeScale;
      const prismThreshold = M.min(0.95, M.max(0, RIPPLE.prismThreshold * (1 - 0.38 * burst)));
      const prismThSq = prismThreshold * prismThreshold;
      const crestScale = 0.78 + 0.34 * burst;
      const bandScale = RIPPLE.prismBands / TAU;
      const invCap = 1 / cap;
      const inv2CellW = 1 / (2 * cellWidth);
      const inv2CellH = 1 / (2 * cellHeight);
      const invPrismSpan = 1 / M.max(1e-4, 1 - prismThreshold);
      const idleThemeScale = idleAlpha * themeScale;
      const height = waves.height;
      const { data } = renderer;

      if (needCpuCloud) {
        if (!isGpuMod) {
          for (let c = 0; c < columns; c++) colClouds[c] = cloudColumn(c + drift);
          lastDrift = drift;
        } else if (drift !== lastDrift) {
          colClouds.fill(null);
          lastDrift = drift;
        }
      }

      let brightest = 0;
      const qA = (a: number, t: number) => (a < t ? 0 : a >= 1 ? 255 : (a * 255 + 0.5) | 0);

      for (let row = 0; row < rows; row++) {
        const rowBase = row * columns;
        const hasAbove = row > 0;
        const hasBelow = row < rows - 1;
        for (let column = 0; column < columns; column++) {
          const cell = rowBase + column;
          const here = height[cell];
          const prevG = glow[cell];
          if (here === 0 && prevG === 0) {
            if (!needIdleRefresh && wasLit[cell] === 0) continue;
            wasLit[cell] = 0;
            let alpha: number;
            if (isGpuMod) {
              alpha = idleThemeScale * mask[cell];
            } else {
              const breath = 1 - breathHalf * (1 + bs * breathCos[cell] + bc * breathSin[cell]);
              const cc = colClouds[column] || (colClouds[column] = cloudColumn(column + drift));
              alpha = idleThemeScale * cc[row] * breath * mask[cell];
            }
            const at = cell << 2;
            data[at] = glyphs[cell];
            data[at + 1] = qA(alpha, isGpuMod ? 0.001 : INVISIBLE_ALPHA);
            data[at + 2] = 0;
            data[at + 3] = 0;
            continue;
          }
          const breath = 1 - breathHalf * (1 + bs * breathCos[cell] + bc * breathSin[cell]);
          const strength = here === 0 ? 0 : fTanh(RIPPLE.waveGain * (here < 0 ? -here : here));
          const decayed = prevG * decay;
          const shown = decayed > strength ? decayed : strength;
          const lit = shown < 0.01 ? 0 : shown;
          glow[cell] = lit;
          wasLit[cell] = lit > 0 ? 1 : 0;
          let alpha =
            isGpuMod && lit === 0
              ? idleAlpha
              : idleAlpha * (colClouds[column] || (colClouds[column] = cloudColumn(column + drift)))[row] * breath;
          let packed = 0;
          let waveMix = strength;
          if (lit > 0) {
            if (lit > brightest) brightest = lit;
            const rawRatio = patch[cell] * (lit * RIPPLE.glowAlpha + strength * RIPPLE.waveAlpha) * invCap;
            alpha += cap * fTanh(rawRatio);
            const sBoost = strength * 1.15;
            const lBoost = lit * 0.42;
            const mixRaw = sBoost > lBoost ? sBoost : lBoost;
            waveMix = mixRaw > 1 ? 1 : mixRaw;
            const left = column > 0 ? height[cell - 1] : here;
            const right = column < columns - 1 ? height[cell + 1] : here;
            const above = hasAbove ? height[cell - columns] : here;
            const below = hasBelow ? height[cell + columns] : here;
            const gx = (right - left) * inv2CellW;
            const gy = (below - above) * inv2CellH;
            const s2 = (gx * gx + gy * gy) * slopeScaleSq;
            let g = strength * crestScale;
            if (s2 > g * g && s2 > prismThSq) g = M.sqrt(s2);
            if (g > prismThreshold) {
              const amt = smooth((g - prismThreshold) * invPrismSpan);
              const level = M.round(amt * PRISM_LEVELS);
              if (level > 0) {
                let hue = M.atan2(gy, gx + 1e-6) * bandScale + fTanh(here * 2.4) * 0.3;
                hue -= M.floor(hue);
                packed = (level << 5) | (M.floor(hue * HUE_LEVELS) & 31);
              }
            }
          }
          alpha *= mask[cell] * themeScale;
          const at = cell << 2;
          data[at] = glyphs[cell];
          data[at + 1] = qA(alpha, isGpuMod && lit === 0 ? 0.001 : INVISIBLE_ALPHA);
          data[at + 2] = lit > 0 ? M.max(1, (waveMix * 255 + 0.5) | 0) : 0;
          data[at + 3] = packed;
        }
      }

      renderer.draw(eff, curDpr, true);
      if (burst > 0) {
        prismBurst = still ? 0 : burst * M.exp(-M.max(0.016, rawDt) / 0.38);
        if (prismBurst < 0.015) prismBurst = 0;
      }
      glowing = brightest > 0;
      if (!glowing && !waves.active()) {
        glow.fill(0);
        prismBurst = 0;
      }
      lastTick = tick;
      lastDraw = now;
      stale = false;
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      renderer?.dispose();
    },
  };
}

// ============================================================================
// 3. Exact Obsidian Prism Bottom Brand Horizon Glow (HORIZON_FRAGMENT_SHADER)
// ============================================================================

const HORIZON_FRAGMENT_SHADER = `#version 300 es
precision mediump float;
uniform highp vec2 uRes;
uniform float uDpr;
uniform highp float uTime;
uniform float uDark;
uniform float uReach;
uniform float uIntensity;
uniform float uPresence;
uniform float uPrism;
uniform float uSurge;
uniform float uSpeed;
uniform float uSpectrum;
uniform float uSemantic;
uniform vec4 uPre0;
uniform vec4 uPre1;
uniform vec4 uSpecModes;
uniform vec3 uBaseA;
uniform vec3 uBaseB;
uniform vec3 uPrismA;
uniform vec3 uPrismB;
uniform vec3 uLightA;
uniform vec3 uLightB;
uniform vec3 uSurgeLead;
uniform vec3 uChimeLead;
uniform vec3 uHotAnchor;
uniform vec3 uSemA;
uniform vec3 uSemB;
out vec4 outColor;

float hash(highp vec2 p) {
p = fract(p * vec2(123.34, 456.21));
p += dot(p, p + 45.32);
return fract(p.x * p.y);
}
float ign(highp vec2 p) {
return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
float noise(highp vec2 p) {
highp vec2 i = floor(p);
vec2 f = fract(p);
vec2 u = f * f * (3.0 - 2.0 * f);
return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(highp vec2 p) {
float v = 0.0, a = 0.5;
for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
return v;
}
float fbm3(highp vec2 p) {
float v = 0.0625, a = 0.5;
for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
return v;
}
float halftone(highp vec2 px, highp vec2 res, float y, highp float t, float cell, float msk) {
float persp = 1.0 / (0.55 + y);
highp vec2 g = vec2((px.x - res.x * 0.5) * persp, res.y * log(0.55 + y));
g.y += 10.0 * sin(g.x * 0.007 + t * 0.42) + 3.2 * sin(g.x * 0.019 - t * 0.28) - t * 1.5;
vec2 c = fract(g / cell) - 0.5;
float dist = length(c);
float aa = clamp(fwidth(dist) * 1.15, 0.035, 0.14);
float r = 0.08 + 0.16 * msk;
return (1.0 - smoothstep(r - aa, r + aa * 0.35, dist)) * msk;
}
const float INV_FIELD_NORM = 1.1304178;
const vec3 DEEP_SPACE_BLUE = vec3(0.059, 0.090, 0.227);
const vec3 ZENITH_BLUE = vec3(0.192, 0.525, 1.000);
const vec3 SKY_BLUE = vec3(0.361, 0.776, 0.988);
const vec3 HAZE_BLUE = vec3(0.733, 0.886, 1.000);
const vec3 PRISM_COBALT = vec3(0.259, 0.522, 0.957);
const vec3 PRISM_IRIS = vec3(0.608, 0.447, 0.796);
const vec3 DAY_COBALT = vec3(0.145, 0.388, 0.922);
const vec3 DAY_IRIS = vec3(0.486, 0.227, 0.929);
const vec3 DAY_CORAL = vec3(0.918, 0.263, 0.208);
const vec3 DAY_AMBER = vec3(0.851, 0.467, 0.024);
const vec3 DAY_CERULEAN = vec3(0.008, 0.518, 0.780);
const vec3 DAY_TERRACOTTA = vec3(0.761, 0.349, 0.204);
const vec3 DAY_SIENNA = vec3(0.635, 0.247, 0.141);
highp float sf(highp float t){return smoothstep(0.,1.,fract(t));}
highp vec3 lmix(highp vec3 a,highp vec3 b,highp float f){return sqrt(max(mix(a*a,b*b,clamp(f,0.,1.)),vec3(0.)));}
highp vec3 blueLoop(highp float x){
highp float t=fract(x)*4.,f=sf(t);
highp vec3 i=lmix(DEEP_SPACE_BLUE,ZENITH_BLUE,.84),c=lmix(SKY_BLUE,HAZE_BLUE,.35);
return t<1.?lmix(ZENITH_BLUE,i,f):t<2.?lmix(i,SKY_BLUE,f):t<3.?lmix(SKY_BLUE,c,f):lmix(c,ZENITH_BLUE,f);
}
highp vec3 prismLoop(highp float x){
highp float t=fract(x)*7.,f=sf(t);
highp vec3 cr=vec3(.94,.4,.48),am=vec3(.95,.64,.32);
return t<1.?lmix(PRISM_COBALT,PRISM_IRIS,f):t<2.?lmix(PRISM_IRIS,cr,f):t<3.?lmix(cr,am,f):t<4.?lmix(am,cr,f):t<5.?lmix(cr,PRISM_IRIS,f):t<6.?lmix(PRISM_IRIS,SKY_BLUE,f):lmix(SKY_BLUE,PRISM_COBALT,f);
}
highp vec3 neonLoop(highp float x){
highp float t=fract(x)*4.,f=sf(t);
highp vec3 m=vec3(.863,.361,.878);
return t<1.?lmix(SKY_BLUE,PRISM_IRIS,f):t<2.?lmix(PRISM_IRIS,m,f):t<3.?lmix(m,PRISM_COBALT,f):lmix(PRISM_COBALT,SKY_BLUE,f);
}
vec3 daylightInkLoop(float x){
float t=fract(x)*5.,f=sf(t);
return t<1.?mix(DAY_COBALT,DAY_IRIS,f):t<2.?mix(DAY_IRIS,DAY_CORAL,f):t<3.?mix(DAY_CORAL,DAY_AMBER,f):t<4.?mix(DAY_AMBER,DAY_CERULEAN,f):mix(DAY_CERULEAN,DAY_COBALT,f);
}
highp vec3 evalBaseDark(highp float ph){
return uSpecModes.x>.5?lmix(uBaseA,uBaseB,.5+.5*sin(ph*6.2831853)):blueLoop(ph);
}
highp vec3 evalPrismDark(highp float ph){
if(uSpecModes.y>.5)return uSpecModes.y>1.5?neonLoop(ph):lmix(uPrismA,uPrismB,.5+.5*sin(ph*6.2831853+1.1));
return prismLoop(ph);
}
vec3 evalInkLight(float ph,float washPh){
float m=uSpecModes.z;
if(m<.5)return daylightInkLoop(ph);
float w=.5+.5*sin(ph*6.2831853),sw=.5+.5*sin(washPh);
if(m<1.5)return mix(uLightA,uLightB,w);
if(m<2.5)return mix(DAY_TERRACOTTA,mix(DAY_AMBER,DAY_SIENNA,sw),.45+.45*w);
if(m<3.5)return mix(uLightA,uLightB,sw);
return mix(uLightA,uLightB,.5*(w+sw));
}
vec3 sm(vec3 a,float p){return uPre1.y>.001?mix(a,mix(uSemA,uSemB,.5+.5*sin(p*6.2831853)),uPre1.y):a;}
void main() {
highp vec2 uv = gl_FragCoord.xy / max(uRes, vec2(1.0));
float reach = max(uReach, 0.01);
float stretch = uPre1.w;
float surgeUp = max(uSurge, 0.0);
highp float y=uv.y/reach,yCut=y-.25*stretch;
if(yCut>1.6+.22*surgeUp){outColor=vec4(0.);return;}
highp float topFeather=1.-smoothstep(1.15+.14*surgeUp,1.58+.22*surgeUp,yCut),t=uTime;
highp float waveA=sin(uv.x*5.2-t*.68),waveB=sin(uv.x*8.6+t*.46+1.4),curtain=.5+.32*waveA+.18*waveB;
highp float xEdge=mix(.35,1.,smoothstep(0.,.3,uv.x)*(1.-smoothstep(.7,1.,uv.x))),jutWave=(waveA*.65+waveB*.35)*.24;
highp float hMin=max(y+stretch*(.36*(-.2975+jutWave)-.048125),0.);
highp float glowUpper=exp(-hMin*hMin*4.)*(.76+.42*curtain)*xEdge;
if(glowUpper * topFeather < 0.0008&&abs(uSurge)<.0001){outColor=vec4(0.);return;}
highp vec2 px=gl_FragCoord.xy/max(uDpr,.5),res=uRes/max(uDpr,.5),p=(px-res*.5)/max(res.y,1.);
highp vec2 q=p+.09*vec2(fbm3(p * 2.0+vec2(t*.16,0.)),fbm3(p * 2.0+vec2(3.1,-t*.13)))-.045;
highp float jut=(fbm3(vec2(px.x/220.+t*.18,t*.11))-.5)*.68+jutWave;
highp float h=max(y+stretch*(.36*jut+.11*(fbm3(vec2(px.x/90.-t*.21,t*.14+3.))-.5)),0.);
highp float glow=exp(-h*h*4.)*(.76+.42*curtain)*xEdge;
if (glow * topFeather < 0.0008 && abs(uSurge) < 0.0001) { outColor = vec4(0.0); return; }
highp float basePhase=px.x/max(res.x,1.)*.9+t*.15+.22*fbm3(q*1.5);
float semW=uPre1.y;
highp vec3 base=sm(evalBaseDark(basePhase),basePhase);
highp float n=fbm(q*3.+t*.16),field=(1.-exp(-1.8*glow*(.75+.45*n)))*INV_FIELD_NORM;
float effPrism = uPre1.z;
float pPhase = 0.0;
if (uDark <= 0.5 || effPrism > 0.0001 || abs(uSurge) > 0.0001) {
pPhase = uv.x * 1.18 - t * 0.18 + 0.28 * fbm3(q * 2.1 + vec2(0.0, t * 0.12)) + 0.14 * y;
}
vec3 dotPrismTint = vec3(0.0);
float dotPrismMix = 0.0, dotBoost = 0.0, surgeArc = 0.0, surgeDy = 0.0, chimeWave = 0.0, chimePhase = 0.0;
if (effPrism > 0.0001 || abs(uSurge) > 0.0001) {
vec3 pCol = sm(evalPrismDark(pPhase), pPhase);
if (effPrism > 0.0001) {
float wing=smoothstep(.04,.34,field)*(1.-.18*smoothstep(.76,.99,field)),caustics=.62+.38*smoothstep(-.24,.26,jut);
base = mix(base, pCol, clamp(effPrism * 1.45, 0.0, 1.0)) * (0.86 + 0.28 * wing * caustics);
dotPrismTint=pCol;dotPrismMix=clamp(effPrism*1.25*(.45+.55*caustics),0.,.78);
}
if (uSurge > 0.0001) {
float sp = clamp(uSurge, 0.0, 1.0), xRel = (uv.x - 0.5) * 2.0, xSpan = smoothstep(0.0, 0.22, uv.x) * (1.0 - smoothstep(0.78, 1.0, uv.x)), frontY = uPre0.y - 0.15 * xRel * xRel + 0.06 * jut, dy = y - frontY, arc = (dy >= 0.0 ? exp(-dy * dy * 24.0) : exp(-dy * dy * 5.2)) * uPre0.x * xSpan;
surgeArc = arc; surgeDy = dy - sp * 0.35;
vec3 surgeLead = sm(uSurgeLead, pPhase + 0.2), surgeTrail = sm(evalPrismDark(pPhase + surgeDy * 1.3), pPhase + surgeDy * 1.3), surgeCol = mix(surgeLead, surgeTrail, 0.62);
field = clamp(field + arc * 0.52, 0.0, 1.0);
base = mix(base, surgeCol, clamp(arc * 0.78, 0.0, 0.85));
dotBoost += arc * 0.58; dotPrismTint = mix(dotPrismTint, surgeCol, clamp(arc * 0.85, 0.0, 1.0)); dotPrismMix = max(dotPrismMix, clamp(arc * 0.82, 0.0, 0.85));
} else if (uSurge < -0.0001) {
float cp = clamp(-uSurge, 0.0, 1.0), rx = abs(uv.x - 0.5), dr = (rx - uPre0.y) / 0.135, hRip = exp(-dr * dr) + 0.32 * (1.0 - cp) * exp(-rx * rx * 18.0), dsy = y - uPre0.z, vSet = exp(-dsy * dsy * 13.5) * (1.0 - smoothstep(1.05, 1.35, y)), chime = hRip * vSet * uPre0.x;
chimeWave = chime; chimePhase = uv.x * 1.5 + rx * 2.0 - cp * 0.35;
vec3 chimeLead = sm(uChimeLead, chimePhase), chimeCol = mix(mix(chimeLead, evalPrismDark(chimePhase), 0.22), chimeLead, semW);
field = clamp(field + chime * 0.46, 0.0, 1.0);
base = mix(base, chimeCol, clamp(chime * 0.82, 0.0, 0.88));
dotBoost += chime * 0.42; dotPrismTint = mix(dotPrismTint, chimeCol, clamp(chime * 0.8, 0.0, 1.0)); dotPrismMix = max(dotPrismMix, clamp(chime * 0.75, 0.0, 0.82));
}
}
float hot = 0.75 * smoothstep(0.65, 1.0, field);
field *= topFeather;
dotBoost *= topFeather;
float band = smoothstep(0.3, 0.55, field) * (1.0 - smoothstep(0.7, 0.98, field));
float dotMsk = clamp(band * 0.8 * smoothstep(0.12, 0.32, -jut) + dotBoost, 0.0, 1.0);
float dA = dotMsk > 0.001 ? halftone(px, res, uv.y, t, 7.0, dotMsk) : 0.0;
float grain=hash(px+fract(t*7.)*91.)-.5;
vec3 c,dc;float a,da;
if(uDark>.5){
vec3 fill=base*(1.+.28*hot)*mix(.92,1.24,uIntensity);
c=fill+grain*.024;dc=min(fill*1.6,1.);
if(dotPrismMix>.0001)dc=mix(dc,min(dotPrismTint*1.22+.08,1.),dotPrismMix);
float breathMod=mix(.68,1.24,clamp(uIntensity,0.,1.));
a=clamp(field*.56*breathMod*uPresence,0.,1.);
da=clamp(dA*sqrt(a)*.78,0.,1.);
}else{
float washPh = uv.x * 3.1 + t * 0.48 + 1.3 * n;
vec3 prismInk = sm(evalInkLight(pPhase, washPh), pPhase);
vec3 washBase = sm(uSpecModes.w > 0.5 ? mix(DAY_COBALT, DAY_CERULEAN, 0.5 + 0.5 * sin(washPh)) : evalInkLight(basePhase, washPh), basePhase);
float causticsL = 0.48 + 0.52 * smoothstep(-0.24, 0.26, jut);
float dichroicW = clamp((0.48 + 0.46 * effPrism) * (0.58 + 0.42 * causticsL), 0.0, 0.94);
vec3 inkRgb = mix(washBase, prismInk, dichroicW);
if (surgeArc > 0.0001) {
vec3 surgeInk = sm(mix(washBase, evalInkLight(pPhase + surgeDy * 1.3, washPh), 0.68), pPhase + surgeDy * 1.3);
inkRgb = mix(inkRgb, surgeInk, clamp(surgeArc * 0.85, 0.0, 0.90));
} else if (chimeWave > 0.0001) {
vec3 chimeInk = sm(mix(washBase, evalInkLight(chimePhase, washPh), 0.45), chimePhase);
inkRgb = mix(inkRgb, chimeInk, clamp(chimeWave * 0.86, 0.0, 0.90));
}
vec3 hotAnchor = mix(uHotAnchor, washBase * 0.88, semW);
inkRgb = mix(inkRgb, hotAnchor, hot * 0.24);
c = clamp(inkRgb + grain * 0.022, 0.0, 1.0);
dc = clamp(mix(washBase * 0.86, prismInk * 0.92, clamp(0.26 + dotPrismMix * 0.68, 0.0, 0.90)), 0.0, 1.0);
float effPres = uPre0.w;
float washGain = mix(1.02, 1.62, clamp(uIntensity, 0.0, 1.0));
a = clamp(field * 0.66 * washGain * effPres, 0.0, 0.84);
da = clamp(dA * (0.52 + 0.44 * sqrt(a)) * effPres, 0.0, 0.88);
}
highp float outAlpha=clamp(a+da*(1.-a),0.,1.);
highp vec3 premulRgb=clamp(c,0.,1.)*a*(1.-da)+clamp(dc,0.,1.)*da;
if(outAlpha>.0006){
highp vec2 dp=gl_FragCoord.xy+fract(t*1.7)*vec2(37.,19.);
highp vec3 d3=vec3(ign(dp)-ign(dp.yx+vec2(11.3,27.1)),ign(dp+vec2(17.1,31.7))-ign(dp.yx+vec2(43.9,7.3)),ign(dp+vec2(53.3,13.9))-ign(dp.yx+vec2(29.7,61.1)));
highp float dF=smoothstep(.0006,.008,outAlpha);
outAlpha=clamp(outAlpha+d3.x*(.85/255.)*dF,0.,1.);
premulRgb=clamp(premulRgb+d3*(1.15/255.)*dF,vec3(0.),vec3(outAlpha));
}
outColor=clamp(vec4(premulRgb,outAlpha),0.,1.);
}`;

const _H_BASE_D: Array<[number, RGB, RGB]> = [
  [0, [0, 0, 0], [0, 0, 0]],
  [1, [0.67485, 0.35195, 0.25195], [0.851, 0.467, 0.341]],
  [0, [0, 0, 0], [0, 0, 0]],
  [1, [0.44, 0.36, 0.82], [0.608, 0.447, 0.796]],
  [1, [0.82, 0.545, 0.2], [0.949, 0.722, 0.294]],
  [1, [0.62, 0.659, 0.725], [0.847, 0.878, 0.929]],
  [0, [0, 0, 0], [0, 0, 0]],
];
const _H_PRISM_D: Array<[number, RGB, RGB]> = [
  [0, [0, 0, 0], [0, 0, 0]],
  [1, [0.851, 0.467, 0.341], [0.933, 0.682, 0.365]],
  [1, [0.259, 0.522, 0.957], [0.361, 0.776, 0.988]],
  [1, [0.608, 0.447, 0.796], [0.71, 0.56, 0.96]],
  [1, [0.949, 0.722, 0.294], [0.933, 0.682, 0.365]],
  [1, [0.62, 0.659, 0.725], [0.847, 0.878, 0.929]],
  [2, [0, 0, 0], [0, 0, 0]],
];
const _H_LIGHT: Array<[number, RGB, RGB]> = [
  [0, [0.145, 0.388, 0.922], [0.008, 0.518, 0.78]],
  [2, [0.761, 0.349, 0.204], [0.635, 0.247, 0.141]],
  [3, [0.145, 0.388, 0.922], [0.008, 0.518, 0.78]],
  [1, [0.486, 0.227, 0.929], [0.31, 0.275, 0.898]],
  [1, [0.851, 0.467, 0.024], [0.706, 0.325, 0.035]],
  [4, [0.267, 0.318, 0.4], [0.416, 0.475, 0.569]],
  [1, [0.851, 0.467, 0.024], [0.706, 0.325, 0.035]],
];
const _H_SEM_D: Record<number, [RGB, RGB]> = {
  1: [[0.949, 0.722, 0.294], [0.95985, 0.76155, 0.3591]],
  2: [[0.851, 0.345, 0.365], [0.7866, 0.301, 0.325]],
  3: [[0.314, 0.745, 0.576], [0.33186, 0.75678, 0.73256]],
};
const _H_SEM_L: Record<number, [RGB, RGB]> = {
  1: [[0.851, 0.467, 0.024], [0.793, 0.4102, 0.0284]],
  2: [[0.863, 0.149, 0.149], [0.77795, 0.13535, 0.13885]],
  3: [[0.02, 0.588, 0.412], [0.01496, 0.5586, 0.56656]],
};
const _HSL: Record<number, RGB> = { 0: [0.361, 0.776, 0.988], 1: [0.933, 0.682, 0.365], 5: [0.847, 0.878, 0.929] };
const _HCL: Record<number, RGB> = { 0: [0.839, 0.933, 1], 1: _HSL[1], 5: _HSL[5] };
const _HHA: Record<number, RGB> = { 0: [0.19956, 0.36224, 0.92312], 1: [0.635, 0.247, 0.141], 5: [0.267, 0.318, 0.4] };
const _HG3 = ['baseA', 'baseB', 'prismA', 'prismB', 'lightA', 'lightB', 'surgeLead', 'chimeLead', 'hotAnchor', 'semA', 'semB'] as const;
const _uCap = (k: string) => 'u' + k[0].toUpperCase() + k.slice(1);

function computeHorizonUniforms(
  dark: boolean,
  presence: number,
  prism: number,
  surge: number,
  speed: number,
  spectrumCode: number,
  semanticCode: number
) {
  const sp = surge > 1e-4 ? M.min(1, M.max(0, surge)) : 0;
  const cp = surge < -1e-4 ? M.min(1, M.max(0, -surge)) : 0;
  const p1m = sp > 0 ? M.pow(1 - sp, 1.45) : cp > 0 ? M.pow(1 - cp, 1.35) : 1;
  const sc = M.max(0, M.min(6, M.round(spectrumCode || 0)));
  const semId = M.floor((semanticCode || 0) + 0.001);
  const bd = _H_BASE_D[sc] || _H_BASE_D[0];
  const pd = _H_PRISM_D[sc] || _H_PRISM_D[0];
  const ld = _H_LIGHT[sc] || _H_LIGHT[0];
  const semPair = (dark ? _H_SEM_D : _H_SEM_L)[semId < 1.5 ? 1 : semId < 2.5 ? 2 : 3];
  return {
    pre0: [
      sp > 0 ? M.sin(sp * M.PI) * (1 - 0.32 * sp) : cp > 0 ? M.sin(cp * M.PI) * (1 - 0.28 * cp) : 0,
      sp > 0 ? 1.15 * (1 - p1m) : cp > 0 ? 0.04 + 0.43 * (1 - p1m) : 0,
      cp > 0 ? 0.7 * p1m + 0.04 : 0,
      M.pow(M.max(0, M.min(1, presence)), 0.68),
    ],
    pre1: [
      semId,
      semId > 0.5 ? M.max(0, M.min(1, 1 - (semanticCode - semId) / 0.98)) : 0,
      sc === 5 ? prism * 0.28 : prism,
      0.6 * (1 + 0.08 * (speed - 1)),
    ],
    modes: [bd[0], pd[0], ld[0], sc === 0 ? 1 : 0],
    baseA: bd[1],
    baseB: bd[2],
    prismA: pd[1],
    prismB: pd[2],
    lightA: ld[1],
    lightB: ld[2],
    surgeLead: _HSL[sc] || _HSL[0],
    chimeLead: _HCL[sc] || _HCL[0],
    hotAnchor: _HHA[sc] || _HHA[0],
    semA: semPair[0],
    semB: semPair[1],
  };
}

interface HorizonRenderer {
  mode: 'webgl2' | '2d';
  build: () => void;
  clear: () => void;
  draw: (
    w: number,
    h: number,
    dpr: number,
    timeSec: number,
    dark: boolean,
    intensity: number,
    presence: number,
    reach: number,
    prism: number,
    surge: number,
    speed: number,
    spectrumCode: number,
    semanticCode: number
  ) => void;
  dispose: () => void;
}

function createHorizonGLRenderer(canvas: HTMLCanvasElement): HorizonRenderer | null {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    preserveDrawingBuffer: false,
  });
  if (!gl || gl.isContextLost()) return null;

  let prog: WebGLProgram | null = null;
  let u: Record<string, WebGLUniformLocation | null> = {};
  const free = () => {
    if (prog) gl.deleteProgram(prog);
    prog = null;
  };

  function build() {
    free();
    const built = linkGlProgram(
      gl!,
      VERTEX_SHADER,
      HORIZON_FRAGMENT_SHADER,
      'uRes,uDpr,uTime,uDark,uReach,uIntensity,uPresence,uPrism,uSurge,uSpeed,uSpectrum,uSemantic,uPre0,uPre1,uSpecModes'
        .split(',')
        .concat(_HG3.map(_uCap))
    );
    prog = built.prog;
    u = built.u;
  }

  try {
    build();
  } catch {
    free();
    return null;
  }

  const u1 = (loc: WebGLUniformLocation | null, v: number) => {
    if (loc) gl.uniform1f(loc, v);
  };
  const u3 = (loc: WebGLUniformLocation | null, v: number[]) => {
    if (loc) gl.uniform3f(loc, v[0], v[1], v[2]);
  };
  const u4 = (loc: WebGLUniformLocation | null, v: number[]) => {
    if (loc) gl.uniform4f(loc, v[0], v[1], v[2], v[3]);
  };

  return {
    mode: 'webgl2',
    build,
    clear() {
      if (!prog || gl.isContextLost()) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    draw(w, h, dpr, timeSec, dark, intensity, presence, reach, prism, surge, speed, spectrumCode, semanticCode) {
      if (!prog || gl.isContextLost() || w <= 0 || h <= 0) return;
      const hu = computeHorizonUniforms(dark, presence, prism, surge, speed, spectrumCode, semanticCode);
      gl.viewport(0, 0, w, h);
      gl.useProgram(prog);
      gl.uniform2f(u.uRes, w, h);
      u1(u.uDpr, dpr);
      u1(u.uTime, timeSec);
      u1(u.uDark, dark ? 1 : 0);
      u1(u.uReach, reach);
      u1(u.uIntensity, intensity);
      u1(u.uPresence, presence);
      u1(u.uPrism, prism);
      u1(u.uSurge, surge);
      u1(u.uSpeed, speed);
      u1(u.uSpectrum, spectrumCode);
      u1(u.uSemantic, semanticCode);
      u4(u.uPre0, hu.pre0);
      u4(u.uPre1, hu.pre1);
      u4(u.uSpecModes, hu.modes);
      for (const k of _HG3) u3(u[_uCap(k)], hu[k]);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      free();
    },
  };
}

const HORIZON_PRISM_STOPS: RGB[] = [
  [66, 133, 244],
  [155, 114, 203],
  [234, 67, 53],
  [251, 188, 4],
  [92, 198, 252],
];
const HORIZON_DAYLIGHT_STOPS: RGB[] = [
  [37, 99, 235],
  [124, 58, 237],
  [234, 67, 53],
  [217, 119, 6],
  [2, 132, 199],
];
const _HP_IDX = [0, 1, 2, 3, 2, 1, 4];

function horizonPrismRgb(t: number, out: number[], dark: boolean) {
  const stops = dark ? HORIZON_PRISM_STOPS : HORIZON_DAYLIGHT_STOPS;
  const n = dark ? 7 : stops.length;
  let f = (t - M.floor(t)) * n;
  const i = M.min(n - 1, M.floor(f));
  f = smooth(f - i);
  const a = stops[dark ? _HP_IDX[i] : i];
  const b = stops[dark ? _HP_IDX[(i + 1) % n] : (i + 1) % n];
  for (let k = 0; k < 3; k++) out[k] = a[k] + (b[k] - a[k]) * f;
  return out;
}

function sampleHorizonTone2D(spectrumCode: number, semanticCode: number, dark: boolean, phase: number, out: number[]) {
  const w = 0.5 + 0.5 * M.sin(phase * TAU);
  const s = (r: number, g: number, b: number) => {
    out[0] = r;
    out[1] = g;
    out[2] = b;
    return out;
  };
  if (semanticCode === 1) return dark ? s(242 + 8 * w, 184 + 28 * w, 75 + 47 * w) : s(217 - 37 * w, 119 - 36 * w, 6 + 3 * w);
  if (semanticCode === 2) return dark ? s(217 - 41 * w, 88 - 28 * w, 93 - 25 * w) : s(220 - 62 * w, 38 - 10 * w, 38 - 8 * w);
  if (semanticCode >= 3) return dark ? s(80 + 12 * w, 190 + 8 * w, 147 + 105 * w) : s(5 - 3 * w, 150 - 18 * w, 105 + 94 * w);
  if (spectrumCode === 5) return dark ? s(158 + 58 * w, 168 + 56 * w, 185 + 52 * w) : s(68 + 38 * w, 81 + 40 * w, 102 + 43 * w);
  if (spectrumCode === 4) return dark ? s(209 + 33 * w, 139 + 45 * w, 51 + 24 * w) : s(217 - 37 * w, 119 - 36 * w, 6 + 3 * w);
  if (spectrumCode === 3) return dark ? s(112 + 69 * w, 92 + 51 * w, 209 + 36 * w) : s(124 - 45 * w, 58 + 12 * w, 237 - 8 * w);
  if (spectrumCode === 2) return dark ? s(49 + 43 * w, 134 + 64 * w, 255 - 3 * w) : s(37 - 35 * w, 99 + 33 * w, 235 - 36 * w);
  if (spectrumCode === 1) return dark ? s(168 + 64 * w, 86 + 72 * w, 58 + 35 * w) : s(194 - 28 * w, 89 + 16 * w, 52 - 22 * w);
  return horizonPrismRgb(phase, out, dark);
}

function createHorizon2DRenderer(canvas: HTMLCanvasElement): HorizonRenderer | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  let image: ImageData | null = null;
  let pixels: Uint32Array | null = null;
  const prismRgb = [0, 0, 0];
  const surgeRgb = [0, 0, 0];
  const toneRgb = [0, 0, 0];

  const ensureImage = (w: number, h: number) => {
    if (!image || image.width !== w || image.height !== h) {
      image = ctx.createImageData(w, h);
      pixels = new Uint32Array(image.data.buffer);
    }
  };

  return {
    mode: '2d',
    build() {},
    clear() {
      ctx.clearRect(0, 0, canvas.width || 0, canvas.height || 0);
    },
    draw(w, h, dpr, timeSec, dark, intensity, presence, reach, prism, surge, speed, spectrumCode, semanticCode) {
      if (!w || !h) return;
      ensureImage(w, h);
      if (!image || !pixels) return;
      pixels.fill(0);
      const cl01 = (v: number) => M.max(0, M.min(1, v));
      const cl255 = (v: number) => M.round(M.min(255, M.max(0, v))) & 255;
      const rEff = M.max(0.01, reach);
      const stretchScale = 1 + 0.08 * (speed - 1);
      const surgeUp = M.max(0, surge);
      const effPrism = spectrumCode === 5 ? prism * 0.28 : prism;
      const hasPrism = effPrism > 0.0001;
      const hasSurge = M.abs(surge) > 0.0001;
      const customMode = spectrumCode > 0 || semanticCode > 0;
      const dprS = M.max(0.5, dpr);
      const cssW = w / dprS;
      const cssH = h / dprS;
      const step = M.max(2, M.round(dpr * 2));
      const effPresL = dark ? presence : M.pow(cl01(presence), 0.68);
      const washGainL = dark ? 1 : 1.02 + 0.6 * cl01(intensity);
      const darkBreathMod = dark ? 0.68 + 0.56 * cl01(intensity) : 1;
      const sp0 = surge > 0.0001 ? M.min(1, surge) : 0;
      const cp0 = surge < -0.0001 ? M.min(1, -surge) : 0;
      const sEnv = sp0 ? M.sin(sp0 * M.PI) * (1 - 0.32 * sp0) : 0;
      const fY0 = sp0 ? 1.15 * (1 - M.pow(1 - sp0, 1.45)) : 0;
      const cEnv = cp0 ? M.sin(cp0 * M.PI) * (1 - 0.28 * cp0) : 0;
      const p1c = cp0 ? M.pow(1 - cp0, 1.35) : 1;
      const rR0 = 0.04 + 0.43 * (1 - p1c);
      const sY0 = 0.7 * p1c + 0.04;

      for (let py = 0; py < h; py += step) {
        const uvY = 1 - py / h;
        const yNorm = uvY / rEff;
        if (yNorm > 1.48 + 0.25 * surgeUp) continue;
        const persp = 1 / (0.55 + uvY);
        const gyBase = cssH * M.log(0.55 + uvY);
        for (let px = 0; px < w; px += step) {
          const uvX = px / w;
          const cssX = px / dprS;
          const waveA = M.sin(uvX * 5.2 - timeSec * 0.68);
          const waveB = M.sin(uvX * 8.6 + timeSec * 0.46 + 1.4);
          const curtain = 0.5 + 0.32 * waveA + 0.18 * waveB;
          const jut =
            (valueNoise(cssX / 220 + timeSec * 0.18, timeSec * 0.11) - 0.5) * 0.68 + (waveA * 0.65 + waveB * 0.35) * 0.24;
          const hJut = M.max(0, yNorm + 0.25 * stretchScale * jut);
          const edgeFade =
            uvX < 0.3 ? 0.35 + 0.65 * smooth(uvX / 0.3) : uvX > 0.7 ? 0.35 + 0.65 * smooth((1 - uvX) / 0.3) : 1;
          const gVal = M.exp(-hJut * hJut * 4) * (0.76 + 0.42 * curtain) * edgeFade;
          let field = dark ? M.min(1, gVal * 1.12 * darkBreathMod * presence) : M.min(1, gVal * 1.12);
          if (!hasSurge && (dark ? field < 0.008 : field * effPresL < 0.008)) continue;

          const mixSky = 0.5 + 0.5 * M.sin(uvX * 3.2 + timeSec * 0.48);
          const pPhase =
            uvX * 1.18 - timeSec * 0.18 + 0.28 * valueNoise(uvX * 3.1 + 1.7, yNorm * 1.6 - timeSec * 0.12) + 0.14 * yNorm;
          let baseR: number;
          let baseG: number;
          let baseB: number;
          let dotR = 0;
          let dotG = 0;
          let dotB = 0;
          if (dark) {
            if (customMode) {
              sampleHorizonTone2D(spectrumCode, semanticCode, true, uvX * 0.8 + timeSec * 0.12, toneRgb);
              baseR = toneRgb[0];
              baseG = toneRgb[1];
              baseB = toneRgb[2];
            } else {
              baseR = 49 + 43 * mixSky;
              baseG = 134 + 64 * mixSky;
              baseB = 255 - 3 * mixSky;
            }
          } else {
            if (customMode) {
              sampleHorizonTone2D(spectrumCode, semanticCode, false, pPhase, prismRgb);
              sampleHorizonTone2D(spectrumCode, semanticCode, false, uvX * 0.5 + timeSec * 0.08, toneRgb);
            } else {
              horizonPrismRgb(pPhase, prismRgb, false);
              toneRgb[0] = 37 - 35 * mixSky;
              toneRgb[1] = 99 + 33 * mixSky;
              toneRgb[2] = 235 - 36 * mixSky;
            }
            const causticsL = 0.48 + 0.52 * smooth((jut + 0.24) / 0.5);
            const ep2 = customMode ? effPrism : prism;
            const dW = M.min(0.94, (0.48 + 0.46 * ep2) * (0.58 + 0.42 * causticsL));
            baseR = toneRgb[0] + (prismRgb[0] - toneRgb[0]) * dW;
            baseG = toneRgb[1] + (prismRgb[1] - toneRgb[1]) * dW;
            baseB = toneRgb[2] + (prismRgb[2] - toneRgb[2]) * dW;
            const dm = M.min(0.9, 0.26 + ep2 * 0.64);
            dotR = (customMode ? toneRgb[0] * 0.86 : 32) * (1 - dm) + prismRgb[0] * 0.92 * dm;
            dotG = (customMode ? toneRgb[1] * 0.86 : 85) * (1 - dm) + prismRgb[1] * 0.92 * dm;
            dotB = (customMode ? toneRgb[2] * 0.86 : 202) * (1 - dm) + prismRgb[2] * 0.92 * dm;
          }

          let dotBoost = 0;
          if (hasPrism || hasSurge) {
            if (dark && hasPrism) {
              sampleHorizonTone2D(spectrumCode, semanticCode, true, pPhase + 0.18, prismRgb);
              const wP = M.min(
                0.92,
                (0.35 + 0.65 * effPrism) *
                  smooth((field - 0.04) / 0.32) *
                  (1 - 0.18 * smooth((field - 0.72) / 0.27)) *
                  (0.62 + 0.38 * smooth((jut + 0.24) / 0.5))
              );
              baseR += (prismRgb[0] - baseR) * wP;
              baseG += (prismRgb[1] - baseG) * wP;
              baseB += (prismRgb[2] - baseB) * wP;
            }
            if (sp0) {
              const xRel = (uvX - 0.5) * 2;
              const xSpan = smooth(uvX / 0.22) * (1 - smooth((uvX - 0.78) / 0.22));
              const dy = yNorm - (fY0 - 0.15 * xRel * xRel + 0.06 * jut);
              const arc = (dy >= 0 ? M.exp(-dy * dy * 24) : M.exp(-dy * dy * 5.2)) * sEnv * xSpan;
              field = M.min(1, field + arc * 0.52 * (dark ? presence : 1));
              sampleHorizonTone2D(spectrumCode, semanticCode, dark, pPhase + dy * 1.3 - sp0 * 0.35, surgeRgb);
              const wA = M.min(0.88, arc * 0.82);
              baseR += ((customMode ? surgeRgb[0] : dark ? 92 : 37) * 0.34 + surgeRgb[0] * 0.66 - baseR) * wA;
              baseG += ((customMode ? surgeRgb[1] : dark ? 198 : 99) * 0.34 + surgeRgb[1] * 0.66 - baseG) * wA;
              baseB += ((customMode ? surgeRgb[2] : dark ? 252 : 235) * 0.34 + surgeRgb[2] * 0.66 - baseB) * wA;
              dotBoost += arc * 0.58 * (dark ? presence : 1);
            } else if (cp0) {
              const rx = M.abs(uvX - 0.5);
              const dr = (rx - rR0) / 0.135;
              const dsy = yNorm - sY0;
              const chime =
                (M.exp(-dr * dr) + 0.32 * (1 - cp0) * M.exp(-M.min(40, rx * rx * 18))) *
                M.exp(-dsy * dsy * 13.5) *
                (1 - smooth((yNorm - 1.05) / 0.3)) *
                cEnv;
              field = M.min(1, field + chime * 0.46 * (dark ? presence : 1));
              sampleHorizonTone2D(spectrumCode, semanticCode, dark, uvX * 1.5 + rx * 2 - cp0 * 0.35, surgeRgb);
              const wC = M.min(0.88, chime * 0.84);
              baseR += ((customMode ? surgeRgb[0] : dark ? 214 * 0.78 + surgeRgb[0] * 0.22 : 2 * 0.55 + surgeRgb[0] * 0.45) - baseR) * wC;
              baseG += ((customMode ? surgeRgb[1] : dark ? 238 * 0.78 + surgeRgb[1] * 0.22 : 132 * 0.55 + surgeRgb[1] * 0.45) - baseG) * wC;
              baseB += ((customMode ? surgeRgb[2] : dark ? 255 * 0.78 + surgeRgb[2] * 0.22 : 199 * 0.55 + surgeRgb[2] * 0.45) - baseB) * wC;
              dotBoost += chime * 0.42 * (dark ? presence : 1);
            }
          }

          if (dark ? field < 0.008 : field * effPresL < 0.008) continue;
          const gx = (cssX - cssW * 0.5) * persp;
          const gy = gyBase + 10 * M.sin(gx * 0.007 + timeSec * 0.42) - timeSec * 1.4;
          const cX = gx / 7 - M.floor(gx / 7) - 0.5;
          const cY = gy / 7 - M.floor(gy / 7) - 0.5;
          const dist = M.sqrt(cX * cX + cY * cY);
          const band = M.min(1, smooth((field - 0.25) / 0.25) * (1 - smooth((field - 0.72) / 0.26)) + dotBoost);

          let fillA: number;
          let dotA: number;
          let R: number;
          let G: number;
          let B: number;
          if (dark) {
            dotA = dist < 0.26 ? (1 - smooth((dist - 0.12) / 0.14)) * band * 0.65 : 0;
            fillA = field * 0.48;
            const dL = spectrumCode === 5 ? 36 : 56;
            R = cl255(baseR + dotA * (spectrumCode === 5 ? 36 : 72));
            G = cl255(baseG + dotA * dL);
            B = cl255(baseB + dotA * (spectrumCode === 5 ? 38 : 24));
          } else {
            fillA = M.min(0.84, field * 0.66 * washGainL * effPresL);
            dotA = dist < 0.24 ? M.min(0.88, (1 - smooth((dist - 0.14) / 0.1)) * band * (0.52 + 0.44 * M.sqrt(fillA)) * effPresL) : 0;
            const hL = 0.24 * smooth((field - 0.65) / 0.35);
            const compA = fillA + dotA * (1 - fillA);
            if (compA <= 0.002) continue;
            const wF = (fillA * (1 - dotA)) / compA;
            const wD = dotA / compA;
            R = cl255((baseR * (1 - hL) + (customMode ? baseR * 0.85 : 46) * hL) * wF + dotR * wD);
            G = cl255((baseG * (1 - hL) + (customMode ? baseG * 0.85 : 92) * hL) * wF + dotG * wD);
            B = cl255((baseB * (1 - hL) + (customMode ? baseB * 0.85 : 235) * hL) * wF + dotB * wD);
          }

          const A = M.round(cl01(fillA + dotA * (1 - fillA)) * 255) & 255;
          if (A === 0) continue;
          const packed = LITTLE_ENDIAN
            ? ((A << 24) | (B << 16) | (G << 8) | R) >>> 0
            : ((R << 24) | (G << 16) | (B << 8) | A) >>> 0;
          for (let sy = 0; sy < step && py + sy < h; sy++) {
            for (let sx = 0, ro = (py + sy) * w + px; sx < step && px + sx < w; sx++) {
              pixels[ro + sx] = packed;
            }
          }
        }
      }
      ctx.putImageData(image, 0, 0);
    },
    dispose() {},
  };
}

export type HorizonPhase = 'idle' | 'start' | 'running' | 'complete' | 'error-halted';

export interface HorizonOptics {
  strength: number;
  reach: number;
  prism: number;
  surge: number;
  speed: number;
  semantic: string;
}

const CONV_AURA_HEIGHT_RATIO = 0.36;
const scaleConvReach = (r: number) => M.max(0.14, M.min(0.96, +(r / CONV_AURA_HEIGHT_RATIO).toFixed(4)));

// Exact port of conv-aura.js computeConvAuraOptics (using Obsidian Prism's 'balanced' dark aura preset!)
export function computeHorizonOptics(
  phase: HorizonPhase,
  phaseAt: number,
  now: number,
  dark: boolean,
  isRunning: boolean
): HorizonOptics {
  const idleStr = dark ? 0.48 : 0.56;
  const runBase = dark ? 0.66 : 0.72;
  const peakStr = dark ? 0.84 : 0.86;
  const idlePrism = dark ? 0.48 : 0.38;
  const runPrism = dark ? 0.82 : 0.76;
  const idleReach = dark ? 0.21 : 0.20;
  const runReach = dark ? 0.27 : 0.26;
  const prog = (ms: number) => M.max(0, M.min(1, (now - phaseAt) / ms));
  const ep = (ms: number, pw: number) => 1 - M.pow(1 - prog(ms), pw);

  if (phase === 'start') {
    const p = prog(1150);
    const s = M.sin(p * M.PI);
    const endStr = isRunning ? runBase : idleStr;
    const endReach = isRunning ? runReach : idleReach;
    const rawReach = p <= 0.5 ? idleReach + (0.31 - idleReach) * s : endReach + (0.31 - endReach) * s;
    const endPrism = isRunning ? runPrism : idlePrism;
    const settleEase = M.pow(p, 2.4);
    const endSpeed = isRunning ? 1.45 : 0.78;
    return {
      strength: p <= 0.5 ? idleStr + (peakStr - idleStr) * s : endStr + (peakStr - endStr) * s,
      reach: scaleConvReach(rawReach),
      prism: p <= 0.5 ? idlePrism + (0.82 - idlePrism) * s : endPrism + (0.82 - endPrism) * s,
      surge: 0.54 * (1 - 0.32 * settleEase),
      speed: 1.95 - (1.95 - endSpeed) * settleEase,
      semantic: 'none',
    };
  }
  if (phase === 'running') {
    return {
      strength: runBase + (dark ? 0.045 : 0.055) * M.sin(now * 0.0021),
      reach: scaleConvReach(runReach),
      prism: runPrism,
      surge: 0.04 * (1 + M.sin(now * 0.0016)),
      speed: 1.45,
      semantic: 'none',
    };
  }
  if (phase === 'complete') {
    const ease = ep(1400, 2.1);
    const startStr = dark ? 0.64 : 0.76;
    return {
      strength: startStr + (idleStr - startStr) * ease,
      reach: scaleConvReach(0.28 + (idleReach - 0.28) * ease),
      prism: 0.8 + (idlePrism - 0.8) * ease,
      surge: -0.44 * (1 - ease * 0.85),
      speed: 1.45 + (0.78 - 1.45) * ease,
      semantic: 'none',
    };
  }
  if (phase === 'error-halted') {
    const ease = ep(900, 2.2);
    const peakErr = dark ? 0.54 : 0.62;
    return {
      strength: peakErr * (1 - ease * 0.7) + idleStr * ease * 0.7,
      reach: scaleConvReach(0.24 - 0.05 * ease),
      prism: 0.38 * (1 - ease),
      surge: -0.44 * (1 - ease),
      speed: 0.9 * (1 - 0.5 * ease),
      semantic: 'error-halted',
    };
  }
  return {
    strength: idleStr + (dark ? 0.036 : 0.044) * M.sin(now * 0.0018),
    reach: scaleConvReach(idleReach),
    prism: idlePrism,
    surge: 0,
    speed: 0.78,
    semantic: 'none',
  };
}

export interface BrandHorizonController {
  mode: 'webgl2' | '2d' | 'none';
  resize: (cssW: number, cssH: number, dpr?: number) => void;
  clear: () => void;
  draw: (
    nowMs: number,
    dark: boolean,
    optics: HorizonOptics,
    spectrumCode: number,
    ambientIntensity?: number,
    still?: boolean
  ) => void;
  dispose: () => void;
}

export function mountBrandHorizonGlow(canvas: HTMLCanvasElement): BrandHorizonController {
  const ren = createHorizonGLRenderer(canvas) || createHorizon2DRenderer(canvas);
  let cssW = 0;
  let cssH = 0;
  let dpr = 0.72;
  let startMs: number | null = null;
  let lastClk: number | null = null;
  let flowSec = 2.4;
  let semMix = 0;
  let holdSem = 0;

  const onCL = (e: Event) => e.preventDefault();
  const onCR = () => {
    try {
      ren?.build();
    } catch {
      // ignore
    }
  };
  canvas.addEventListener('webglcontextlost', onCL);
  canvas.addEventListener('webglcontextrestored', onCR);

  return {
    mode: ren ? ren.mode : 'none',
    resize(w, h, ndIn = 0.72) {
      const nw = M.max(0, M.round(w));
      const nh = M.max(0, M.round(h));
      const maxDpr = ren?.mode === 'webgl2' ? 1.25 : 0.65;
      const nd = M.max(0.45, M.min(maxDpr, ndIn));
      const pw = M.max(1, M.round(nw * nd));
      const ph = M.max(1, M.round(nh * nd));
      if (nw !== cssW || nh !== cssH || nd !== dpr || canvas.width !== pw || canvas.height !== ph) {
        cssW = nw;
        cssH = nh;
        dpr = nd;
        if (nw > 0 && nh > 0) {
          canvas.width = pw;
          canvas.height = ph;
        }
      }
    },
    clear() {
      ren?.clear();
    },
    draw(nowMs, dark, optics, spectrumCode, ambientIntensity = 1, still = false) {
      if (!ren || canvas.width <= 0 || canvas.height <= 0) return;
      const amb = clampFinite(ambientIntensity, 1, 0, 1);
      const str = clampFinite(optics.strength, 0.5, 0, 1) * amb;
      if (amb <= 0 || str <= 0) {
        ren.clear();
        return;
      }
      if (startMs === null) startMs = nowMs;
      let dt = 0;
      if (still) {
        lastClk = nowMs;
      } else if (lastClk === null || nowMs < lastClk) {
        lastClk = nowMs;
      } else {
        dt = M.min(0.25, M.max(0, (nowMs - lastClk) / 1000));
        lastClk = nowMs;
        flowSec += dt * optics.speed;
      }

      const semC = resolveSemanticCode(optics.semantic);
      if (semC > 0) holdSem = semC;
      if (still) {
        semMix = semC > 0 ? 1 : 0;
      } else {
        const tgt = semC > 0 ? 1 : 0;
        semMix += (tgt - semMix) * M.min(1, M.max(0.04, dt / 0.45));
        if (M.abs(tgt - semMix) < 0.01) semMix = tgt;
      }
      const effSem = holdSem > 0 && semMix > 0.005 ? holdSem + (1 - semMix) * 0.98 : 0;
      const breath = still ? 0.64 : 0.52 + 0.24 * M.sin(flowSec * 1.15) + 0.06 * M.sin(flowSec * 2.05 + 0.9);
      const inten = breath * (0.58 + 0.42 * str);
      const pres = str >= 0.999 ? 1 : M.pow(str, 0.78);

      ren.draw(
        canvas.width,
        canvas.height,
        dpr,
        12 + flowSec,
        dark,
        inten,
        pres,
        optics.reach,
        optics.prism,
        optics.surge,
        optics.speed,
        spectrumCode,
        effSem
      );
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', onCL);
      canvas.removeEventListener('webglcontextrestored', onCR);
      ren?.dispose();
    },
  };
}
