import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { RUNTIME_CHANNELS, type Lang } from '../data/content';
import {
  useDocumentVisible,
  useInView,
  useReducedMotion,
  useReveal,
  useRovingTabKeys,
} from '../utils/hooks';

interface RuntimeRigSectionProps {
  lang: Lang;
  modalOpen: boolean;
}

interface LaneEvent {
  id: number;
  offsetPx: number;
  widthPx: number;
  kind: 'dispatch' | 'tool' | 'gate';
  label: string;
}

const LANE_TEMPLATES: Array<{ kind: LaneEvent['kind']; labelZh: string; labelEn: string; w: number }> = [
  { kind: 'dispatch', labelZh: '主控并发 #1', labelEn: 'Main #1', w: 72 },
  { kind: 'tool', labelZh: 'Worktree 改码', labelEn: 'Worktree', w: 86 },
  { kind: 'dispatch', labelZh: '主控并发 #2', labelEn: 'Main #2', w: 68 },
  { kind: 'gate', labelZh: '质检 100%', labelEn: 'Gate 100%', w: 66 },
  { kind: 'tool', labelZh: '向量 RRF 召回', labelEn: 'Vector RRF', w: 82 },
  { kind: 'tool', labelZh: 'DAG 接力唤醒', labelEn: 'DAG Wake', w: 78 },
  { kind: 'gate', labelZh: 'Diff 安全合并', labelEn: 'Safe Merge', w: 76 },
];

