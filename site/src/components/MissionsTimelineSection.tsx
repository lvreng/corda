import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronDown, CheckCircle2 } from 'lucide-react';
import { MISSION_RUNS, type Lang, type MissionStage } from '../data/content';
import { useAnimatedNumber, useMediaQuery, useReveal, useRovingTabKeys } from '../utils/hooks';
import { ScientificDiagram } from './ScientificDiagram';

interface MissionsTimelineSectionProps {
  lang: Lang;
}

const PHASE_COLORS: Record<MissionStage['phase'], { color: string; zh: string; en: string }> = {
  main: { color: '#4f5b6d', zh: '主控路由', en: 'Main Router' },
  sub: { color: '#8a7bb5', zh: '并行子对话', en: 'Parallel Sub-Threads' },
  memory: { color: '#cf9a62', zh: '共享记忆 & DAG 接力', en: 'Memory & DAG Handoff' },
  gate: { color: '#5d9aa5', zh: '质检与交付', en: 'Gate & Delivery' },
};

export const MissionsTimelineSection: React.FC<MissionsTimelineSectionProps> = ({ lang }) => {
  const [revealRef, revealed] = useReveal(0.14);
  const isMobile = useMediaQuery('(max-width: 600px)');

  const [runIdx, setRunIdx] = useState(0);
  const [stageIdx, setStageIdx] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [mobileListOpen, setMobileListOpen] = useState(false);

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const run = MISSION_RUNS[runIdx] || MISSION_RUNS[0];
  const stage = run.stages[stageIdx] || run.stages[0];

  const handleTabKey = useRovingTabKeys(
    MISSION_RUNS.length,
    runIdx,
    (next) => {
      setRunIdx(next);
      setStageIdx(0);
    },
    tabRefs
  );

  // Smoothly auto-center selected stage in the right scrollable list
  useEffect(() => {
    const list = listRef.current;
    if (!list || isMobile) return;
    const item = list.querySelector<HTMLElement>(`[data-stage-idx="${stageIdx}"]`);
    if (!item) return;
    const targetTop = item.offsetTop - list.clientHeight / 2 + item.clientHeight / 2;
    list.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  }, [stageIdx, runIdx, isMobile]);

  const animMinutes = useAnimatedNumber(run.totalMinutes, revealed, 1200);
  const animSaved = useAnimatedNumber(run.tokensSavedPct, revealed, 1400);
  const animQuality = useAnimatedNumber(run.qualityScore, revealed, 1100);

  const resolveStageFromPointer = (clientX: number) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(0.9999, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    const minute = ratio * run.totalMinutes;
    const found = run.stages.findIndex(
      (s, idx) => minute >= s.startMin && (minute < s.startMin + s.durationMin || idx === run.stages.length - 1)
    );
    if (found >= 0) setStageIdx(found);
  };

  const baselinePct = 100;
  const cordaPct = Math.max(24, Math.round((run.totalMinutes / run.baselineMinutes) * 100));

  return (
    <section
      id="workflows"
      ref={revealRef as React.RefObject<HTMLElement>}
      className={`sec ${revealed ? 'is-in' : ''}`}
      aria-labelledby="workflows-heading"
    >
      <div className="wrap">
        <div className="sec-head">
          <p className="kicker rv" style={{ '--i': 0 } as React.CSSProperties}>
            <i aria-hidden="true" />
            {lang === 'zh' ? 'WORKFLOW EXAMPLES · 典型多代理协作示例' : 'WORKFLOW EXAMPLES'}
          </p>
          <h2 id="workflows-heading" className="rv" style={{ '--i': 1 } as React.CSSProperties}>
            {lang === 'zh' ? (
              <>
                从一句自然语言，
                <br />
                <span className="muted">到完整可验收交付物。</span>
              </>
            ) : (
              <>
                From one natural prompt.
                <br />
                <span className="muted">To verified, shippable deliverables.</span>
              </>
            )}
          </h2>
          <p className="sec-lede rv" style={{ '--i': 2 } as React.CSSProperties}>
            {lang === 'zh'
              ? '以下以四组通用工程与科研示例流程，演示 Corda 如何自动分类、并行编排、跨类检索共享记忆并在质检后交付完整成果（拖动时间轴可逐阶段检阅）。'
              : 'Four illustrative engineering and research example workflows demonstrating dynamic taxonomy, parallel DAG orchestration, cross-category recall, and gated delivery. Scrub the track to inspect each phase.'}
          </p>
        </div>

        {/* Mission Selector Tabs with Accessible Keyboard Roving */}
        <div
          className="run-tabs rv"
          style={{ '--i': 2 } as React.CSSProperties}
          role="tablist"
          aria-label={lang === 'zh' ? '协作实录案例选择' : 'Select mission run'}
        >
          {MISSION_RUNS.map((m, idx) => {
            const active = idx === runIdx;
            return (
              <button
                key={m.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                id={`mission-tab-${m.id}`}
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={`run-tab ${active ? 'is-active' : ''}`}
                onClick={() => {
                  setRunIdx(idx);
                  setStageIdx(0);
                }}
                onKeyDown={(e) => handleTabKey(e, idx)}
              >
                <span className="run-tab-top">
                  <span className="run-tab-name">{m.tabLabel[lang]}</span>
                  <span className="run-tab-min tabular">{m.totalMinutes}m</span>
                </span>
                <span className="run-tab-domain">{m.domainTag[lang]}</span>
                <span className="run-tab-mini-bar" aria-hidden="true">
                  <span style={{ width: `${Math.round((m.totalMinutes / m.baselineMinutes) * 100)}%` }} />
                </span>
              </button>
            );
          })}
        </div>

        {/* Single Frosted Glass Run Panel */}
        <div
          className="run-panel glass-panel rv"
          style={{ '--i': 3 } as React.CSSProperties}
          role="tabpanel"
          aria-labelledby={`mission-tab-${run.id}`}
        >
          {/* Top Metrics + Gold vs Baseline Benchmark Bars */}
          <div className="run-panel-head">
            <div className="run-metrics-cluster">
              <div className="run-big-stat">
                <span className="run-big-num tabular">{Math.round(animMinutes)}m</span>
                <span className="run-big-lbl">{lang === 'zh' ? '总耗时' : 'total time'}</span>
              </div>
              <div className="run-big-stat is-sub">
                <span className="run-big-num tabular">{run.parallelFactor}</span>
                <span className="run-big-lbl">{lang === 'zh' ? '并行提速' : 'speedup'}</span>
              </div>
              <div className="run-big-stat is-sub">
                <span className="run-big-num tabular">-{Math.round(animSaved)}%</span>
                <span className="run-big-lbl">{lang === 'zh' ? 'LCM 省 Token' : 'tokens saved'}</span>
              </div>
              <div className="run-big-stat is-sub">
                <span className="run-big-num tabular">{Math.round(animQuality)}%</span>
                <span className="run-big-lbl">{lang === 'zh' ? '质检通过' : 'gate score'}</span>
              </div>
            </div>

            <div className="run-vs-box">
              <div className="run-vs-row">
                <span className="run-vs-label is-primary">Corda 2.0</span>
                <span className="run-vs-track">
                  <span className="run-vs-fill is-gold" style={{ width: `${cordaPct}%` }} />
                </span>
                <span className="run-vs-val tabular">{run.totalMinutes} min</span>
              </div>
              <div className="run-vs-row">
                <span className="run-vs-label">{lang === 'zh' ? '单线程串行对话' : 'Serial single chat'}</span>
                <span className="run-vs-track">
                  <span className="run-vs-fill is-base" style={{ width: `${baselinePct}%` }} />
                </span>
                <span className="run-vs-val tabular">{run.baselineMinutes} min</span>
              </div>
            </div>
          </div>

          {/* Outcome Headline + Color Legend */}
          <div className="run-meta-strip">
            <div className="run-outcome">
              <strong>{run.headline[lang]}</strong>
              <span>{run.subline[lang]}</span>
            </div>
            <div className="run-legend" aria-label={lang === 'zh' ? '阶段类型图例' : 'Stage legend'}>
              {(Object.entries(PHASE_COLORS) as Array<[MissionStage['phase'], { color: string; zh: string; en: string }]>).map(
                ([key, meta]) => (
                  <span key={key} className="run-legend-item">
                    <i style={{ background: meta.color }} aria-hidden="true" />
                    {lang === 'zh' ? meta.zh : meta.en}
                  </span>
                )
              )}
            </div>
          </div>

          {/* Interactive Scrubbable Multi-Segment Timeline Track */}
          <div className="run-track-wrap">
            <div
              ref={trackRef}
              className={`run-track ${scrubbing ? 'is-scrub' : ''}`}
              role="slider"
              tabIndex={0}
              aria-label={lang === 'zh' ? '拖动时间轴切换协作阶段' : 'Scrub mission timeline'}
              aria-valuemin={1}
              aria-valuemax={run.stages.length}
              aria-valuenow={stageIdx + 1}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setScrubbing(true);
                resolveStageFromPointer(e.clientX);
              }}
              onPointerMove={(e) => {
                if (!scrubbing) return;
                resolveStageFromPointer(e.clientX);
              }}
              onPointerUp={() => setScrubbing(false)}
              onPointerCancel={() => setScrubbing(false)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  setStageIdx((s) => Math.min(run.stages.length - 1, s + 1));
                } else if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  setStageIdx((s) => Math.max(0, s - 1));
                }
              }}
            >
              {run.stages.map((st, idx) => {
                const widthPct = (st.durationMin / run.totalMinutes) * 100;
                const startFrac = st.startMin / run.totalMinutes;
                const isActive = idx === stageIdx;
                return (
                  <div
                    key={st.id}
                    className={`run-seg ${isActive ? 'is-active' : ''}`}
                    style={
                      {
                        width: `${widthPct}%`,
                        background: PHASE_COLORS[st.phase].color,
                        '--s': startFrac.toFixed(3),
                      } as React.CSSProperties
                    }
                    title={`${st.title[lang]} (${st.durationMin}m)`}
                  />
                );
              })}
            </div>
            <div className="run-axis tabular" aria-hidden="true">
              <span>0m</span>
              <span>{Math.round(run.totalMinutes * 0.25)}m</span>
              <span>{Math.round(run.totalMinutes * 0.5)}m</span>
              <span>{Math.round(run.totalMinutes * 0.75)}m</span>
              <span>{run.totalMinutes}m</span>
            </div>
          </div>

          {/* 2-Column Detail Body (Left Stage Card + Right Scrollable Stage List / Mobile Accordion) */}
          <div className="run-body">
            <div className="run-detail-card">
              <div className="run-detail-thumb is-paper-thumb">
                <ScientificDiagram id={stage.diagramId} lang={lang} variant="paper" compact />
                <span className="run-thumb-ts tabular">
                  T+{stage.startMin}m · {stage.durationMin}m
                </span>
              </div>
              <div className="run-detail-copy">
                <div className="run-detail-actor">
                  <i style={{ background: PHASE_COLORS[stage.phase].color }} aria-hidden="true" />
                  <span>{stage.actor[lang]}</span>
                  <code className="run-action-code">{stage.actionTag}</code>
                </div>
                <h3 className="run-detail-title">{stage.title[lang]}</h3>
                <p className="run-detail-desc">{stage.summary[lang]}</p>
                <div className="run-detail-note">
                  <CheckCircle2 size={14} color="#2a9d8f" />
                  <span>{stage.deliverableNote[lang]}</span>
                </div>
                <div className="run-detail-nav">
                  <button
                    type="button"
                    className="run-step-btn"
                    disabled={stageIdx === 0}
                    onClick={() => setStageIdx((s) => Math.max(0, s - 1))}
                    aria-label={lang === 'zh' ? '上一阶段' : 'Previous stage'}
                  >
                    <ArrowLeft size={14} />
                  </button>
                  <span className="run-step-counter tabular">
                    {stageIdx + 1} / {run.stages.length}
                  </span>
                  <button
                    type="button"
                    className="run-step-btn"
                    disabled={stageIdx === run.stages.length - 1}
                    onClick={() => setStageIdx((s) => Math.min(run.stages.length - 1, s + 1))}
                    aria-label={lang === 'zh' ? '下一阶段' : 'Next stage'}
                  >
                    <ArrowRight size={14} />
                  </button>
                </div>
              </div>
            </div>

            <div className="run-list-pane">
              {isMobile ? (
                <button
                  type="button"
                  className="run-mobile-accordion-btn"
                  aria-expanded={mobileListOpen}
                  onClick={() => setMobileListOpen((v) => !v)}
                >
                  <span>
                    {lang === 'zh'
                      ? `全部 ${run.stages.length} 个协作阶段`
                      : `All ${run.stages.length} stages`}
                  </span>
                  <ChevronDown
                    size={15}
                    style={{ transform: mobileListOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}
                  />
                </button>
              ) : (
                <div className="run-list-head">
                  <span>
                    {lang === 'zh' ? `全部 ${run.stages.length} 个阶段` : `ALL ${run.stages.length} STAGES`}
                  </span>
                  <span>{lang === 'zh' ? '耗时' : 'Duration'}</span>
                </div>
              )}

              {(!isMobile || mobileListOpen) && (
                <div ref={listRef} className="run-list-scroll">
                  {run.stages.map((st, idx) => {
                    const active = idx === stageIdx;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        data-stage-idx={idx}
                        className={`run-list-row ${active ? 'is-active' : ''}`}
                        onClick={() => setStageIdx(idx)}
                      >
                        <span className="run-row-time tabular">{st.startMin}m</span>
                        <span className="run-row-dot" style={{ background: PHASE_COLORS[st.phase].color }} />
                        <span className="run-row-title">{st.title[lang]}</span>
                        <span className="run-row-dur tabular">{st.durationMin}m</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
