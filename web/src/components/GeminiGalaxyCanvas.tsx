import React, { useEffect, useRef } from 'react';

export interface GalaxySatellite {
  id: string;
  title: string;
  color: string;
}

interface GeminiGalaxyCanvasProps {
  phase: 'idle' | 'thinking' | 'streaming' | 'collab';
  mode: 'light' | 'dark';
  palette: 'obsidian' | 'warm';
  paused: boolean;
  satellites: GalaxySatellite[];
  streamLen: number;
  shockwaveSeq: number;
  hostRef: React.RefObject<HTMLElement | null>;
}

// ============================================================================
// Pass 1: Volumetric 5-Octave Spiral Nebula, Dedicated Light-Mode Twilight-Sapphire
//         Crystal Basin + Dark-Mode HDR Cosmos, Optical Twin Stars (Castor & Pollux),
//         Tidal Light Bridge, Shooting Meteors, Subtle Gemini Constellation & Ripples
// ============================================================================

const QUAD_VS = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2(-1.0,  1.0),
  vec2( 1.0,  1.0)
);
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const NEBULA_FS = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uTime;
uniform vec2 uTilt;
uniform float uDark;       // 1.0 dark, 0.0 light
uniform float uWarm;       // 1.0 warm palette, 0.0 obsidian/crystal
uniform float uPhase;      // 0 idle, 1 thinking, 2 streaming, 3 collab
uniform vec2 uRipplePos;
uniform float uRippleAge;
uniform vec2 uPointer;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = rot * p * 2.04 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return v;
}

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

// Optical telescope star renderer with razor-thin diffraction needles + incandescent pinpoint core
void evalOpticalStar(
  vec2 p,
  vec2 center,
  float size,
  vec3 tint,
  vec3 fringe,
  float rotAng,
  out vec3 outEmission,
  out float outCore
) {
  vec2 d = p - center;
  float dist = length(d);

  float c = cos(rotAng);
  float s = sin(rotAng);
  vec2 rd = vec2(d.x * c - d.y * s, d.x * s + d.y * c);
  vec2 dd = vec2(rd.x + rd.y, rd.y - rd.x) * 0.70710678;

  float core = (size * size * 0.017) / (dist * dist + size * size * 0.0072);
  outCore = clamp(core, 0.0, 2.5);

  float halo = exp(-dist / (size * 0.96)) * 0.74 + exp(-dist / (size * 2.35)) * 0.22;

  float spikeLen = size * 3.05;
  float spikeW = size * 0.032;
  float spH = exp(-abs(rd.y) / (spikeW * (0.40 + dist * 2.35))) * exp(-abs(rd.x) / spikeLen);
  float spV = exp(-abs(rd.x) / (spikeW * (0.40 + dist * 2.35))) * exp(-abs(rd.y) / spikeLen);

  float diagLen = size * 1.18;
  float diagW = size * 0.024;
  float spD1 = exp(-abs(dd.y) / (diagW * (0.48 + dist * 3.1))) * exp(-abs(dd.x) / diagLen);
  float spD2 = exp(-abs(dd.x) / (diagW * (0.48 + dist * 3.1))) * exp(-abs(dd.y) / diagLen);

  float spikes = (spH + spV) * 0.94 + (spD1 + spD2) * 0.34;
  vec3 hue = mix(fringe, tint, clamp(halo * 1.45 + spikes * 0.55, 0.0, 1.0));
  outEmission = hue * (halo + spikes);
}

// Analytical GPU Shooting Star / Meteor streaking smoothly across open sky
float evalMeteor(vec2 p, float time, float period, float phaseOff, vec2 startPos, vec2 dir, float travelLen, float tailLen) {
  float cyc = mod(time + phaseOff, period);
  float dur = 1.05;
  if (cyc > dur) return 0.0;
  float u = cyc / dur;
  float env = sin(u * 3.1415926);
  vec2 head = startPos + dir * (u * travelLen);
  vec2 tail = head - dir * (tailLen * (0.35 + 0.65 * env));
  vec2 pa = p - tail;
  vec2 ba = head - tail;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  float d = length(pa - ba * h);
  float streak = exp(-d * (220.0 - h * 95.0)) * pow(h, 2.2) * env;
  float headGlow = exp(-length(p - head) * 105.0) * env * 1.4;
  return streak + headGlow;
}

