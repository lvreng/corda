import React, { useCallback, useEffect, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { Lang } from '../data/content';
import {
  useDocumentVisible,
  useInView,
  useMediaQuery,
  useReducedMotion,
  useReveal,
} from '../utils/hooks';

interface MemoryHudSectionProps {
  lang: Lang;
  modalOpen: boolean;
}

interface DagCard {
  id: string;
  depth: string;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  tokens: string;
}

const PROMOTED_POOL: DagCard[] = [
  {
    id: 'sum-1',
    depth: 'D1 · DAG',
    titleZh: 'API 网关令牌桶与退避契约',
    titleEn: 'API Gateway Rate-Limit & Backoff',
    summaryZh: '示例：固化 p99 < 40ms 限流策略与指数退避上限，写入 distributed-sys 共享记忆。',
    summaryEn: 'Demo: Locked p99 < 40ms rate-limit & backoff caps; indexed into distributed-sys memory.',
    tokens: '196 tok',
  },
  {
    id: 'sum-2',
    depth: 'D0 · LEAF',
    titleZh: 'OpenAPI 3.1 错误码与幂等规范',
    titleEn: 'OpenAPI 3.1 Error & Idempotency Spec',
    summaryZh: '示例：统一 REST/SSE 错误载荷与幂等键契约，供前端子对话跨分类直接检索复用。',
    summaryEn: 'Demo: Standardized REST/SSE error payloads & idempotency keys for cross-category UI recall.',
    tokens: '182 tok',
  },
  {
    id: 'sum-3',
    depth: 'MEMORY',
    titleZh: '数据库连接池与只读副本策略',
    titleEn: 'DB Pool & Read-Replica Routing',
    summaryZh: '示例：更新连接上限与健康探针配置，自动将早期冲突笔记标记为 superseded。',
    summaryEn: 'Demo: Updated pool ceilings & health probes; automatically superseded older config notes.',
    tokens: '158 tok',
  },
  {
    id: 'sum-4',
    depth: 'D1 · DAG',
    titleZh: 'Git Worktree 零冲突合并规范',
    titleEn: 'Git Worktree Safe-Merge Policy',
    summaryZh: '示例：corda/* 隔离分支每轮自动检查点提交；主工作区存在未提交改动时拒绝合入。',
    summaryEn: 'Demo: Per-turn corda/* checkpoints; refuses dirty host merges and aborts cleanly on conflict.',
    tokens: '188 tok',
  },
  {
    id: 'sum-5',
    depth: 'HERMES',
    titleZh: '基准压测与回归脚本蒸馏草稿',
    titleEn: 'Benchmark & Regression Skill Draft',
    summaryZh: '示例：从高分验收轨迹提炼自动化基准流程，沉淀为待人工审阅的 SKILL.md 草稿。',
    summaryEn: 'Demo: Distilled verified benchmark steps into a reviewable SKILL.md workflow draft.',
    tokens: '174 tok',
  },
  {
    id: 'sum-6',
    depth: 'CORE',
    titleZh: '永续主控极简汇报偏好',
    titleEn: 'Perpetual Brief Preference',
    summaryZh: '示例：YOLO 主控仅回报 1–2 句结论，完整报告与 Diff 自动路由至右侧最终产出舱。',
    summaryEn: 'Demo: Main replies stay 1–2 sentences; full artifacts route to Final Deliverables rail.',
    tokens: '122 tok',
  },
];

const FRESH_TURN_SAMPLES = [
  { tag: 'USER', zh: '拆解微服务契约与存储迁移任务', en: 'Fan out API spec & storage migration' },
  { tag: 'SUB #1', zh: '完成 OpenAPI 3.1 契约发布', en: 'Published OpenAPI 3.1 spec' },
  { tag: 'TOOL', zh: '隔离分支单测与基准全部通过', en: 'Worktree tests & bench green' },
  { tag: 'VECTOR', zh: '跨类召回「连接池退避策略」', en: 'Vector recall "pool backoff"' },
  { tag: 'DIFF', zh: 'corda/sub_a +48 -12 待审阅', en: 'corda/sub_a +48 -12 ready' },
  { tag: 'FOLD', zh: '触发 LCM 无损折叠 → 入金字塔', en: 'LCM lossless fold → pyramid' },
];

const MAX_TAIL = 6;
const SCOPE_POINTS = 36;

export const MemoryHudSection: React.FC<MemoryHudSectionProps> = ({ lang, modalOpen }) => {
  const [revealRef, revealed] = useReveal(0.14);
  const [inViewRef, inView] = useInView(0.18);
  const docVisible = useDocumentVisible();
  const reducedMotion = useReducedMotion();
  const isNarrow = useMediaQuery('(max-width: 720px)');

  const [paused, setPaused] = useState(false);
  const [tick, setTick] = useState(11);
  const [promotedList, setPromotedList] = useState<DagCard[]>(() => PROMOTED_POOL.slice(0, 4));
  const [promotingBeam, setPromotingBeam] = useState(false);
  const [scopeSeries, setScopeSeries] = useState<number[]>(() => [
    14, 19, 25, 31, 38, 44, 15, 21, 27, 34, 41, 47, 16, 22, 28, 35, 42, 48, 17, 23, 29, 36, 43, 49, 16,
    22, 29, 35, 41, 46, 17, 23, 28, 34, 40, 26,
  ]);

  const setSectionRef = useCallback(
    (node: HTMLElement | null) => {
      revealRef.current = node;
      inViewRef.current = node;
    },
    [revealRef, inViewRef]
  );

  const running = !paused && !reducedMotion && inView && docVisible && !modalOpen;

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setTick((prev) => {
        const next = prev + 1;
        const tailCount = (next % MAX_TAIL) + 1;
        const isFoldStep = tailCount === MAX_TAIL;

        if (isFoldStep) {
          setPromotingBeam(true);
          const nextCard = PROMOTED_POOL[Math.floor(next / MAX_TAIL) % PROMOTED_POOL.length];
          setPromotedList((old) => [
            { ...nextCard, id: `${nextCard.id}-${next}` },
            ...old.slice(0, 5),
          ]);
          window.setTimeout(() => setPromotingBeam(false), 520);
        }

        const nextContextK = isFoldStep ? 16.4 : 16.4 + tailCount * 5.6;
        setScopeSeries((series) => [...series.slice(-(SCOPE_POINTS - 1)), nextContextK]);
        return next;
      });
    }, 680);
    return () => window.clearInterval(timer);
  }, [running]);

  const activeTailCount = (tick % MAX_TAIL) + 1;
  const currentContextK = scopeSeries[scopeSeries.length - 1] ?? 24.8;
  const visibleFeatured = isNarrow ? 2 : 4;

  // Build crisp sawtooth SVG path
  const svgW = 960;
  const svgH = 112;
  const maxVal = 128;
  const stepX = svgW / (SCOPE_POINTS - 1);
  const points = scopeSeries.map((v, i) => {
    const x = i * stepX;
    const y = svgH - 12 - (v / maxVal) * (svgH - 28);
    return [x, y] as const;
  });
  const linePath = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${svgW},${svgH - 10} L0,${svgH - 10} Z`;
  const baselineY = svgH - 12 - (13 / maxVal) * (svgH - 28);

  return (
    <section
      id="architecture"
      ref={setSectionRef}
      className={`sec ${revealed ? 'is-in' : ''}`}
      aria-labelledby="hud-heading"
    >
      <div className="wrap">
        <div className="sec-head">
          <p className="kicker rv" style={{ '--i': 0 } as React.CSSProperties}>
            <i aria-hidden="true" />
            {lang === 'zh' ? 'MEMORY & LOSSLESS DAG · 无损上下文压缩机制演示' : 'MEMORY & LOSSLESS DAG SIMULATION'}
          </p>
          <h2 id="hud-heading" className="rv" style={{ '--i': 1 } as React.CSSProperties}>
            {lang === 'zh' ? (
              <>
                长程对话万轮演进，
                <br />
                <span className="muted">工作上下文恒定可控。</span>
              </>
            ) : (
              <>
                Ten thousand turns later.
                <br />
                <span className="muted">Working context stays bounded.</span>
              </>
            )}
          </h2>
          <p className="sec-lede rv" style={{ '--i': 2 } as React.CSSProperties}>
            {lang === 'zh'
              ? '以下以合成示例轨迹演示 Letta 分层记忆与 Lossless-Claw 金字塔 DAG 的协同机理：原始消息 100% 不可变落盘 SQLite WAL，活跃尾部窗满载时自动折叠晋升为摘要节点与语义向量，工作上下文呈锯齿形周期回落。'
              : 'Illustrated below with synthetic example traces: every raw turn persists immutably in SQLite WAL. When the active fresh tail fills, Corda folds older turns into condensed DAG nodes and 256-dim semantic vectors — keeping working tokens in a bounded sawtooth well below 128K.'}
          </p>
        </div>

        {/* Full-Width Obsidian Telemetry Instrument Chassis (#0b0f17) */}
        <div className={`obsidian-hud hud-shell rv ${isNarrow ? 'is-narrow' : ''}`} style={{ '--i': 3 } as React.CSSProperties}>
          {/* Instrument Header Strip */}
          <div className="hud-topbar">
            <div className="hud-status-group">
              <span className={`hud-live-pill ${running ? 'is-live' : ''}`}>
                <i aria-hidden="true" />
                <span>{lang === 'zh' ? 'DEMO TRACE · 示例演示' : 'DEMO TRACE · LCM + LETTA'}</span>
              </span>
              <span className="hud-stat">
                {lang === 'zh' ? '工作窗' : 'Context'}{' '}
                <strong className="tabular">{currentContextK.toFixed(1)}K</strong> / 128K
              </span>
              <span className="hud-stat is-amber">
                {lang === 'zh' ? '示例节点' : 'Demo Nodes'}{' '}
                <strong className="tabular">{128 + Math.floor(tick / MAX_TAIL)}</strong>
              </span>
              <span className="hud-stat is-blue">
                {lang === 'zh' ? '原文尾部' : 'Fresh Tail'}{' '}
                <strong className="tabular">
                  {activeTailCount}/{MAX_TAIL}
                </strong>
              </span>
            </div>

            <button
              type="button"
              className="hud-pause-btn"
              onClick={() => setPaused((p) => !p)}
              aria-label={paused ? (lang === 'zh' ? '继续演示' : 'Play simulation') : lang === 'zh' ? '暂停演示' : 'Pause simulation'}
            >
              {paused || reducedMotion ? <Play size={12} fill="currentColor" /> : <Pause size={12} />}
              <span>{paused || reducedMotion ? (lang === 'zh' ? '继续' : 'Play') : lang === 'zh' ? '暂停' : 'Pause'}</span>
            </button>
          </div>

          {/* Dual Pane Visualizer: Upper Amber Consolidated Tier + Lower Cobalt Fresh Tail */}
          <div className="hud-stage-box">
            {/* Upper Row: Consolidated DAG Summaries & Shared Memories (--mem amber) */}
            <div className="hud-tier">
              <div className="hud-tier-head">
                <span className="hud-tier-label is-amber">
                  {lang === 'zh' ? '示例摘要金字塔与共享索引 (Consolidated Tier)' : 'Example DAG Frontier & Shared Index'}
                </span>
                <span className="hud-tier-sub">
                  {lang === 'zh'
                    ? '256d 双语向量 + CJK FTS5 混合检索 · 随时 lcm_expand 无损展开原话'
                    : '256d bilingual vector + CJK FTS5 · verbatim lcm_expand on demand'}
                </span>
              </div>

              <div className="hud-mem-grid">
                {/* Compressed older archive slivers on the left */}
                <div className="hud-slivers" aria-hidden="true">
                  {[0, 1, 2, 3, 4].map((s) => (
                    <span key={s} className="hud-sliver" style={{ opacity: 0.25 + s * 0.14 }} />
                  ))}
                </div>

                {/* Active visible promoted knowledge cards */}
                <div className="hud-mem-cards">
                  {promotedList.slice(0, visibleFeatured).map((card, idx) => (
                    <div
                      key={card.id}
                      className={`hud-mem-card ${idx === 0 && promotingBeam ? 'is-promoting' : ''}`}
                    >
                      <div className="hud-mem-card-top">
                        <span className="hud-mem-chip">{card.depth}</span>
                        <span className="hud-mem-tok tabular">{card.tokens}</span>
                      </div>
                      <div className="hud-mem-title">{lang === 'zh' ? card.titleZh : card.titleEn}</div>
                      <p className="hud-mem-desc">{lang === 'zh' ? card.summaryZh : card.summaryEn}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Center Promotion Conduit & Glowing Fold Pulse */}
            <div className="hud-divider">
              <span className={`hud-promo-beacon ${promotingBeam ? 'is-firing' : ''}`}>
                {promotingBeam
                  ? lang === 'zh'
                    ? '▲ 无损折叠晋升中 · SQLite WAL 已落盘'
                    : '▲ Lossless Fold Promoting · Immutable WAL Saved'
                  : lang === 'zh'
                    ? 'SQLite WAL 不可变原文底座 ⇄ 摘要金字塔'
                    : 'Immutable SQLite WAL ⇄ DAG Pyramid'}
              </span>
            </div>

            {/* Lower Row: Active Fresh Tail Turn Buffer (--see cobalt) */}
            <div className="hud-tier">
              <div className="hud-tier-head">
                <span className="hud-tier-label is-blue">
                  {lang === 'zh' ? '活跃原文尾部窗 (Fresh Tail Buffer)' : 'Active Fresh Tail Window'}
                </span>
                <span className="hud-tier-sub">
                  {lang === 'zh'
                    ? '满 6 轮自动触发 Depth-0 无损压缩并释放工作窗空间'
                    : 'Auto-folds into Depth-0 leaf node at 6 turns, freeing working budget'}
                </span>
              </div>

              <div className="hud-tail-grid">
                {FRESH_TURN_SAMPLES.map((sample, idx) => {
                  const filled = idx < activeTailCount;
                  const isNewest = idx === activeTailCount - 1;
                  return (
                    <div
                      key={sample.tag}
                      className={`hud-tail-slot ${filled ? 'is-filled' : ''} ${isNewest ? 'is-latest' : ''}`}
                    >
                      {filled ? (
                        <>
                          <span className="hud-tail-tag">{sample.tag}</span>
                          <span className="hud-tail-text">{lang === 'zh' ? sample.zh : sample.en}</span>
                        </>
                      ) : (
                        <span className="hud-tail-empty tabular">SLOT 0{idx + 1}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Bottom Real-Time Sawtooth Context Scope SVG */}
          <div className="hud-scope-wrap">
            <div className="hud-scope-legend">
              <span>
                <i style={{ background: '#4a5568' }} />
                {lang === 'zh' ? 'Core Memory 常驻块' : 'Core Memory'}
              </span>
              <span>
                <i style={{ background: '#f0a63a' }} />
                {lang === 'zh' ? '前沿 DAG + 共享索引' : 'DAG Frontier + Index'}
              </span>
              <span>
                <i style={{ background: '#5b95ff' }} />
                {lang === 'zh' ? '工作窗锯齿波形 (示例)' : 'Working Context Sawtooth'}
              </span>
              <span className="hud-scope-right tabular">128K ceiling</span>
            </div>

            <svg viewBox={`0 0 ${svgW} ${svgH}`} className="hud-scope-svg" role="img" aria-label={lang === 'zh' ? '工作上下文锯齿形无损压缩实时波形图' : 'Real-time sawtooth context usage scope'}>
              <defs>
                <linearGradient id="cordaScopeFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#5b95ff" stopOpacity="0.34" />
                  <stop offset="100%" stopColor="#5b95ff" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              {/* 128K dotted limit line */}
              <line x1="0" y1="14" x2={svgW} y2="14" stroke="rgba(255,255,255,0.14)" strokeDasharray="4 5" />
              {/* Amber persistent Core + DAG floor */}
              <rect x="0" y={baselineY} width={svgW} height={svgH - 10 - baselineY} fill="rgba(240,166,58,0.22)" />
              <line x1="0" y1={baselineY} x2={svgW} y2={baselineY} stroke="#f0a63a" strokeWidth="1.5" strokeOpacity="0.7" />
              {/* Sawtooth area & glowing curve */}
              <path d={areaPath} fill="url(#cordaScopeFill)" />
              <path d={linePath} fill="none" stroke="#5b95ff" strokeWidth="2.2" strokeLinejoin="round" />
              {/* Live right-edge pulse dot */}
              {points.length > 0 && (
                <circle
                  cx={points[points.length - 1][0]}
                  cy={points[points.length - 1][1]}
                  r="4"
                  fill="#8db4ff"
                />
              )}
            </svg>
          </div>
        </div>
      </div>
    </section>
  );
};