export const RuntimeRigSection: React.FC<RuntimeRigSectionProps> = ({ lang, modalOpen }) => {
  const [revealRef, revealed] = useReveal(0.14);
  const [inViewRef, inView] = useInView(0.18);
  const docVisible = useDocumentVisible();
  const reducedMotion = useReducedMotion();

  const [chanIdx, setChanIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [activeCoreMask, setActiveCoreMask] = useState<number>(0);
  const [lastLatency, setLastLatency] = useState<number>(RUNTIME_CHANNELS[0].latencyMs);

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const scrollXRef = useRef(0);

  const channel = RUNTIME_CHANNELS[chanIdx] || RUNTIME_CHANNELS[0];

  const handleTabKey = useRovingTabKeys(
    RUNTIME_CHANNELS.length,
    chanIdx,
    (next) => {
      setChanIdx(next);
      setLastLatency(RUNTIME_CHANNELS[next].latencyMs);
    },
    tabRefs
  );

  const setSectionRef = useCallback(
    (node: HTMLElement | null) => {
      revealRef.current = node;
      inViewRef.current = node;
    },
    [revealRef, inViewRef]
  );

  const running = !paused && !reducedMotion && inView && docVisible && !modalOpen;

  // Build deterministic seamless loop items (rendered twice for zero-jump wrap)
  const laneEvents: LaneEvent[] = [];
  let cursor = 0;
  for (let i = 0; i < 14; i++) {
    const tpl = LANE_TEMPLATES[i % LANE_TEMPLATES.length];
    laneEvents.push({
      id: i,
      offsetPx: cursor,
      widthPx: tpl.w,
      kind: tpl.kind,
      label: lang === 'zh' ? tpl.labelZh : tpl.labelEn,
    });
    cursor += tpl.w + 18;
  }
  const loopWidth = cursor;

  // Continuous 60fps compositor-only translate3d scrolling lane (zero React re-renders per pixel!)
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    let discreteAccum = 0;
    const speedPxPerMs = channel.id === 'compat' ? 0.088 : 0.068;

    const frame = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      scrollXRef.current = (scrollXRef.current + dt * speedPxPerMs) % loopWidth;
      if (trackRef.current) {
        trackRef.current.style.transform = `translate3d(${-scrollXRef.current.toFixed(2)}px, 0, 0)`;
      }
      discreteAccum += dt;
      if (discreteAccum >= 480) {
        discreteAccum = 0;
        setActiveCoreMask((m) => (m + 1) % 24);
        const jitter = Math.round((Math.sin(now * 0.004) + Math.cos(now * 0.009)) * 7);
        setLastLatency(Math.max(42, channel.latencyMs + jitter));
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [running, loopWidth, channel.id, channel.latencyMs]);

  return (
    <section
      id="runtime"
      ref={setSectionRef}
      className={`sec ${revealed ? 'is-in' : ''}`}
      aria-labelledby="runtime-heading"
    >
      <div className="wrap">
        <div className="sec-head">
          <p className="kicker rv" style={{ '--i': 0 } as React.CSSProperties}>
            <i aria-hidden="true" />
            {lang === 'zh' ? 'ZERO-BLOCKING RUNTIME · 无阻塞运行引擎与合规通道' : 'ZERO-BLOCKING RUNTIME'}
          </p>
          <h2 id="runtime-heading" className="rv" style={{ '--i': 1 } as React.CSSProperties}>
            {lang === 'zh' ? (
              <>
                多路并发永不锁死，
                <br />
                <span className="muted">合法复用订阅与本地算力。</span>
              </>
            ) : (
              <>
                Concurrent by design.
                <br />
                <span className="muted">Legitimate subscriptions and local APIs.</span>
              </>
            )}
          </h2>
          <p className="sec-lede rv" style={{ '--i': 2 } as React.CSSProperties}>
            {lang === 'zh'
              ? '零凭证抓取，严格经由官方 CLI（Antigravity / Codex）或标准 OpenAI 兼容接口调度；主控与子对话分层并发，既保护订阅额度又确保工作区零冲突。'
              : 'Zero credential scraping — routes strictly via authenticated official CLIs (Antigravity / Codex) or direct OpenAI-compatible HTTP endpoints with live quota rings and workspace safety.'}
          </p>
        </div>

        <div className="spd-stage glass-panel rv" style={{ '--i': 3 } as React.CSSProperties}>
          <div className="spd-top-grid">
            {/* Left: Live Architecture Rig Diagram + Context Budget Bar */}
            <div className="spd-rig-card">
              <div className="spd-rig-bar">
                <span className="spd-nv-pill" style={{ '--rig-accent': channel.accent } as React.CSSProperties}>
                  {channel.badge[lang]}
                </span>
                <span className="spd-rig-meta">
                  {channel.modelsCount} · {channel.quotaNote[lang]}
                </span>
              </div>

              <div className="spd-diagram">
                <div className="spd-node is-main">
                  <div className="spd-node-kicker">MAIN ROUTER</div>
                  <div className="spd-node-name">{lang === 'zh' ? '永续主控中枢' : 'Perpetual Main'}</div>
                  <div className="spd-node-sub">
                    {lang === 'zh' ? '最多 8 路并发 · 独立 Abort' : 'Up to 8 parallel · Per-run abort'}
                  </div>
                </div>

                <div className="spd-wires" aria-hidden="true">
                  <div className="spd-wire">
                    <span className="spd-wire-label">{lang === 'zh' ? '派发 / DAG' : 'dispatch'}</span>
                    <span className={`spd-wire-line ${running ? 'is-flowing' : ''}`}>
                      <i className="spd-packet is-fwd" />
                    </span>
                  </div>
                  <div className="spd-wire">
                    <span className={`spd-wire-line ${running ? 'is-flowing' : ''}`}>
                      <i className="spd-packet is-back" />
                    </span>
                    <span className="spd-wire-label">{lang === 'zh' ? '折叠 / Diff' : 'fold & diff'}</span>
                  </div>
                </div>

                <div className="spd-node is-worker">
                  <div className="spd-worker-head">
                    <span className="spd-worker-title">{channel.id === 'compat' ? 'Direct API' : 'Corda Workers'}</span>
                    <span className="spd-worker-badge">{channel.modelsCount}</span>
                  </div>
                  <div className="spd-core-matrix" aria-hidden="true">
                    {Array.from({ length: 24 }).map((_, i) => {
                      const lit = ((i + activeCoreMask) % 5 === 0) || ((i * 3 + activeCoreMask) % 7 === 0);
                      return <span key={i} className={`spd-core-cell ${lit ? 'is-lit' : ''}`} />;
                    })}
                  </div>
                  <div className="spd-worker-foot">
                    {lang === 'zh' ? 'SQLite WAL + Git Worktree 沙箱实时同步' : 'SQLite WAL + Git Worktree Live Sync'}
                  </div>
                </div>
              </div>

              <div className="spd-vram-row">
                <span className="spd-vram-lbl">{lang === 'zh' ? '上下文预算' : 'Context'}</span>
                <div className="spd-vram-bar">
                  <span className="spd-vram-fill" style={{ width: `${channel.memFillPct}%`, background: channel.accent }}>
                    {channel.memLabel}
                  </span>
                  <span className="spd-vram-rest">{channel.memTotal[lang]}</span>
                </div>
              </div>
            </div>

            {/* Right: 3 Selectable Runtime Channel Cards */}
            <div className="spd-tiers">
              <div className="spd-tiers-head">
                {lang === 'zh' ? '切换模型接入通道' : 'Choose runtime channel'}
              </div>
              <div role="tablist" aria-label={lang === 'zh' ? '模型接入通道选择' : 'Runtime channels'} className="spd-tier-list">
                {RUNTIME_CHANNELS.map((ch, idx) => {
                  const active = idx === chanIdx;
                  const barPct = Math.min(100, Math.round((ch.latencyMs / ch.budgetMs) * 100));
                  return (
                    <button
                      key={ch.id}
                      ref={(el) => {
                        tabRefs.current[idx] = el;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      tabIndex={active ? 0 : -1}
                      className={`spd-tier-card ${active ? 'is-active' : ''}`}
                      onClick={() => {
                        setChanIdx(idx);
                        setLastLatency(ch.latencyMs);
                      }}
                      onKeyDown={(e) => handleTabKey(e, idx)}
                    >
                      <div className="spd-tier-row">
                        <div className="spd-tier-copy">
                          <strong>{ch.title[lang]}</strong>
                          <span>{ch.subtitle[lang]}</span>
                        </div>
                        <span className="spd-tier-ms tabular">{ch.latencyMs} ms</span>
                      </div>
                      <span className="spd-tier-track" aria-hidden="true">
                        <span
                          className="spd-tier-fill"
                          style={{ width: `${barPct}%`, background: active ? ch.accent : '#9aa4b2' }}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="spd-tier-foot">{channel.routeNote[lang]}</p>
            </div>
          </div>

          {/* KPI Strip */}
          <div className="spd-kpi-strip">
            <div className="spd-kpi-item">
              <strong className="tabular">{lastLatency} ms</strong>
              <span>{lang === 'zh' ? '当前调度首字响应' : 'first-token routing'}</span>
            </div>
            <div className="spd-kpi-item">
              <strong className="tabular">&lt; 12 ms</strong>
              <span>{lang === 'zh' ? '双语向量 + FTS5 召回' : 'hybrid vector + FTS5'}</span>
            </div>
            <div className="spd-kpi-item">
              <strong className="tabular">17 / 17</strong>
              <span>{lang === 'zh' ? '自动化 E2E 回归绿灯' : 'automated E2E checks'}</span>
            </div>
            <div className="spd-kpi-note">{channel.routeNote[lang]}</div>
          </div>

          {/* Continuous 60fps Compositor-Only Live Telemetry Lane */}
          <div className="spd-lane-wrap">
            <div className="spd-lane-head">
              <div className="spd-lane-title-group">
                <strong>{lang === 'zh' ? '每一步并发调度，以真实节奏运行' : 'Every concurrent step, at real speed'}</strong>
                <button
                  type="button"
                  className="spd-pause-pill"
                  onClick={() => setPaused((p) => !p)}
                >
                  {paused || reducedMotion ? <Play size={11} fill="currentColor" /> : <Pause size={11} />}
                  <span>{paused || reducedMotion ? (lang === 'zh' ? '继续' : 'Play') : lang === 'zh' ? '暂停' : 'Pause'}</span>
                </button>
              </div>
              <div className="spd-lane-legend">
                <span><i style={{ background: '#5b95ff' }} />{lang === 'zh' ? '并发派发' : 'dispatch'}</span>
                <span><i style={{ background: '#e0901a' }} />{lang === 'zh' ? '子代理/Worktree' : 'worker'}</span>
                <span><i style={{ background: '#ff6680' }} />{lang === 'zh' ? '质检与合并' : 'gate'}</span>
              </div>
            </div>

            <div className="spd-lane-viewport" aria-label={lang === 'zh' ? '实时事件流演示轨道' : 'Real-time event telemetry lane'}>
              <div className="spd-lane-now-line" aria-hidden="true">
                <span className="spd-lane-now-badge tabular">{lastLatency} ms</span>
              </div>
              <div ref={trackRef} className="spd-lane-track">
                {[0, 1].map((dup) => (
                  <div key={dup} className="spd-lane-segment" style={{ width: loopWidth }}>
                    {laneEvents.map((ev) => (
                      <div
                        key={`${dup}-${ev.id}`}
                        className={`spd-lane-block is-${ev.kind}`}
                        style={{ left: ev.offsetPx, width: ev.widthPx }}
                      >
                        <i className="spd-lane-tick-dot" aria-hidden="true" />
                        <span>{ev.label}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