void main() {
  vec2 aspect = vec2(uRes.x / max(uRes.y, 1.0), 1.0);
  vec2 centerUv = vec2(0.5 + uTilt.x * 0.022, 0.56 - uTilt.y * 0.018);
  vec2 p = (vUv - centerUv) * aspect;

  vec3 colA; // Castor primary
  vec3 colB; // Cyan-sky / warm highlight
  vec3 colC; // Pollux orchid-violet
  vec3 colD; // Champagne / amber starlight gold

  if (uWarm > 0.5) {
    if (uDark > 0.5) {
      colA = vec3(0.96, 0.54, 0.36);
      colB = vec3(1.00, 0.80, 0.52);
      colC = vec3(0.94, 0.48, 0.66);
      colD = vec3(0.42, 0.86, 0.96);
    } else {
      colA = vec3(0.86, 0.36, 0.20);
      colB = vec3(0.98, 0.62, 0.20);
      colC = vec3(0.62, 0.26, 0.82);
      colD = vec3(0.08, 0.64, 0.88);
    }
  } else {
    if (uDark > 0.5) {
      colA = vec3(0.24, 0.56, 1.00); // Electric sapphire
      colB = vec3(0.32, 0.88, 1.00); // Starlight cyan
      colC = vec3(0.66, 0.44, 1.00); // Royal iris
      colD = vec3(1.00, 0.80, 0.40); // Champagne gold
    } else {
      colA = vec3(0.18, 0.44, 0.98); // Vivid crystal cobalt
      colB = vec3(0.08, 0.72, 0.98); // Luminous turquoise-cyan
      colC = vec3(0.52, 0.26, 0.94); // Royal amethyst-iris
      colD = vec3(0.96, 0.62, 0.14); // Radiant starlight gold
    }
  }

  float isThink = step(0.5, uPhase) * step(uPhase, 1.5);
  float isStream = step(1.5, uPhase) * step(uPhase, 2.5);
  float isCollab = step(2.5, uPhase);

  // Gravitational lensing ripple from user click / launch
  vec2 rippleDelta = (vUv - uRipplePos) * aspect;
  float rippleDist = length(rippleDelta);
  float rippleRad = uRippleAge * 0.55;
  float rippleEnv = exp(-uRippleAge * 1.45) * exp(-pow((rippleDist - rippleRad) * 19.0, 2.0));
  vec2 lensedP = p + normalize(rippleDelta + 1e-4) * rippleEnv * 0.012;

  // Tilted 3D galactic plane projection
  float planeRot = -0.20 + uTilt.x * 0.14;
  float cr = cos(planeRot);
  float sr = sin(planeRot);
  vec2 rp = vec2(lensedP.x * cr - lensedP.y * sr, lensedP.x * sr + lensedP.y * cr);

  float incl = 0.48 + uTilt.y * 0.075;
  vec2 gp = vec2(rp.x, rp.y / incl);
  float r = length(gp);
  float ang = atan(gp.y, gp.x);

  float spin = uTime * (0.16 + isThink * 0.12 + isStream * 0.20 + isCollab * 0.08);
  float logR = log(max(r, 0.018));

  // Sculptural double logarithmic spiral arms + fine trailing ribbons
  float spMain = pow(0.5 + 0.5 * cos(ang * 2.0 - logR * 3.55 - spin), 2.9);
  float spSilk = pow(0.5 + 0.5 * cos(ang * 2.0 - logR * 3.55 - spin + 0.52), 4.6) * 0.58;
  float spOuter = pow(0.5 + 0.5 * cos(ang * 2.0 - logR * 3.55 - spin + 1.55), 3.8) * 0.34;

  // 5-octave curled filamentary FBM nebula + star-forming bright knots
  vec2 swirlUv = vec2(
    gp.x * cos(spin * 0.40) - gp.y * sin(spin * 0.40),
    gp.x * sin(spin * 0.40) + gp.y * cos(spin * 0.40)
  );
  float n1 = fbm(swirlUv * 4.2 + vec2(0.0, uTime * 0.035));
  float n2 = fbm(swirlUv * 8.4 + vec2(n1 * 1.45, -uTime * 0.055));
  float wisps = smoothstep(0.24, 0.88, n2);
  float starKnots = pow(smoothstep(0.58, 0.92, n2), 2.0) * spMain;

  float outerFade = smoothstep(0.72, 0.10, r) * smoothstep(0.88, 0.30, length(lensedP));
  float innerGlow = exp(-r * 4.2) * 0.72;
  float spiralEnergy = (spMain * (0.46 + 0.88 * wisps) + spSilk + spOuter * wisps) * outerFade * smoothstep(0.028, 0.11, r);

  float armMix = 0.5 + 0.5 * sin(ang - logR * 1.78 - spin * 0.5);
  vec3 armHue = mix(mix(colA, colB, 0.35 + 0.55 * n1), mix(colC, colD, 0.24 + 0.48 * n2), armMix);
  armHue = mix(armHue, colD, starKnots * 0.48); // Champagne star-forming knots
  vec3 coreHue = mix(colB, colC, 0.42);

  // Ultra-gossamer orbital light arcs
  float arc1 = exp(-pow(abs(r - 0.27) * 185.0, 2.0)) * smoothstep(0.18, 0.96, 0.5 + 0.5 * cos(ang * 2.0 - uTime * 0.85));
  float arc2 = exp(-pow(abs(r - 0.44) * 205.0, 2.0)) * smoothstep(0.22, 0.96, 0.5 + 0.5 * sin(ang - uTime * 0.52));
  float arcs = (arc1 * 0.42 + arc2 * 0.28) * outerFade;

  // Thinking harmonic wave
  float thinkWave = isThink * exp(-r * 2.4) * pow(0.5 + 0.5 * sin(r * 30.0 - uTime * 5.2), 4.5) * 0.38;

  // Subtle Outer Gemini Constellation Filaments (whisper-fine astrolabe geometry)
  float constGlow = 0.0;
  vec2 cNodes[6];
  float cRot = uTime * 0.035;
  float cc = cos(cRot);
  float cs = sin(cRot);
  vec2 rawN[6] = vec2[6](
    vec2(-0.42,  0.22),
    vec2(-0.24,  0.31),
    vec2(-0.52, -0.06),
    vec2( 0.40, -0.20),
    vec2( 0.26, -0.32),
    vec2( 0.54,  0.08)
  );
  for (int i = 0; i < 6; i++) {
    vec2 q = rawN[i];
    cNodes[i] = vec2(q.x * cc - q.y * cs, q.x * cs + q.y * cc) + uTilt * 0.014;
  }
  constGlow += exp(-sdSegment(lensedP, cNodes[0], cNodes[1]) * 310.0) * 0.22;
  constGlow += exp(-sdSegment(lensedP, cNodes[0], cNodes[2]) * 310.0) * 0.20;
  constGlow += exp(-sdSegment(lensedP, cNodes[3], cNodes[4]) * 310.0) * 0.22;
  constGlow += exp(-sdSegment(lensedP, cNodes[3], cNodes[5]) * 310.0) * 0.20;
  for (int i = 0; i < 6; i++) {
    float nTw = 0.55 + 0.45 * sin(uTime * 2.2 + float(i) * 1.3);
    constGlow += exp(-length(lensedP - cNodes[i]) * 115.0) * 0.55 * nTw;
  }
  constGlow *= (1.0 + isThink * 0.9);

  // Periodic Shooting Stars / Comets streaking organically across the wide starfield!
  float m1 = evalMeteor(lensedP, uTime, 4.6, 0.6, vec2(-0.58, 0.34), normalize(vec2(0.86, -0.44)), 0.78, 0.20);
  float m2 = evalMeteor(lensedP, uTime, 6.3, 2.9, vec2(0.54, 0.36), normalize(vec2(-0.82, -0.48)), 0.74, 0.18);
  float m3 = evalMeteor(lensedP, uTime, 7.9, 5.1, vec2(-0.48, -0.24), normalize(vec2(0.90, 0.32)), 0.82, 0.22);
  float meteors = m1 + m2 + m3;

  // Binary Twin Stars: Castor (α) & Pollux (β)
  float binSep = mix(0.118, 0.092, isThink) + 0.008 * sin(uTime * 0.85);
  float binAng = uTime * (0.40 + isThink * 0.36 + isStream * 0.44);
  vec2 castorG = vec2(cos(binAng), sin(binAng)) * binSep;
  vec2 polluxG = -castorG;

  vec2 cRp = vec2(castorG.x, castorG.y * incl);
  vec2 pRp = vec2(polluxG.x, polluxG.y * incl);
  vec2 castorP = vec2(cRp.x * cr + cRp.y * sr, -cRp.x * sr + cRp.y * cr);
  vec2 polluxP = vec2(pRp.x * cr + pRp.y * sr, -pRp.x * sr + pRp.y * cr);

  float cDepth = 1.0 + 0.13 * sin(binAng);
  float pDepth = 1.0 - 0.13 * sin(binAng);

  // Braided S-curve gravitational tidal bridge connecting Castor ↔ Pollux
  float bridgeVal = 0.0;
  vec2 prevPt = castorP;
  vec2 perpDir = normalize(vec2(-(polluxP.y - castorP.y), polluxP.x - castorP.x) + 1e-5);
  float bridgeAmp = 0.032 * (0.85 + 0.22 * sin(uTime * 1.8));
  for (int i = 1; i <= 10; i++) {
    float t = float(i) / 10.0;
    float sCurve = sin(t * 6.2831853 + uTime * 1.5) * sin(t * 3.1415926) * bridgeAmp;
    vec2 curPt = mix(castorP, polluxP, t) + perpDir * sCurve;
    float dSeg = sdSegment(lensedP, prevPt, curPt);
    float ribbon = exp(-dSeg * 145.0) * 0.82 + exp(-dSeg * 40.0) * 0.20;
    float flow = 0.62 + 0.38 * sin(t * 8.0 - uTime * 3.8);
    bridgeVal = max(bridgeVal, ribbon * flow);
    prevPt = curPt;
  }

  // Rightward streaming comet river during active streaming
  float streamRiver = 0.0;
  if (isStream > 0.5 && lensedP.x > 0.0) {
    float rx = lensedP.x;
    float curveY = 0.042 * sin(rx * 6.2 - uTime * 3.6) * smoothstep(0.0, 0.24, rx);
    float dy = abs(lensedP.y - curveY);
    float w = mix(0.012, 0.044, clamp(rx * 1.4, 0.0, 1.0));
    streamRiver = exp(-dy / w) * smoothstep(0.0, 0.10, rx) * smoothstep(1.12, 0.22, rx) * (0.65 + 0.35 * sin(rx * 20.0 - uTime * 8.5)) * 0.58;
  }

  // Evaluate Castor & Pollux optical diffraction stars
  vec3 castorEmit;
  float castorCore;
  evalOpticalStar(lensedP, castorP, 0.042 * cDepth, colB, colA, 0.14 + uTime * 0.038, castorEmit, castorCore);

  vec3 polluxEmit;
  float polluxCore;
  evalOpticalStar(lensedP, polluxP, 0.036 * pDepth, colC, colD, -0.16 - uTime * 0.032, polluxEmit, polluxCore);

  vec2 ptrDelta = (vUv - uPointer) * aspect;
  float ptrGlow = exp(-length(ptrDelta) * 8.5) * 0.12;

  float totalCore = castorCore + polluxCore;

  if (uDark > 0.5) {
    // =========================================================================
    // DARK MODE: Deep Cosmic HDR Additive Luminescence
    // =========================================================================
    vec3 energyRgb =
      armHue * spiralEnergy * 1.02 +
      coreHue * innerGlow * 0.62 +
      mix(colB, colC, 0.5) * (arcs + thinkWave + constGlow) * 0.72 +
      mix(colB, colC, 0.5) * bridgeVal * 0.88 +
      mix(colB, colD, 0.4) * (streamRiver + meteors * 0.95) +
      mix(colB, colC, 0.45) * rippleEnv * 0.78 +
      colB * ptrGlow +
      castorEmit +
      polluxEmit;

    vec3 rgb = energyRgb + vec3(1.0) * (totalCore * 0.95 + meteors * 0.55);
    rgb = rgb / (1.0 + rgb * 0.26);
    float alpha = clamp(max(rgb.r, max(rgb.g, rgb.b)) * 1.22, 0.0, 1.0);
    fragColor = vec4(rgb, alpha);
  } else {
    // =========================================================================
    // LIGHT MODE (Daylight Crystal / Warm Alabaster):
    // Dedicated "Twilight-Sapphire & Iridescent Crystal Nebula" Optical Pipeline!
    // Creates a feathered, borderless twilight-sapphire/indigo cosmic veil along
    // the spiral heart so bright white-hot twin stars, diffraction spikes, tidal
    // starlight, and golden knots achieve jewel-like contrast on bright porcelain!
    // =========================================================================
    vec3 twilightDeep = uWarm > 0.5
      ? vec3(0.24, 0.14, 0.30)  // Deep plum-umber twilight
      : vec3(0.08, 0.17, 0.46); // Royal midnight-sapphire crystal
    vec3 twilightMid = uWarm > 0.5
      ? vec3(0.68, 0.28, 0.26)
      : vec3(0.24, 0.22, 0.68); // Deep imperial iris-cobalt

    // Organic, FBM-feathered twilight cosmic basin following the tilted galaxy silhouette
    float basinShape = exp(-r * r * 7.8) * (0.68 + 0.38 * n1) + spiralEnergy * 0.82;
    float basinAlpha = clamp(smoothstep(0.06, 0.88, basinShape) * outerFade * 0.78, 0.0, 0.82);
    vec3 basinRgb = mix(twilightDeep, twilightMid, clamp(armMix * 0.7 + n2 * 0.3, 0.0, 1.0));

    // Iridescent high-chroma prism highlights & luminous starlight layered over the twilight basin
    vec3 prismHi =
      armHue * spiralEnergy * 0.92 +
      mix(colB, colD, 0.38) * (starKnots * 0.85 + arcs * 0.75 + thinkWave * 0.8) +
      mix(colB, colC, 0.45) * bridgeVal * 1.15 +
      mix(colA, colC, 0.5) * constGlow * 0.72 +
      mix(colA, colD, 0.42) * (streamRiver * 0.95 + meteors * 1.15) +
      mix(colB, colC, 0.45) * rippleEnv * 0.78 +
      colB * ptrGlow +
      castorEmit * 1.18 +
      polluxEmit * 1.18;

    // Composite luminous white-hot stars & iridescent rays cleanly over the twilight sapphire basin
    vec3 litBasin = basinRgb + prismHi * 0.95 + vec3(1.0) * (totalCore * 1.05 + bridgeVal * 0.45 + meteors * 0.65);
    litBasin = litBasin / (1.0 + litBasin * 0.30);

    // Outside the twilight basin (for outer meteors, constellations, ripples), keep crisp pure jewel hue (never grey!)
    float hiLum = max(prismHi.r, max(prismHi.g, prismHi.b));
    vec3 outerPureHue = hiLum > 1e-4 ? (prismHi / hiLum) : colA;
    float outerWhite = clamp(totalCore * 0.9 + meteors * 0.55, 0.0, 1.0);
    vec3 outerRgb = mix(outerPureHue, vec3(1.0), outerWhite);

    float lightAlpha = clamp(
      basinAlpha +
      clamp(hiLum * 0.72, 0.0, 0.85) * (1.0 - basinAlpha * 0.4) +
      clamp(totalCore * 0.95 + meteors * 0.85, 0.0, 1.0),
      0.0,
      0.97
    );
    vec3 finalLightRgb = mix(outerRgb, litBasin, clamp(basinAlpha * 1.55, 0.0, 1.0));
    fragColor = vec4(finalLightRgb, lightAlpha);
  }
}
`;

// ============================================================================
// Pass 2: 3,800 GPU-Accelerated Multi-Tier 3D Stars
//         (Spiral Arms, Star Clusters, 140 Hero Diffraction Diamonds,
//          Tidal Bridge Sparks, Streaming Comets, 3-Depth Parallax Sky & Halo)
// ============================================================================

const STARS_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aOrb;   // x: radius/nx, y: baseAngle/ny, z: zHeight/depthLayer, w: speed
layout(location = 1) in vec4 aMeta;  // x: size, y: twinklePhase, z: colorIdx, w: kind (0=spiral, 1=bridge, 2=heroDiamond, 3=deepSky, 4=halo)

uniform vec2 uRes;
uniform float uTime;
uniform float uDpr;
uniform vec2 uTilt;
uniform float uDark;
uniform float uWarm;
uniform float uPhase;

out float vAlpha;
out float vKind;
out float vInBasin;
out vec3 vColor;

vec3 pickColor(float idx, float isDark, float isWarm, float inBasin) {
  int i = int(mod(idx, 5.0));
  if (isWarm > 0.5) {
    if (isDark > 0.5 || inBasin > 0.5) {
      if (i == 0) return vec3(1.00, 0.78, 0.56);
      if (i == 1) return vec3(1.00, 0.90, 0.62);
      if (i == 2) return vec3(0.98, 0.60, 0.78);
      if (i == 3) return vec3(0.60, 0.92, 1.00);
      return vec3(1.00, 0.97, 0.92);
    } else {
      if (i == 0) return vec3(0.84, 0.34, 0.16);
      if (i == 1) return vec3(0.88, 0.52, 0.08);
      if (i == 2) return vec3(0.58, 0.22, 0.76);
      if (i == 3) return vec3(0.06, 0.54, 0.78);
      return vec3(0.74, 0.28, 0.42);
    }
  }
  if (isDark > 0.5 || inBasin > 0.5) {
    // Blazing bright cosmic spectral stars (both Dark Mode & inside Light Mode's twilight sapphire basin!)
    if (i == 0) return vec3(0.52, 0.78, 1.00); // B-type electric blue
    if (i == 1) return vec3(0.58, 0.94, 1.00); // Starlight cyan
    if (i == 2) return vec3(0.80, 0.64, 1.00); // Orchid iris
    if (i == 3) return vec3(1.00, 0.88, 0.58); // K-type champagne gold
    return vec3(0.96, 0.98, 1.00);             // A-type diamond white
  } else {
    // High-contrast jewel-ink stars across bright Daylight Crystal outer sky
    if (i == 0) return vec3(0.11, 0.32, 0.86); // Deep royal sapphire
    if (i == 1) return vec3(0.02, 0.52, 0.82); // Deep cerulean
    if (i == 2) return vec3(0.44, 0.18, 0.84); // Rich amethyst
    if (i == 3) return vec3(0.84, 0.44, 0.04); // Burnished gold
    return vec3(0.24, 0.36, 0.88);             // Cobalt indigo
  }
}

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  float isThink = step(0.5, uPhase) * step(uPhase, 1.5);
  float isStream = step(1.5, uPhase) * step(uPhase, 2.5);
  float isCollab = step(2.5, uPhase);

  float spinBoost = 1.0 + isThink * 0.72 + isStream * 1.25 + isCollab * 0.45;
  float incl = 0.48 + uTilt.y * 0.075;
  float planeRot = -0.20 + uTilt.x * 0.14;
  float cr = cos(planeRot);
  float sr = sin(planeRot);

  vec2 centerUv = vec2(0.5 + uTilt.x * 0.022, 0.56 - uTilt.y * 0.018);
  vec2 posAspect = vec2(0.0);
  float depthScale = 1.0;
  float galR = 1.0;

  if ((aMeta.w > 2.5 && aMeta.w < 3.5) || aMeta.w > 4.5) {
    // Wide-field 3-layer parallax deep-sky starfield & outer sparkling hero diamonds
    float parLayer = 0.008 + aOrb.z * 0.022;
    vec2 bgUv = vec2(aOrb.x, aOrb.y) + uTilt * parLayer;
    posAspect = (bgUv - centerUv) * vec2(aspect, 1.0);
    depthScale = 0.75 + aOrb.z * 0.55;
    vec2 rpBg = vec2(posAspect.x * cr - posAspect.y * sr, posAspect.x * sr + posAspect.y * cr);
    galR = length(vec2(rpBg.x, rpBg.y / incl));
  } else if (aMeta.w > 3.5 && aMeta.w < 4.5) {
    // 3D Outer Spherical Galactic Halo Diamonds drifting gracefully around the core
    float ang = aOrb.y + uTime * aOrb.w * 0.65 * spinBoost;
    float r = aOrb.x;
    float el = aOrb.z;
    vec3 sp = vec3(cos(ang) * cos(el), sin(ang) * cos(el), sin(el)) * r;
    vec2 rp = vec2(sp.x, sp.y * 0.62 + sp.z * 0.72);
    posAspect = vec2(rp.x * cr + rp.y * sr, -rp.x * sr + rp.y * cr);
    depthScale = clamp(1.0 / (1.0 + sp.z * 0.55), 0.7, 1.35);
    galR = r * 1.1;
  } else if (aMeta.w > 0.5 && aMeta.w < 1.5) {
    // Tidal light bridge & rightward streaming comet river motes
    float binSep = mix(0.118, 0.092, isThink) + 0.008 * sin(uTime * 0.85);
    float binAng = uTime * (0.40 + isThink * 0.36 + isStream * 0.44);
    vec2 cG = vec2(cos(binAng), sin(binAng)) * binSep;
    vec2 pG = -cG;
    vec2 cRp = vec2(cG.x, cG.y * incl);
    vec2 pRp = vec2(pG.x, pG.y * incl);
    vec2 cP = vec2(cRp.x * cr + cRp.y * sr, -cRp.x * sr + cRp.y * cr);
    vec2 pP = vec2(pRp.x * cr + pRp.y * sr, -pRp.x * sr + pRp.y * cr);

    if (isStream > 0.5 && aOrb.x > 0.40) {
      float u = fract(aOrb.y + uTime * (0.38 + aOrb.w * 0.18));
      float rx = u * (aspect * 0.56);
      float ry = 0.042 * sin(rx * 6.2 - uTime * 3.6) * smoothstep(0.0, 0.2, rx) + aOrb.z * (0.028 + u * 0.08);
      posAspect = vec2(rx, ry);
      depthScale = 1.25 * (1.0 - u * 0.40);
      galR = u * 0.75;
    } else {
      float u = fract(aOrb.y + uTime * (0.22 + aOrb.w * 0.14));
      vec2 perp = normalize(vec2(-(pP.y - cP.y), pP.x - cP.x) + 1e-5);
      float sCurve = sin(u * 6.2831853 + uTime * 1.5) * sin(u * 3.1415926) * 0.032;
      posAspect = mix(cP, pP, u) + perp * (sCurve + aOrb.z * 0.018);
      depthScale = 1.12;
      galR = 0.10;
    }
  } else {
    // 3D Logarithmic Spiral Galaxy Stars & Hero Sparkling Diamonds
    float ang = aOrb.y + uTime * aOrb.w * spinBoost;
    float r = aOrb.x;
    vec2 gPos = vec2(cos(ang), sin(ang)) * r;
    vec2 rp = vec2(gPos.x, gPos.y * incl + aOrb.z * 0.34);
    posAspect = vec2(rp.x * cr + rp.y * sr, -rp.x * sr + rp.y * cr);
    float zDepth = gPos.y * (1.0 - incl) + aOrb.z;
    depthScale = clamp(1.0 / (1.0 + zDepth * 0.42), 0.68, 1.42);
    galR = r;
  }

  vec2 uv = centerUv + posAspect / vec2(aspect, 1.0);
  vec2 clip = uv * 2.0 - 1.0;

  // Determine whether this star sits inside the Light-Mode twilight sapphire basin
  float inBasin = smoothstep(0.46, 0.20, galR);
  float tw = 0.38 + 0.62 * (0.5 + 0.5 * sin(uTime * (1.7 + aOrb.w * 5.4) + aMeta.y));
  float edgeFade = smoothstep(0.99, 0.80, max(abs(clip.x), abs(clip.y)));

  vKind = aMeta.w;
  vInBasin = inBasin;
  vColor = pickColor(aMeta.z, uDark, uWarm, inBasin);
  vAlpha = tw * edgeFade * (uDark > 0.5 ? 0.98 : mix(0.84, 0.98, inBasin));

  gl_Position = vec4(clip, 0.0, 1.0);
  float isDiamond = ((aMeta.w > 1.5 && aMeta.w < 2.5) || aMeta.w > 4.5) ? 1.0 : 0.0;
  float kindScale = mix(1.0, 2.25, isDiamond);
  float lightBoost = uDark > 0.5 ? 1.0 : 1.15;
  gl_PointSize = aMeta.x * depthScale * uDpr * kindScale * lightBoost;
}
`;

