import React, { useMemo, useState } from 'react';
import {
  ARCH_MODULES,
  ARCH_PILLARS,
  type ArchTreemapModule,
  type Lang,
} from '../data/content';
import { useAnimatedNumber, useElementWidth, useMediaQuery, useReveal } from '../utils/hooks';

interface EcosystemTreemapSectionProps {
  lang: Lang;
}

interface LayoutRect {
  item: ArchTreemapModule;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Bruls-Huizing-van Wijk Squarified Treemap layout for crisp proportional architecture blocks.
 */
function squarifyLayout(items: ArchTreemapModule[], width: number, height: number): LayoutRect[] {
  if (width <= 0 || height <= 0 || items.length === 0) return [];
  const total = items.reduce((sum, it) => sum + it.weight, 0);
  const scale = (width * height) / Math.max(1, total);
  const sorted = [...items].sort((a, b) => b.weight - a.weight).map((item) => ({
    item,
    area: item.weight * scale,
  }));

  const out: LayoutRect[] = [];
  let x = 0;
  let y = 0;
  let rw = width;
  let rh = height;
  let idx = 0;

  const worst = (row: Array<{ area: number }>, side: number) => {
    if (row.length === 0 || side <= 0) return Infinity;
    const sum = row.reduce((s, r) => s + r.area, 0);
    const maxA = Math.max(...row.map((r) => r.area));
    const minA = Math.min(...row.map((r) => r.area));
    const s2 = side * side;
    return Math.max((s2 * maxA) / (sum * sum), (sum * sum) / (s2 * minA));
  };

  while (idx < sorted.length) {
    const horizontal = rw >= rh;
    const side = horizontal ? rh : rw;
    const row: typeof sorted = [sorted[idx++]];

    while (idx < sorted.length) {
      const candidate = [...row, sorted[idx]];
      if (worst(candidate, side) <= worst(row, side)) {
        row.push(sorted[idx++]);
      } else {
        break;
      }
    }

    const rowArea = row.reduce((s, r) => s + r.area, 0);
    const thickness = side > 0 ? rowArea / side : 0;
    let offset = 0;

    for (const entry of row) {
      const span = thickness > 0 ? entry.area / thickness : 0;
      if (horizontal) {
        out.push({ item: entry.item, x, y: y + offset, w: thickness, h: span });
      } else {
        out.push({ item: entry.item, x: x + offset, y, w: span, h: thickness });
      }
      offset += span;
    }

    if (horizontal) {
      x += thickness;
      rw = Math.max(0, rw - thickness);
    } else {
      y += thickness;
      rh = Math.max(0, rh - thickness);
    }
  }
  return out;
}

export const EcosystemTreemapSection: React.FC<EcosystemTreemapSectionProps> = ({ lang }) => {
  const [revealRef, revealed] = useReveal(0.14);
  const [boxRef, boxWidth] = useElementWidth<HTMLDivElement>();
  const isMobile = useMediaQuery('(max-width: 600px)');

  const [hoveredPillar, setHoveredPillar] = useState<ArchTreemapModule['pillar'] | null>(null);
  const [selectedId, setSelectedId] = useState<string>(ARCH_MODULES[0].id);

  const animLossless = useAnimatedNumber(100, revealed, 1400, true);
  const animDims = useAnimatedNumber(256, revealed, 1500, true);
  const animSlots = useAnimatedNumber(8, revealed, 1100, true);
  const animTests = useAnimatedNumber(17, revealed, 1200, true);

  const treemapHeight = Math.max(380, Math.min(480, Math.round((boxWidth || 1000) * 0.42)));
  const rects = useMemo(
    () => squarifyLayout(ARCH_MODULES, boxWidth || 1100, treemapHeight),
    [boxWidth, treemapHeight]
  );

  const selectedMod = ARCH_MODULES.find((m) => m.id === selectedId) || ARCH_MODULES[0];
  const totalWeight = ARCH_MODULES.reduce((s, m) => s + m.weight, 0);

  const pillarTotals = useMemo(() => {
    const map = new Map<ArchTreemapModule['pillar'], number>();
    for (const m of ARCH_MODULES) {
      map.set(m.pillar, (map.get(m.pillar) || 0) + m.weight);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, []);

  return (
    <section
      id="ecosystem"
      ref={revealRef as React.RefObject<HTMLElement>}
      className={`sec ${revealed ? 'is-in' : ''}`}
      aria-labelledby="ecosystem-heading"
    >
      <div className="wrap">
        <div className="sec-head">
          <p className="kicker rv" style={{ '--i': 0 } as React.CSSProperties}>
            <i aria-hidden="true" />
            {lang === 'zh' ? 'SYSTEM ARCHITECTURE MAP · 系统版图与开源范式融合' : 'SYSTEM ARCHITECTURE MAP'}
          </p>
          <h2 id="ecosystem-heading" className="rv" style={{ '--i': 1 } as React.CSSProperties}>
            {lang === 'zh' ? (
              <>
                融合顶尖智能体范式，
                <br />
                <span className="muted">全栈本地零依赖运行。</span>
              </>
            ) : (
              <>
                Best-of-breed agent primitives.
                <br />
                <span className="muted">100% local, zero cloud lock-in.</span>
              </>
            )}
          </h2>
          <p className="sec-lede rv" style={{ '--i': 2 } as React.CSSProperties}>
            {lang === 'zh'
              ? '集合 Letta、OpenClaw、Lossless-Claw、Git Worktree 沙箱与 Hermes 自演进技能的架构优势，运行于原生 Node.js 22 + SQLite WAL 引擎之上。'
              : 'Synthesizing Letta, OpenClaw, Lossless-Claw, Git Worktree sandboxes, and Hermes skill evolution — running natively on Node.js 22 + SQLite WAL with zero external databases.'}
          </p>
        </div>

        {/* Architecture Spec KPI Strip */}
        <div className="eco-kpi-grid rv" style={{ '--i': 2 } as React.CSSProperties}>
          <div className="eco-kpi is-lead">
            <span className="eco-kpi-num tabular">{Math.round(animLossless)}%</span>
            <span className="eco-kpi-lbl">
              <i aria-hidden="true" />
              {lang === 'zh' ? '原始消息不可变留存' : 'immutable verbatim history'}
            </span>
          </div>
          <div className="eco-kpi">
            <span className="eco-kpi-num tabular">{Math.round(animDims)}d</span>
            <span className="eco-kpi-lbl">{lang === 'zh' ? '双语语义概念向量' : 'bilingual concept vectors'}</span>
          </div>
          <div className="eco-kpi">
            <span className="eco-kpi-num tabular">{Math.round(animSlots)}×</span>
            <span className="eco-kpi-lbl">{lang === 'zh' ? '主控最大并发路数' : 'max concurrent main lanes'}</span>
          </div>
          <div className="eco-kpi">
            <span className="eco-kpi-num tabular">{Math.round(animTests)}/17</span>
            <span className="eco-kpi-lbl">{lang === 'zh' ? '端到端 E2E 回归通过' : 'end-to-end E2E passing'}</span>
          </div>
        </div>

        {/* Pillar Hover-to-Focus Legend */}
        <div className="eco-legend rv" style={{ '--i': 3 } as React.CSSProperties}>
          {(Object.entries(ARCH_PILLARS) as Array<[ArchTreemapModule['pillar'], { label: { zh: string; en: string }; color: string }]>).map(
            ([key, meta]) => {
              const isFocus = hoveredPillar === key;
              return (
                <button
                  key={key}
                  type="button"
                  className={`eco-legend-pill ${isFocus ? 'is-focus' : ''}`}
                  onMouseEnter={() => setHoveredPillar(key)}
                  onMouseLeave={() => setHoveredPillar(null)}
                  onClick={() => setHoveredPillar((cur) => (cur === key ? null : key))}
                >
                  <i style={{ background: meta.color }} aria-hidden="true" />
                  <span>{meta.label[lang]}</span>
                </button>
              );
            }
          )}
        </div>

        {/* Desktop: Resize-Aware Squarified Blueprint Architecture Treemap */}
        {!isMobile ? (
          <div className="eco-treemap-shell rv" style={{ '--i': 3 } as React.CSSProperties}>
            <div ref={boxRef} className="eco-treemap" style={{ height: treemapHeight }}>
              {rects.map(({ item, x, y, w, h }) => {
                const pillar = ARCH_PILLARS[item.pillar];
                const dimmed = hoveredPillar !== null && hoveredPillar !== item.pillar;
                const active = selectedId === item.id;
                const isCompact = w < 190 || h < 120;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`tm-tile ${dimmed ? 'is-dim' : ''} ${active ? 'is-selected' : ''} ${
                      isCompact ? 'is-compact' : ''
                    }`}
                    style={{
                      left: x,
                      top: y,
                      width: Math.max(0, w - 6),
                      height: Math.max(0, h - 6),
                      '--tm-color': pillar.color,
                    } as React.CSSProperties}
                    onClick={() => setSelectedId(item.id)}
                    onMouseEnter={() => setSelectedId(item.id)}
                  >
                    {item.artwork && (
                      <img src={item.artwork} alt="" aria-hidden="true" className="tm-bg" loading="lazy" />
                    )}
                    <div className="tm-overlay" aria-hidden="true" />
                    <div className="tm-body">
                      <span className="tm-pillar">{pillar.label[lang]}</span>
                      <strong className="tm-name">{item.name[lang]}</strong>
                      <span className="tm-stat tabular">{item.stat[lang]}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Selected Module Frosted Detail Drawer */}
            <div className="eco-inspector glass-panel">
              <div className="eco-inspector-head">
                <span
                  className="eco-inspector-dot"
                  style={{ background: ARCH_PILLARS[selectedMod.pillar].color }}
                />
                <span className="eco-inspector-pillar">
                  {ARCH_PILLARS[selectedMod.pillar].label[lang]}
                </span>
                <span className="eco-inspector-stat tabular">{selectedMod.stat[lang]}</span>
              </div>
              <h3>{selectedMod.name[lang]}</h3>
              <p>{selectedMod.summary[lang]}</p>
            </div>
          </div>
        ) : (
          /* Mobile (<=600px): Stacked Proportion Bar + Ranked Horizontal Bar List */
          <div className="eco-mobile-card glass-panel rv" style={{ '--i': 3 } as React.CSSProperties}>
            <div className="eco-stack-bar" aria-hidden="true">
              {pillarTotals.map(([key, weight]) => (
                <span
                  key={key}
                  style={{
                    width: `${(weight / totalWeight) * 100}%`,
                    background: ARCH_PILLARS[key].color,
                  }}
                />
              ))}
            </div>
            <div className="eco-rank-list">
              {ARCH_MODULES.map((m) => {
                const p = ARCH_PILLARS[m.pillar];
                const pct = Math.round((m.weight / totalWeight) * 100);
                return (
                  <div key={m.id} className="eco-rank-row">
                    <div className="eco-rank-top">
                      <strong>{m.name[lang]}</strong>
                      <span className="tabular">{m.stat[lang]}</span>
                    </div>
                    <div className="eco-rank-bar">
                      <span style={{ width: `${Math.min(100, pct * 4)}%`, background: p.color }} />
                    </div>
                    <p>{m.summary[lang]}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