const STARS_FS = `#version 300 es
precision highp float;

in float vAlpha;
in float vKind;
in float vInBasin;
in vec3 vColor;
out vec4 fragColor;

uniform float uDark;

void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d);
  if (r > 0.5) discard;

  float shape = 0.0;
  if ((vKind > 1.5 && vKind < 2.5) || vKind > 4.5) {
    // Crisp 4-point optical diffraction cross sparkle star
    float core = exp(-r * 10.5);
    float spH = exp(-abs(d.y) * 32.0) * exp(-abs(d.x) * 3.8);
    float spV = exp(-abs(d.x) * 32.0) * exp(-abs(d.y) * 3.8);
    float diag = exp(-abs(d.x + d.y) * 28.0) * exp(-r * 6.5) * 0.35 +
                 exp(-abs(d.x - d.y) * 28.0) * exp(-r * 6.5) * 0.35;
    shape = clamp(core * 1.25 + (spH + spV) * 0.82 + diag, 0.0, 1.0);
  } else {
    float core = exp(-r * r * 34.0);
    float halo = exp(-r * 6.8) * 0.42;
    shape = clamp(core + halo, 0.0, 1.0);
  }

  // Dark mode or inside Light mode's twilight sapphire basin: white-hot diamond core!
  // Outside basin on bright daylight porcelain: keep rich crisp jewel hue with bright glint!
  float whiteMix = (uDark > 0.5 || vInBasin > 0.45) ? 0.92 : 0.28;
  vec3 col = mix(vColor, vec3(1.0), smoothstep(0.52, 0.96, shape) * whiteMix);
  float a = shape * vAlpha;
  if (a < 0.015) discard;
  fragColor = vec4(col, a);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function linkProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

export const GeminiGalaxyCanvas: React.FC<GeminiGalaxyCanvasProps> = ({
  phase,
  mode,
  palette,
  paused,
  satellites,
  streamLen,
  shockwaveSeq,
  hostRef,
}) => {
  const glCanvasRef = useRef<HTMLCanvasElement>(null);

  const stateRef = useRef({
    phase,
    mode,
    palette,
    paused,
    satellites,
    streamLen,
    shockwaveSeq,
  });
  stateRef.current = {
    phase,
    mode,
    palette,
    paused,
    satellites,
    streamLen,
    shockwaveSeq,
  };

  useEffect(() => {
    const glCv = glCanvasRef.current;
    const host = hostRef.current;
    if (!glCv || !host) return;

    const gl = glCv.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      powerPreference: 'high-performance',
    });

    const nebProg = gl ? linkProgram(gl, QUAD_VS, NEBULA_FS) : null;
    const starProg = gl ? linkProgram(gl, STARS_VS, STARS_FS) : null;

    // Resilient lightweight 2D Canvas Twin-Star Galaxy fallback if WebGL2 is unavailable (e.g. GPU driver mismatch)
    if (!gl || !nebProg || !starProg) {
      const ctx2d = glCv.getContext('2d', { alpha: true });
      if (!ctx2d) return;

      let destroyed2d = false;
      let raf2d = 0;
      let w2 = 760;
      let h2 = 640;
      let last2d = performance.now();
      let lastDraw2d = 0;
      let t2 = 0;

      const fallbackStars = Array.from({ length: 180 }, (_, idx) => {
        const arm = idx % 2;
        const r = idx < 130 ? 0.06 + Math.pow(Math.random(), 0.78) * 0.48 : 0.12 + Math.random() * 0.48;
        const ang = idx < 130 ? arm * Math.PI + Math.log(Math.max(r, 0.02)) * 1.75 + (Math.random() - 0.5) * 0.65 : Math.random() * Math.PI * 2;
        return {
          r,
          ang,
          speed: 0.055 + 0.035 / (0.25 + r),
          size: idx < 18 ? 2.1 + Math.random() * 1.4 : 0.8 + Math.random() * 1.4,
          phase: Math.random() * Math.PI * 2,
          color: arm === 0 ? '#669DF6' : '#C084FC',
          outer: idx >= 130,
        };
      });

      const sync2d = () => {
        const r = host.getBoundingClientRect();
        w2 = Math.max(300, Math.round(r.width));
        h2 = Math.max(280, Math.round(r.height));
        glCv.width = w2;
        glCv.height = h2;
      };
      sync2d();
      const ro2 = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync2d) : null;
      ro2?.observe(host);

      const drawStarCross = (x: number, y: number, radius: number, coreHex: string, haloRgba: string) => {
        const g = ctx2d.createRadialGradient(x, y, 0.5, x, y, radius * 2.6);
        g.addColorStop(0, '#FFFFFF');
        g.addColorStop(0.22, coreHex);
        g.addColorStop(0.55, haloRgba);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx2d.fillStyle = g;
        ctx2d.beginPath();
        ctx2d.arc(x, y, radius * 2.6, 0, Math.PI * 2);
        ctx2d.fill();

        ctx2d.strokeStyle = haloRgba;
        ctx2d.lineWidth = 1.1;
        ctx2d.beginPath();
        ctx2d.moveTo(x - radius * 2.4, y);
        ctx2d.lineTo(x + radius * 2.4, y);
        ctx2d.moveTo(x, y - radius * 2.4);
        ctx2d.lineTo(x, y + radius * 2.4);
        ctx2d.stroke();
      };

      const render2d = (now: number) => {
        raf2d = 0;
        if (destroyed2d) return;
        const dt = Math.min(0.08, Math.max(0.001, (now - last2d) / 1000));
        last2d = now;
        t2 += dt;

        // Cap at smooth ~22fps under software rasterizer so CPU stays whisper-quiet
        if (now - lastDraw2d >= 45) {
          lastDraw2d = now;
          const st = stateRef.current;
          const isDark = st.mode === 'dark';
          const isWarm = st.palette === 'warm';
          const cx = w2 * 0.5;
          const cy = h2 * 0.44;
          const scale = Math.min(w2, h2) * 0.42;

          ctx2d.clearRect(0, 0, w2, h2);

          // Soft galactic nebula wash
          const neb = ctx2d.createRadialGradient(cx, cy, scale * 0.04, cx, cy, scale * 1.12);
          if (isDark) {
            neb.addColorStop(0, isWarm ? 'rgba(217, 119, 87, 0.24)' : 'rgba(102, 157, 246, 0.26)');
            neb.addColorStop(0.42, isWarm ? 'rgba(155, 114, 203, 0.14)' : 'rgba(155, 114, 203, 0.16)');
            neb.addColorStop(1, 'rgba(0, 0, 0, 0)');
          } else {
            neb.addColorStop(0, isWarm ? 'rgba(194, 89, 52, 0.16)' : 'rgba(37, 99, 235, 0.18)');
            neb.addColorStop(0.45, 'rgba(124, 58, 237, 0.10)');
            neb.addColorStop(1, 'rgba(255, 255, 255, 0)');
          }
          ctx2d.fillStyle = neb;
          ctx2d.beginPath();
          ctx2d.ellipse(cx, cy, scale * 1.15, scale * 0.62, -0.22, 0, Math.PI * 2);
          ctx2d.fill();

          // Orbiting stars
          const cr = Math.cos(-0.2);
          const sr = Math.sin(-0.2);
          for (const s of fallbackStars) {
            const a = s.ang + t2 * s.speed;
            const gx = Math.cos(a) * s.r * scale * (s.outer ? 1.55 : 1.0);
            const gy = Math.sin(a) * s.r * scale * (s.outer ? 0.95 : 0.52);
            const px = cx + gx * cr + gy * sr;
            const py = cy - gx * sr + gy * cr;
            const tw = 0.45 + 0.55 * Math.sin(t2 * 2.4 + s.phase);
            ctx2d.globalAlpha = (isDark ? 0.85 : 0.68) * tw;
            ctx2d.fillStyle = s.color;
            ctx2d.beginPath();
            ctx2d.arc(px, py, s.size, 0, Math.PI * 2);
            ctx2d.fill();
          }
          ctx2d.globalAlpha = 1;

          // Twin stars (Castor & Pollux) + tidal bridge
          const orbAng = t2 * 0.34;
          const sep = scale * 0.24;
          const ax = cx + Math.cos(orbAng) * sep;
          const ay = cy + Math.sin(orbAng) * sep * 0.48;
          const bx = cx - Math.cos(orbAng) * sep;
          const by = cy - Math.sin(orbAng) * sep * 0.48;

          const bridge = ctx2d.createLinearGradient(ax, ay, bx, by);
          bridge.addColorStop(0, 'rgba(92, 198, 252, 0.55)');
          bridge.addColorStop(0.5, 'rgba(192, 132, 252, 0.42)');
          bridge.addColorStop(1, 'rgba(251, 188, 4, 0.55)');
          ctx2d.strokeStyle = bridge;
          ctx2d.lineWidth = 1.8;
          ctx2d.beginPath();
          ctx2d.moveTo(ax, ay);
          ctx2d.quadraticCurveTo(cx, cy - 16, bx, by);
          ctx2d.stroke();

          drawStarCross(ax, ay, 13, '#93C5FD', 'rgba(92, 198, 252, 0.45)');
          drawStarCross(bx, by, 14, '#FDE68A', 'rgba(251, 188, 4, 0.45)');
        }
        raf2d = requestAnimationFrame(render2d);
      };
      raf2d = requestAnimationFrame(render2d);

      return () => {
        destroyed2d = true;
        if (raf2d) cancelAnimationFrame(raf2d);
        ro2?.disconnect();
      };
    }

    const nebU = {
      res: gl.getUniformLocation(nebProg, 'uRes'),
      time: gl.getUniformLocation(nebProg, 'uTime'),
      tilt: gl.getUniformLocation(nebProg, 'uTilt'),
      dark: gl.getUniformLocation(nebProg, 'uDark'),
      warm: gl.getUniformLocation(nebProg, 'uWarm'),
      phase: gl.getUniformLocation(nebProg, 'uPhase'),
      ripplePos: gl.getUniformLocation(nebProg, 'uRipplePos'),
      rippleAge: gl.getUniformLocation(nebProg, 'uRippleAge'),
      pointer: gl.getUniformLocation(nebProg, 'uPointer'),
    };
    const starU = {
      res: gl.getUniformLocation(starProg, 'uRes'),
      time: gl.getUniformLocation(starProg, 'uTime'),
      dpr: gl.getUniformLocation(starProg, 'uDpr'),
      tilt: gl.getUniformLocation(starProg, 'uTilt'),
      dark: gl.getUniformLocation(starProg, 'uDark'),
      warm: gl.getUniformLocation(starProg, 'uWarm'),
      phase: gl.getUniformLocation(starProg, 'uPhase'),
    };

    // 3,800 Multi-Tier 3D Stars packed once into static GPU VBOs (single GPU draw call!)
    const TOTAL_STARS = 3800;
    const orbData = new Float32Array(TOTAL_STARS * 4);
    const metaData = new Float32Array(TOTAL_STARS * 4);

    // Pre-seed 10 rich star-forming cluster centers along the spiral arms
    const clusters = Array.from({ length: 10 }, (_, idx) => {
      const arm = idx % 2;
      const r = 0.14 + (idx / 10) * 0.36;
      const ang = arm * Math.PI + Math.log(r) * 1.775;
      return { r, ang, colorIdx: idx % 5 };
    });

    for (let i = 0; i < TOTAL_STARS; i++) {
      const o4 = i * 4;
      if (i < 2200) {
        // Tier A: Double logarithmic spiral arms + 10 sparkling star-forming clusters
        const inCluster = i >= 1860;
        let r: number;
        let ang: number;
        let colIdx: number;
        if (inCluster) {
          const cl = clusters[i % clusters.length];
          r = Math.max(0.05, cl.r + (Math.random() - 0.5) * 0.075);
          ang = cl.ang + (Math.random() - 0.5) * 0.28;
          colIdx = Math.random() < 0.7 ? cl.colorIdx : 4;
        } else {
          const arm = i % 2;
          const u = Math.pow(Math.random(), 0.72);
          r = 0.042 + u * 0.62;
          const armAng = arm * Math.PI + Math.log(Math.max(r, 0.018)) * 1.775;
          const gRand = (Math.random() + Math.random() + Math.random()) / 3 - 0.5;
          const tight = i % 3 !== 0;
          ang = armAng + gRand * (tight ? 0.34 + r * 0.62 : 1.12 + r * 1.35);
          colIdx = arm === 0 ? (Math.random() < 0.58 ? 0 : Math.random() < 0.75 ? 1 : 4) : Math.random() < 0.62 ? 2 : Math.random() < 0.8 ? 3 : 4;
        }
        const isHeroDiamond = i < 110;

        orbData[o4] = r;
        orbData[o4 + 1] = ang;
        orbData[o4 + 2] = (Math.random() - 0.5) * (0.08 / (0.35 + r));
        orbData[o4 + 3] = 0.048 + 0.040 / (0.26 + r);

        metaData[o4] = isHeroDiamond ? 5.6 + Math.random() * 4.8 : 1.75 + Math.pow(Math.random(), 1.9) * 3.9;
        metaData[o4 + 1] = Math.random() * Math.PI * 2;
        metaData[o4 + 2] = colIdx;
        metaData[o4 + 3] = isHeroDiamond ? 2.0 : 0.0;
      } else if (i < 2580) {
        // Tier B: Tidal bridge braided sparks & streaming comet stream motes
        orbData[o4] = Math.random();
        orbData[o4 + 1] = Math.random();
        orbData[o4 + 2] = (Math.random() - 0.5) * 1.8;
        orbData[o4 + 3] = 0.48 + Math.random() * 1.25;

        metaData[o4] = 2.0 + Math.random() * 3.2;
        metaData[o4 + 1] = Math.random() * Math.PI * 2;
        metaData[o4 + 2] = i % 5;
        metaData[o4 + 3] = 1.0;
      } else if (i < 3560) {
        // Tier C: 980 Wide-Field 3-Layer Parallax Deep-Space Starfield (with 30 outer sparkling diamond stars!)
        const isOuterHero = i < 2610;
        orbData[o4] = 0.02 + Math.random() * 0.96;
        orbData[o4 + 1] = 0.03 + Math.random() * 0.94;
        orbData[o4 + 2] = Math.random(); // parallax layer depth 0..1
        orbData[o4 + 3] = 0.18 + Math.random() * 0.55;

        metaData[o4] = isOuterHero ? 4.8 + Math.random() * 3.8 : 1.55 + Math.pow(Math.random(), 2.1) * 2.9;
        metaData[o4 + 1] = Math.random() * Math.PI * 2;
        metaData[o4 + 2] = i % 5;
        metaData[o4 + 3] = isOuterHero ? 5.0 : 3.0;
      } else {
        // Tier D: 240 Outer 3D Spherical Galactic Halo Stars
        orbData[o4] = 0.24 + Math.random() * 0.44;
        orbData[o4 + 1] = Math.random() * Math.PI * 2;
        orbData[o4 + 2] = (Math.random() - 0.5) * 1.55; // elevation angle
        orbData[o4 + 3] = (Math.random() < 0.5 ? 1 : -1) * (0.04 + Math.random() * 0.06);

        metaData[o4] = 1.8 + Math.random() * 2.8;
        metaData[o4 + 1] = Math.random() * Math.PI * 2;
        metaData[o4 + 2] = i % 5;
        metaData[o4 + 3] = 4.0;
      }
    }

    const quadVao = gl.createVertexArray();
    const starVao = gl.createVertexArray();
    gl.bindVertexArray(starVao);

    const orbBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, orbBuf);
    gl.bufferData(gl.ARRAY_BUFFER, orbData, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);

    const metaBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, metaBuf);
    gl.bufferData(gl.ARRAY_BUFFER, metaData, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    let destroyed = false;
    let rafId = 0;
    let width = 760;
    let height = 640;
    let dpr = Math.min(1.5, window.devicePixelRatio || 1);

    let targetTiltX = 0;
    let targetTiltY = 0;
    let tiltX = 0;
    let tiltY = 0;
    let pointerU = -2;
    let pointerV = -2;
    let rippleU = 0.5;
    let rippleV = 0.56;
    let rippleAge = 99;
    let lastShockSeq = stateRef.current.shockwaveSeq;

    const syncSize = () => {
      const r = host.getBoundingClientRect();
      width = Math.max(300, Math.round(r.width));
      height = Math.max(280, Math.round(r.height));
      dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const pw = Math.round(width * dpr);
      const ph = Math.round(height * dpr);
      glCv.width = pw;
      glCv.height = ph;
      gl.viewport(0, 0, pw, ph);
    };
    syncSize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncSize) : null;
    ro?.observe(host);

    let lastTs = performance.now();
    let tSec = 0;

    // Continuous never-paused 60fps animation loop
    const render = (now: number) => {
      rafId = 0;
      if (destroyed) return;
      const st = stateRef.current;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      tSec += dt;
      rippleAge += dt;

      tiltX += (targetTiltX - tiltX) * Math.min(1, dt * 4.2);
      tiltY += (targetTiltY - tiltY) * Math.min(1, dt * 4.2);

      if (st.shockwaveSeq !== lastShockSeq) {
        lastShockSeq = st.shockwaveSeq;
        rippleU = 0.5 + tiltX * 0.022;
        rippleV = 0.56 - tiltY * 0.018;
        rippleAge = 0;
      }

      const isDark = st.mode === 'dark' ? 1.0 : 0.0;
      const isWarm = st.palette === 'warm' ? 1.0 : 0.0;
      const phaseNum =
        st.phase === 'thinking' ? 1.0 : st.phase === 'streaming' ? 2.0 : st.phase === 'collab' ? 3.0 : 0.0;

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);

      // Pass 1: Volumetric Spiral Nebula, Twilight Sapphire Basin (Light), Twin Stars, Meteors & Constellation
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(nebProg);
      gl.uniform2f(nebU.res, width * dpr, height * dpr);
      gl.uniform1f(nebU.time, tSec);
      gl.uniform2f(nebU.tilt, tiltX, tiltY);
      gl.uniform1f(nebU.dark, isDark);
      gl.uniform1f(nebU.warm, isWarm);
      gl.uniform1f(nebU.phase, phaseNum);
      gl.uniform2f(nebU.ripplePos, rippleU, rippleV);
      gl.uniform1f(nebU.rippleAge, Math.min(rippleAge, 20.0));
      gl.uniform2f(nebU.pointer, pointerU, pointerV);
      gl.bindVertexArray(quadVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Pass 2: 3,800 Multi-Tier GPU Stars, Clusters, Hero Diamonds & Streaming Comets
      if (isDark > 0.5) {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      } else {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.useProgram(starProg);
      gl.uniform2f(starU.res, width * dpr, height * dpr);
      gl.uniform1f(starU.time, tSec);
      gl.uniform1f(starU.dpr, dpr);
      gl.uniform2f(starU.tilt, tiltX, tiltY);
      gl.uniform1f(starU.dark, isDark);
      gl.uniform1f(starU.warm, isWarm);
      gl.uniform1f(starU.phase, phaseNum);
      gl.bindVertexArray(starVao);
      gl.drawArrays(gl.POINTS, 0, TOTAL_STARS);
      gl.bindVertexArray(null);

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    const onMove = (e: PointerEvent) => {
      const r = host.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const u = (e.clientX - r.left) / r.width;
      const v = 1 - (e.clientY - r.top) / r.height;
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        pointerU = u;
        pointerV = v;
        targetTiltX = Math.max(-1, Math.min(1, u * 2 - 1));
        targetTiltY = Math.max(-1, Math.min(1, (1 - v) * 2 - 1));
      } else {
        pointerU = -2;
        pointerV = -2;
      }
    };

    const onClick = (e: MouseEvent) => {
      if (
        (e.target as HTMLElement).closest(
          'button, input, textarea, dialog, .yolo-prompt-popover, .yolo-hud-card, .yolo-composer-shell'
        )
      ) {
        return;
      }
      const r = host.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      rippleU = (e.clientX - r.left) / r.width;
      rippleV = 1 - (e.clientY - r.top) / r.height;
      rippleAge = 0;
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    host.addEventListener('click', onClick);

    return () => {
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('pointermove', onMove);
      host.removeEventListener('click', onClick);
      gl.deleteBuffer(orbBuf);
      gl.deleteBuffer(metaBuf);
      gl.deleteVertexArray(starVao);
      gl.deleteVertexArray(quadVao);
      gl.deleteProgram(nebProg);
      gl.deleteProgram(starProg);
    };
  }, [hostRef]);

  return <canvas ref={glCanvasRef} className="yolo-galaxy-canvas" aria-hidden="true" />;
};
