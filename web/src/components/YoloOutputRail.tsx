import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  CornerDownLeft,
  Database,
  Expand,
  FileText,
  GitBranch,
  GitMerge,
  Image as ImageIcon,
  Layers,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Network,
  Play,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { glideIndicator, triggerCausticSweep, triggerSonarPulse } from '../motion/springEngine';
import type {
  CategoryItem,
  ClarificationPayload,
  PtySessionItem,
  QueuedTurnItem,
  ResolveClarificationInput,
  RuntimeToolLogEntry,
  StreamOverlayState,
  ThreadItem,
  YoloArtifactCard,
} from '../types';
import { AnnotatableReviewView } from './AnnotatableReviewView';
import { ClarificationCard } from './ClarificationCard';
import { DeliverableMediaGallery } from './DeliverableMediaGallery';
import { InteractivePtyPanel } from './InteractivePtyPanel';
import { MarkdownView } from './MarkdownView';
import {
  AnimCopyCheckIcon,
  ModelGlyphCrystal,
  StatusLoadingSpinner,
  ThinkingSpark,
  resolveEffortTier,
  resolveModelBrand,
} from './PrismIcons';

interface YoloOutputRailProps {
  artifacts: YoloArtifactCard[];
  toolLogs: RuntimeToolLogEntry[];
  threads: ThreadItem[];
  categories: CategoryItem[];
  activeRuns: Set<string>;
  streams: Record<string, StreamOverlayState>;
  mainStream: StreamOverlayState | null;
  mainActiveStreams?: StreamOverlayState[];
  mainQueuedItems?: QueuedTurnItem[];
  isMainRunning: boolean;
  mainProvider: string;
  mainModel: string;
  showTerminalCard: boolean;
  highlightSeq: number;
  finalArrivalSeq?: number;
  unreadFinalCount?: number;
  onClearUnreadFinal?: () => void;
  workingDir?: string;
  pendingClarification?: { messageId: string; clarification: ClarificationPayload } | null;
  onStopRun?: (runId?: string) => void;
  onCancelQueueItem?: (queueId: string) => void;
  onPromoteQueueItem?: (queueId: string) => void;
  onDismissArtifact: (id: string) => void;
  onClearArtifacts: () => void;
  onClearTerminal: () => void;
  onSaveToMemory: (title: string, content: string, category?: string) => Promise<void>;
  onSelectThread: (threadId: string) => void;
  onExecTerminal: (command: string) => Promise<void>;
  onResolveClarification?: (payload: ResolveClarificationInput) => Promise<void>;
  onMergeWorktree?: (threadId: string) => Promise<void>;
  onDiscardWorktree?: (threadId: string) => Promise<void>;
  onDistillSkill?: (threadId: string) => Promise<void>;
  onDesignPickToChat?: (prompt: string, threadId?: string) => void;
  ptySessions?: PtySessionItem[];
  ptyScrollbackMap?: Record<string, string>;
  onRefreshPtySessions?: () => Promise<void>;
  onSeedPtyScrollback?: (ptyId: string, text: string) => void;
  ptyFocusSeq?: number;
  onNotify?: (msg: string) => void;
}

type RailTab = 'all' | 'final' | 'process' | 'terminal' | 'swarm';

const KIND_META: Record<
  YoloArtifactCard['kind'],
  { label: string; color: string; icon: React.ReactNode }
> = {
  deliverable: { label: '最终产出', color: 'var(--prism-emerald)', icon: <Award size={11.5} /> },
  response: { label: '完整产出', color: 'var(--primary)', icon: <FileText size={11.5} /> },
  report: { label: '深度报告', color: 'var(--prism-emerald)', icon: <Sparkles size={11.5} /> },
  plan: { label: '执行方案', color: 'var(--prism-amber)', icon: <Layers size={11.5} /> },
  code: { label: '代码片段', color: 'var(--prism-iris)', icon: <Code2 size={11.5} /> },
  fold: { label: '汇报日志', color: 'var(--prism-sky)', icon: <GitBranch size={11.5} /> },
  memory: { label: '记忆沉淀', color: 'var(--prism-sky)', icon: <Database size={11.5} /> },
  dispatch: { label: '派发回执', color: 'var(--prism-iris)', icon: <Network size={11.5} /> },
};

const QUICK_CMDS = ['git status -s', 'agy usage', 'ls -la'];

export const YoloOutputRail: React.FC<YoloOutputRailProps> = ({
  artifacts,
  toolLogs,
  threads,
  categories,
  activeRuns,
  streams,
  mainStream,
  mainActiveStreams = [],
  mainQueuedItems = [],
  isMainRunning,
  mainProvider,
  mainModel,
  showTerminalCard,
  highlightSeq,
  finalArrivalSeq = 0,
  unreadFinalCount = 0,
  onClearUnreadFinal,
  workingDir,
  pendingClarification,
  onStopRun,
  onCancelQueueItem,
  onPromoteQueueItem,
  onDismissArtifact,
  onClearArtifacts,
  onClearTerminal,
  onSaveToMemory,
  onSelectThread,
  onExecTerminal,
  onResolveClarification,
  onMergeWorktree,
  onDiscardWorktree,
  onDistillSkill,
  onDesignPickToChat,
  ptySessions = [],
  ptyScrollbackMap = {},
  onRefreshPtySessions,
  onSeedPtyScrollback,
  ptyFocusSeq = 0,
  onNotify,
}) => {
  const [railTab, setRailTab] = useState<RailTab>('all');
  const [termMode, setTermMode] = useState<'quick' | 'pty'>('quick');
  const [readerAnnotateMode, setReaderAnnotateMode] = useState(false);
  const [diffAnnotateCards, setDiffAnnotateCards] = useState<Set<string>>(new Set());
  const [isWide, setIsWide] = useState(false);
  const [terminalExpanded, setTerminalExpanded] = useState(false);
  const [processCollapsed, setProcessCollapsed] = useState(false);
  const [cmdInput, setCmdInput] = useState('');
  const [cmdRunning, setCmdRunning] = useState(false);
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set());
  const [expandedDiffs, setExpandedDiffs] = useState<Set<string>>(new Set());
  const [distilledThreads, setDistilledThreads] = useState<Set<string>>(new Set());
  const [busyWorktreeId, setBusyWorktreeId] = useState<string | null>(null);
  const [readerCard, setReaderCard] = useState<YoloArtifactCard | null>(null);
  const [celebrateId, setCelebrateId] = useState<string | null>(null);
  const [arrivalBannerCard, setArrivalBannerCard] = useState<YoloArtifactCard | null>(null);

  const deckScrollRef = useRef<HTMLDivElement>(null);
  const firstFinalRef = useRef<HTMLElement>(null);
  const firstProcessRef = useRef<HTMLElement>(null);
  const termScrollRef = useRef<HTMLDivElement>(null);
  const readerDlgRef = useRef<HTMLDialogElement>(null);
  const lastArtifactIdRef = useRef<string | null>(null);
  const lastFinalArrivalRef = useRef<number>(finalArrivalSeq);
  const tabsRef = useRef<HTMLDivElement>(null);
  const tabPillRef = useRef<HTMLSpanElement>(null);
  const tabBtnRefs = useRef<Record<RailTab, HTMLButtonElement | null>>({
    all: null,
    final: null,
    process: null,
    terminal: null,
    swarm: null,
  });
  const prevTabRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const [tabPillRect, setTabPillRect] = useState<{ left: number; width: number } | null>(null);

  const finalArtifacts = useMemo(
    () => artifacts.filter((a) => a.tier === 'final'),
    [artifacts]
  );
  const processArtifacts = useMemo(
    () => artifacts.filter((a) => a.tier !== 'final'),
    [artifacts]
  );

  const subThreads = useMemo(
    () => threads.filter((t) => t.kind === 'sub'),
    [threads]
  );
  const runningSubThreads = useMemo(
    () => subThreads.filter((t) => activeRuns.has(t.id) || t.status === 'running'),
    [subThreads, activeRuns]
  );

  useLayoutEffect(() => {
    const wrap = tabsRef.current;
    const btn = tabBtnRefs.current[railTab];
    if (!wrap || !btn) return;
    const wr = wrap.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    const nextBox = { left: br.left - wr.left, top: br.top - wr.top, width: br.width, height: br.height };
    setTabPillRect({ left: nextBox.left, width: nextBox.width });
    if (prevTabRectRef.current && tabPillRef.current) {
      glideIndicator(tabPillRef.current, prevTabRectRef.current, nextBox, {
        durationMs: 215,
        stiffness: 440,
        damping: 33,
        slot: 'yolo-tab-glide',
      });
    }
    prevTabRectRef.current = nextBox;
  }, [railTab, isWide, finalArtifacts.length, processArtifacts.length, unreadFinalCount, toolLogs.length, runningSubThreads.length]);

  const catColorMap = useMemo(
    () => new Map(categories.map((c) => [c.slug, c.color])),
    [categories]
  );
  const catNameMap = useMemo(
    () => new Map(categories.map((c) => [c.slug, c.name])),
    [categories]
  );

  // Sync fullscreen reader <dialog>
  useEffect(() => {
    const dlg = readerDlgRef.current;
    if (!dlg) return;
    if (readerCard && !dlg.open) dlg.showModal();
    else if (!readerCard && dlg.open) dlg.close();
    if (!readerCard) setReaderAnnotateMode(false);
  }, [readerCard]);

  // Switch directly to Interactive PTY tab when requested from Needs-You inbox
  useEffect(() => {
    if (!ptyFocusSeq) return;
    setRailTab('terminal');
    setTermMode('pty');
  }, [ptyFocusSeq]);

  // Trigger dramatic Luminous Arrival Effect when a new Final Deliverable arrives!
  useEffect(() => {
    if (!finalArrivalSeq || finalArrivalSeq === lastFinalArrivalRef.current) return;
    lastFinalArrivalRef.current = finalArrivalSeq;
    const newestFinal = finalArtifacts[0];
    if (!newestFinal) return;
    setCelebrateId(newestFinal.id);
    setArrivalBannerCard(newestFinal);
    if (railTab === 'terminal' || railTab === 'process') {
      setRailTab('final');
    }
    requestAnimationFrame(() => {
      deckScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      if (firstFinalRef.current) {
        triggerSonarPulse(firstFinalRef.current);
        triggerCausticSweep(firstFinalRef.current);
      }
    });
    const timer = window.setTimeout(() => {
      setCelebrateId((cur) => (cur === newestFinal.id ? null : cur));
    }, 9500);
    return () => window.clearTimeout(timer);
  }, [finalArrivalSeq, finalArtifacts, railTab]);

  // Trigger subtle glass sweep on newest process card arrival
  useEffect(() => {
    const newest = artifacts[0];
    if (!newest || newest.id === lastArtifactIdRef.current) return;
    lastArtifactIdRef.current = newest.id;
    requestAnimationFrame(() => {
      const targetEl = newest.tier === 'final' ? firstFinalRef.current : firstProcessRef.current;
      if (targetEl) triggerCausticSweep(targetEl);
    });
  }, [artifacts]);

  // Pulse & scroll to top final deliverable when user clicks "右侧产出舱" from center stage
  useEffect(() => {
    if (!highlightSeq) return;
    if (railTab === 'terminal') setRailTab(finalArtifacts.length > 0 ? 'final' : 'all');
    requestAnimationFrame(() => {
      deckScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      const target = firstFinalRef.current || firstProcessRef.current;
      if (target) {
        triggerSonarPulse(target);
        triggerCausticSweep(target);
      }
    });
  }, [highlightSeq, railTab, finalArtifacts.length]);

  // Auto-scroll runtime terminal to latest output
  useEffect(() => {
    const el = termScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [toolLogs.length, railTab]);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      // ignore
    }
  };

  const handleSaveCard = async (card: YoloArtifactCard) => {
    const memCat = card.kind === 'plan' ? 'plan' : card.kind === 'code' ? 'architecture' : 'fact';
    await onSaveToMemory(card.title, card.content, memCat);
    setSavedIds((prev) => new Set(prev).add(card.id));
  };

  const handleRunCommand = async (rawCmd?: string) => {
    const cmd = (rawCmd ?? cmdInput).trim();
    if (!cmd || cmdRunning) return;
    setCmdRunning(true);
    setCmdInput('');
    setHistoryIdx(-1);
    setCmdHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 30));
    try {
      await onExecTerminal(cmd);
    } finally {
      setCmdRunning(false);
    }
  };

  const handleSelectTab = (tab: RailTab) => {
    setRailTab(tab);
    if (tab === 'final' && onClearUnreadFinal) {
      onClearUnreadFinal();
    }
  };

  const anyBusy = isMainRunning || runningSubThreads.length > 0 || cmdRunning;
  const activeToolRunning = toolLogs.some((l) => /running|active|pending|in_progress/i.test(l.state));

  const liveMainList = useMemo<StreamOverlayState[]>(() => {
    if (mainActiveStreams.length > 0) return mainActiveStreams;
    if (isMainRunning && mainStream) return [mainStream];
    if (isMainRunning) {
      return [
        {
          runId: 'main',
          threadId: 'main',
          visibleText: '',
          thinkingText: '',
          provider: mainProvider,
          model: mainModel,
          stage: 'connecting',
        },
      ];
    }
    return [];
  }, [mainActiveStreams, isMainRunning, mainStream, mainProvider, mainModel]);

  const showFinalSection = railTab === 'all' || railTab === 'final';
  const showProcessSection = railTab === 'all' || railTab === 'process';
  const showLiveDeck = railTab === 'all' || railTab === 'process';
  const showSwarmSection = railTab === 'swarm' || (railTab === 'all' && runningSubThreads.length > 0);
  const showTerminalSection = railTab === 'terminal' || (railTab === 'all' && showTerminalCard);

  return (
    <aside
      className={`yolo-output-rail ${isWide ? 'is-wide' : ''} ${isMainRunning ? 'is-receiving' : ''} ${
        celebrateId ? 'has-final-celebration' : ''
      }`}
      aria-label="YOLO 右侧实时结果与命令行输出舱"
    >
      {/* Top Header */}
      <div className="yolo-rail-head">
        <div className="yolo-rail-title-wrap">
          {anyBusy ? (
            <StatusLoadingSpinner size={14} />
          ) : (
            <span className="status-dot is-online" />
          )}
          <span className="yolo-rail-title">实时产出舱</span>
          <span className="mini-chip" style={{ fontSize: 10, padding: '0 6px' }}>
            {anyBusy ? 'LIVE SYNC' : `${finalArtifacts.length} 终产 · ${processArtifacts.length} 过程`}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {artifacts.length > 0 && (
            <button
              type="button"
              className="prism-btn is-icon is-ghost"
              style={{ width: 25, height: 25 }}
              onClick={onClearArtifacts}
              title="清空右侧短期产物卡片（不影响无损历史与共享记忆）"
              aria-label="清空短期产物卡片"
            >
              <Trash2 size={12.5} />
            </button>
          )}
          <button
            type="button"
            className="prism-btn is-icon is-ghost"
            style={{ width: 25, height: 25 }}
            onClick={() => setIsWide((v) => !v)}
            title={isWide ? '恢复标准右侧栏宽度' : '展宽右侧输出栏便于阅读长报告与动图'}
            aria-label={isWide ? '收窄输出栏' : '展宽输出栏'}
          >
            {isWide ? <Minimize2 size={12.5} /> : <Maximize2 size={12.5} />}
          </button>
        </div>
      </div>

      {/* Mode Filter Tabs with 1:1 FLIP Spring Glide Pill (Clear Final vs Process Split!) */}
      <div
        ref={tabsRef}
        className={`yolo-rail-tabs ${tabPillRect ? 'has-glide' : ''}`}
        role="tablist"
        aria-label="右侧栏视图筛选"
      >
        {tabPillRect && (
          <span
            ref={tabPillRef}
            className="yolo-rail-glide-pill"
            style={{
              left: `${Math.round(tabPillRect.left)}px`,
              width: `${Math.round(tabPillRect.width)}px`,
            }}
            aria-hidden="true"
          />
        )}
        <button
          ref={(el) => {
            tabBtnRefs.current.all = el;
          }}
          type="button"
          role="tab"
          aria-selected={railTab === 'all'}
          className={`yolo-rail-tab ${railTab === 'all' ? 'is-active' : ''}`}
          onClick={() => handleSelectTab('all')}
        >
          全部
        </button>
        <button
          ref={(el) => {
            tabBtnRefs.current.final = el;
          }}
          type="button"
          role="tab"
          aria-selected={railTab === 'final'}
          className={`yolo-rail-tab is-final-tab ${railTab === 'final' ? 'is-active' : ''} ${
            unreadFinalCount > 0 ? 'has-unread-final' : ''
          }`}
          onClick={() => handleSelectTab('final')}
        >
          {unreadFinalCount > 0 && <span className="yolo-tab-alert-dot" aria-hidden="true" />}
          最终产出
          <span className="yolo-rail-tab-count">
            {unreadFinalCount > 0 ? `+${unreadFinalCount}` : finalArtifacts.length}
          </span>
        </button>
        <button
          ref={(el) => {
            tabBtnRefs.current.process = el;
          }}
          type="button"
          role="tab"
          aria-selected={railTab === 'process'}
          className={`yolo-rail-tab ${railTab === 'process' ? 'is-active' : ''}`}
          onClick={() => handleSelectTab('process')}
        >
          过程产物
          <span className="yolo-rail-tab-count">{processArtifacts.length}</span>
        </button>
        <button
          ref={(el) => {
            tabBtnRefs.current.terminal = el;
          }}
          type="button"
          role="tab"
          aria-selected={railTab === 'terminal'}
          className={`yolo-rail-tab ${railTab === 'terminal' ? 'is-active' : ''}`}
          onClick={() => handleSelectTab('terminal')}
        >
          命令行
          <span className="yolo-rail-tab-count">{toolLogs.length}</span>
        </button>
        <button
          ref={(el) => {
            tabBtnRefs.current.swarm = el;
          }}
          type="button"
          role="tab"
          aria-selected={railTab === 'swarm'}
          className={`yolo-rail-tab ${railTab === 'swarm' ? 'is-active' : ''}`}
          onClick={() => handleSelectTab('swarm')}
        >
          多代理
          <span className="yolo-rail-tab-count">
            {runningSubThreads.length > 0 ? `${runningSubThreads.length}⚡` : subThreads.length}
          </span>
        </button>
      </div>

      {/* Upper Scrollable Deck */}
      {railTab !== 'terminal' && (
        <div ref={deckScrollRef} className="yolo-deck-scroll prism-scroll">
          {/* 0. Luminous Final Deliverable Arrival Celebration Banner */}
          {arrivalBannerCard && showFinalSection && (
            <div className="yolo-final-arrival-banner" role="status" aria-live="polite">
              <div className="yolo-arrival-sweep" aria-hidden="true" />
              <div className="yolo-arrival-left">
                <span className="yolo-arrival-spark">
                  <Award size={13} />
                </span>
                <div className="yolo-arrival-copy">
                  <div className="yolo-arrival-kicker">✦ 最终产出结果已送达</div>
                  <div className="yolo-arrival-title" title={arrivalBannerCard.title}>
                    {arrivalBannerCard.title}
                  </div>
                </div>
              </div>
              <div className="yolo-arrival-actions">
                <button
                  type="button"
                  className="yolo-arrival-btn"
                  onClick={() => {
                    setReaderCard(arrivalBannerCard);
                    setArrivalBannerCard(null);
                    onClearUnreadFinal?.();
                  }}
                >
                  立即检阅
                </button>
                <button
                  type="button"
                  className="prism-btn is-icon is-ghost"
                  style={{ width: 20, height: 20 }}
                  onClick={() => {
                    setArrivalBannerCard(null);
                    onClearUnreadFinal?.();
                  }}
                  aria-label="关闭提醒横幅"
                >
                  <X size={11.5} />
                </button>
              </div>
            </div>
          )}

          {/* 0.5 Pending Clarification Card */}
          {pendingClarification && onResolveClarification && !isMainRunning && (
            <ClarificationCard
              messageId={pendingClarification.messageId}
              clarification={pendingClarification.clarification}
              variant="rail"
              disabled={isMainRunning}
              onResolve={onResolveClarification}
              onSelectThread={onSelectThread}
            />
          )}

          {/* 1. FINAL DELIVERABLES SECTION (Distinguished with Luminous Effects + Visual Media Gallery!) */}
          {showFinalSection && (
            <section className="yolo-final-section" aria-label="最终产出结果栏目">
              <div className="yolo-tier-header is-final">
                <div className="yolo-tier-header-left">
                  <span className="yolo-tier-beacon" aria-hidden="true" />
                  <Award size={13} color="var(--prism-emerald)" />
                  <span className="yolo-tier-title">最终产出结果</span>
                  <span className="yolo-tier-count mono">{finalArtifacts.length}</span>
                </div>
                {railTab === 'all' && finalArtifacts.length > 0 && (
                  <button
                    type="button"
                    className="yolo-tier-link"
                    onClick={() => handleSelectTab('final')}
                  >
                    专注检阅 <ArrowUpRight size={10.5} />
                  </button>
                )}
              </div>

              {finalArtifacts.length === 0 ? (
                <div className="yolo-empty-mini is-final-empty">
                  <Sparkles size={15} color="var(--prism-emerald)" />
                  <div>子对话或主控完成后的完整报告、动图与可视化成果将带着光效提醒呈现在这里。</div>
                </div>
              ) : (
                finalArtifacts.map((card, idx) => {
                  const isExpanded = expandedCards.has(card.id);
                  const isLong = card.content.length > 480 || card.content.split('\n').length > 10;
                  const isSaved = savedIds.has(card.id);
                  const isCelebrating = celebrateId === card.id;
                  const media = card.media || [];
                  const gifCount = media.filter((m) => m.kind === 'gif').length;
                  const visualCount = media.filter((m) => ['gif', 'image', 'svg', 'video'].includes(m.kind)).length;
                  const catLabel = card.categoryName || (card.category ? catNameMap.get(card.category) || card.category : '');
                  const catColor = card.category ? catColorMap.get(card.category) : undefined;

                  return (
                    <article
                      key={card.id}
                      ref={idx === 0 ? firstFinalRef : undefined}
                      className={`yolo-final-card ${card.isNew ? 'is-fresh' : ''} ${
                        isCelebrating ? 'is-celebrating' : ''
                      }`}
                      onMouseEnter={() => {
                        if (isCelebrating) onClearUnreadFinal?.();
                      }}
                    >
                      <div className="yolo-final-card-glow" aria-hidden="true" />
                      <div className="yolo-card-head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', minWidth: 0 }}>
                          <span className="yolo-final-badge">
                            <Award size={11} />
                            最终产出
                          </span>
                          {catLabel && (
                            <span
                              className="mini-chip"
                              style={{
                                fontSize: 10,
                                padding: '0 6px',
                                borderColor: catColor ? `color-mix(in oklab, ${catColor} 45%, transparent)` : undefined,
                              }}
                            >
                              {catLabel}
                            </span>
                          )}
                          {visualCount > 0 && (
                            <span className="yolo-media-count-pill">
                              <ImageIcon size={10} />
                              {gifCount > 0 ? `${gifCount} 动图` : `${visualCount} 图像`}
                            </span>
                          )}
                          {card.qualityGate && (
                            <span
                              className={`yolo-qgate-pill ${card.qualityGate.passed ? 'is-pass' : 'is-warn'}`}
                              title={card.qualityGate.checks
                                .map((ck) => `${ck.passed ? '✓' : '⚠'} ${ck.label}${ck.detail ? `: ${ck.detail}` : ''}`)
                                .join('\n')}
                            >
                              {card.qualityGate.passed ? <CheckCircle2 size={10} /> : <AlertTriangle size={10} />}
                              质检 {card.qualityGate.score}%
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                          <span className="mono" style={{ fontSize: 10, color: 'var(--fg-muted)', marginRight: 2 }}>
                            {new Date(card.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          <button
                            type="button"
                            className="prism-btn is-icon is-ghost"
                            style={{ width: 22, height: 22 }}
                            onClick={() => setReaderCard(card)}
                            title="全屏检阅完整报告与高清画廊"
                            aria-label="全屏检阅"
                          >
                            <Expand size={11.5} />
                          </button>
                          <button
                            type="button"
                            className="prism-btn is-icon is-ghost"
                            style={{ width: 22, height: 22 }}
                            onClick={() => onDismissArtifact(card.id)}
                            title="移出产出栏"
                            aria-label="关闭卡片"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      </div>

                      <div className="yolo-final-card-title">{card.title}</div>

                      {/* Corda 2.0 Task Execution Trace & Deterministic CLI Registration Capsule */}
                      {(card.trace || card.registered) && (
                        <div
                          className="mono"
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: 10.2,
                            color: 'var(--fg-muted)',
                            marginBottom: 6,
                          }}
                        >
                          {card.registered && (
                            <span className="mini-chip is-done" style={{ fontSize: 9.8, padding: '0 6px' }}>
                              CLI 确定性登记
                            </span>
                          )}
                          {card.trace && (
                            <>
                              <span className="mini-chip" style={{ fontSize: 9.8, padding: '0 6px' }}>
                                ⏱ {(card.trace.duration_ms / 1000).toFixed(1)}s
                              </span>
                              <span className="mini-chip" style={{ fontSize: 9.8, padding: '0 6px' }}>
                                🛠 {card.trace.tool_count} tools
                              </span>
                              <span className="mini-chip" style={{ fontSize: 9.8, padding: '0 6px' }}>
                                🪙 {card.trace.token_in + card.trace.token_out} tok
                              </span>
                              {card.trace.memory_hits > 0 && (
                                <span className="mini-chip" style={{ fontSize: 9.8, padding: '0 6px' }}>
                                  🧠 {card.trace.memory_hits} mem
                                </span>
                              )}
                              {card.trace.failover_from && (
                                <span className="mini-chip" style={{ fontSize: 9.8, padding: '0 6px', color: '#f59e0b' }}>
                                  ⚡ 容灾接力 ← {card.trace.failover_from}
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      {/* Live Visual Media Gallery (GIFs / Stickers / Images / Design Mode Preview HTML) */}
                      {media.length > 0 && (
                        <DeliverableMediaGallery
                          media={media}
                          compact={!isWide}
                          maxGridItems={isWide ? 9 : 6}
                          threadId={card.threadId}
                          onDesignPickToChat={onDesignPickToChat}
                        />
                      )}

                      {/* P1-B: Isolated Git Worktree Live Diff & Safe Merge/Discard Box */}
                      {card.gitDiff?.has_changes && (
                        <div className="yolo-diff-box">
                          <div className="yolo-diff-head">
                            <span className="yolo-diff-branch mono">
                              <GitBranch size={11} />
                              {card.gitDiff.branch || 'worktree'}
                            </span>
                            <span className="yolo-diff-stats mono">
                              <span className="is-add">+{card.gitDiff.total_insertions || 0}</span>
                              <span className="is-del">-{card.gitDiff.total_deletions || 0}</span>
                              <span>· {card.gitDiff.changed_files?.length || 0} 文件</span>
                            </span>
                          </div>
                          {expandedDiffs.has(card.id) && card.gitDiff.diff_excerpt && (
                            diffAnnotateCards.has(card.id) ? (
                              <AnnotatableReviewView
                                threadId={card.threadId || 'main'}
                                deliverableId={card.id}
                                targetType="diff"
                                content={card.gitDiff.diff_excerpt}
                                maxHeight={260}
                                onDispatched={(cnt) => {
                                  onNotify?.(`已将 ${cnt} 条代码行级批注打包发回子对话返工`);
                                  setDiffAnnotateCards((prev) => {
                                    const next = new Set(prev);
                                    next.delete(card.id);
                                    return next;
                                  });
                                }}
                              />
                            ) : (
                              <pre className="yolo-diff-pre prism-scroll">
                                {card.gitDiff.diff_excerpt.split('\n').map((line, li) => (
                                  <span
                                    key={li}
                                    className={
                                      line.startsWith('+') && !line.startsWith('+++')
                                        ? 'diff-line-add'
                                        : line.startsWith('-') && !line.startsWith('---')
                                          ? 'diff-line-del'
                                          : line.startsWith('@@')
                                            ? 'diff-line-hunk'
                                            : 'diff-line-ctx'
                                    }
                                  >
                                    {line}
                                    {'\n'}
                                  </span>
                                ))}
                              </pre>
                            )
                          )}
                          <div className="yolo-diff-actions">
                            <button
                              type="button"
                              className="yolo-card-act"
                              onClick={() =>
                                setExpandedDiffs((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(card.id)) next.delete(card.id);
                                  else next.add(card.id);
                                  return next;
                                })
                              }
                            >
                              {expandedDiffs.has(card.id) ? '收起 Diff' : '查看 Diff'}
                            </button>
                            {card.gitDiff.diff_excerpt && (
                              <button
                                type="button"
                                className="yolo-card-act"
                                onClick={() => {
                                  setExpandedDiffs((prev) => new Set(prev).add(card.id));
                                  setDiffAnnotateCards((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(card.id)) next.delete(card.id);
                                    else next.add(card.id);
                                    return next;
                                  });
                                }}
                              >
                                <MessageSquarePlus size={11} />
                                {diffAnnotateCards.has(card.id) ? '退出批注' : '行级批注'}
                              </button>
                            )}
                            {card.threadId && onMergeWorktree && (
                              <button
                                type="button"
                                className="yolo-card-act is-final-primary"
                                disabled={busyWorktreeId === card.threadId}
                                onClick={async () => {
                                  setBusyWorktreeId(card.threadId!);
                                  try {
                                    await onMergeWorktree(card.threadId!);
                                  } finally {
                                    setBusyWorktreeId(null);
                                  }
                                }}
                              >
                                <GitMerge size={11} />
                                {busyWorktreeId === card.threadId ? '合并中…' : '合并分支'}
                              </button>
                            )}
                            {card.threadId && onDiscardWorktree && (
                              <button
                                type="button"
                                className="yolo-card-act"
                                disabled={busyWorktreeId === card.threadId}
                                onClick={async () => {
                                  setBusyWorktreeId(card.threadId!);
                                  try {
                                    await onDiscardWorktree(card.threadId!);
                                  } finally {
                                    setBusyWorktreeId(null);
                                  }
                                }}
                              >
                                丢弃分支
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Full Structured Markdown Report */}
                      {card.content.trim().length > 0 && (
                        <div className={`yolo-card-body yolo-final-body prism-scroll ${isExpanded ? 'is-expanded' : ''}`}>
                          <MarkdownView content={card.content} />
                        </div>
                      )}

                      <div className="yolo-card-foot">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="yolo-card-act is-final-primary"
                            onClick={() => setReaderCard(card)}
                          >
                            <Expand size={11} />
                            全屏检阅
                          </button>
                          <button
                            type="button"
                            className="yolo-card-act"
                            onClick={() => handleCopy(card.id, card.content)}
                            title="复制完整报告"
                          >
                            <AnimCopyCheckIcon copied={copiedId === card.id} size={11.5} />
                            {copiedId === card.id ? '已复制' : '复制'}
                          </button>
                          <button
                            type="button"
                            className={`yolo-card-act ${isSaved ? 'is-saved' : ''}`}
                            onClick={() => handleSaveCard(card)}
                            disabled={isSaved}
                            title="沉淀到 Letta 分类共享记忆库"
                          >
                            <BookmarkPlus size={11.5} />
                            {isSaved ? '已入记忆' : '存记忆'}
                          </button>
                          {card.threadId && card.threadId !== 'main' && onDistillSkill && (
                            <button
                              type="button"
                              className={`yolo-card-act ${distilledThreads.has(card.threadId) ? 'is-saved' : ''}`}
                              disabled={distilledThreads.has(card.threadId)}
                              title="Hermes 自演进：从该子对话的成功路径自动蒸馏 SKILL.md 技能草稿"
                              onClick={async () => {
                                await onDistillSkill(card.threadId!);
                                setDistilledThreads((prev) => new Set(prev).add(card.threadId!));
                              }}
                            >
                              <Wand2 size={11} />
                              {distilledThreads.has(card.threadId) ? '已蒸馏' : '蒸馏技能'}
                            </button>
                          )}
                          {card.threadId && card.threadId !== 'main' && (
                            <button
                              type="button"
                              className="yolo-card-act is-accent"
                              onClick={() => onSelectThread(card.threadId!)}
                            >
                              <ArrowUpRight size={11.5} />
                              子对话
                            </button>
                          )}
                        </div>

                        {isLong && (
                          <button
                            type="button"
                            className="yolo-card-act"
                            onClick={() =>
                              setExpandedCards((prev) => {
                                const next = new Set(prev);
                                if (next.has(card.id)) next.delete(card.id);
                                else next.add(card.id);
                                return next;
                              })
                            }
                          >
                            {isExpanded ? <ChevronUp size={11.5} /> : <ChevronDown size={11.5} />}
                            {isExpanded ? '收起' : '展开'}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })
              )}
            </section>
          )}

          {/* 2. Live Materializing Output Cards (1 per Concurrent Main runId) */}
          {showLiveDeck &&
            liveMainList.map((st, idx) => {
              const runBrand = resolveModelBrand(st.provider || mainProvider, st.model || mainModel);
              const runTier = resolveEffortTier(st.model || mainModel);
              const isMulti = liveMainList.length > 1;
              return (
                <article key={st.runId} className="yolo-live-card is-streaming" aria-live="polite">
                  <div className="yolo-live-card-sweep" aria-hidden="true" />
                  <div className="yolo-card-head yolo-live-head">
                    <div className="yolo-live-title-group">
                      <ModelGlyphCrystal brand={runBrand} tier={runTier} size={15} pulsing />
                      <span className="yolo-card-kind" style={{ color: 'var(--primary)' }}>
                        {isMulti ? `并发推演 #${idx + 1}` : '正在凝结产物'}
                      </span>
                    </div>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                      <span
                        className="yolo-live-status-pill"
                        title={st.visibleText ? `${st.visibleText.length} 字` : st.stage || '推演中'}
                      >
                        <StatusLoadingSpinner size={10} />
                        <span className="yolo-live-status-text">
                          {st.visibleText ? `${st.visibleText.length} 字` : st.stage || '推演中'}
                        </span>
                      </span>
                      {onStopRun && (
                        <button
                          type="button"
                          className="yolo-live-abort-btn"
                          onClick={() => onStopRun(st.runId === 'main' ? undefined : st.runId)}
                          title="单独中止本路主控推演"
                          aria-label={`中止并发产出 ${idx + 1}`}
                        >
                          <Square size={9} fill="currentColor" />
                        </button>
                      )}
                    </div>
                  </div>

                  {st.promptPreview && (
                    <div className="yolo-live-prompt-tag" title={st.promptPreview}>
                      指令：{st.promptPreview}
                    </div>
                  )}

                  {st.thinkingText && !st.visibleText && (
                    <div className="yolo-live-thinking-snippet">
                      <ThinkingSpark brand={runBrand} streaming />
                      <span>{st.thinkingText.slice(-160)}</span>
                    </div>
                  )}

                  <div className="yolo-live-card-body prism-scroll">
                    {st.visibleText ? (
                      <>
                        <MarkdownView content={st.visibleText} />
                        <span className="ink-cursor" aria-hidden="true" />
                      </>
                    ) : (
                      <div className="yolo-live-skeleton">
                        <span className="yolo-skel-bar" style={{ width: '88%' }} />
                        <span className="yolo-skel-bar" style={{ width: '72%' }} />
                        <span className="yolo-skel-bar" style={{ width: '54%' }} />
                      </div>
                    )}
                  </div>
                </article>
              );
            })}

          {/* 2.2 Pending Queued Main Turns Card */}
          {showLiveDeck && mainQueuedItems.length > 0 && (
            <div className="yolo-queue-deck" aria-label="排队待执行指令">
              <div className="yolo-section-caption">
                <span>排队待执行 ({mainQueuedItems.length})</span>
              </div>
              {mainQueuedItems.map((q) => (
                <div key={q.queue_id} className="yolo-queue-row">
                  <span className="mini-chip is-queued mono">#{q.position}</span>
                  <span className="yolo-queue-text" title={q.content}>
                    {q.prompt_preview}
                  </span>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                    {onPromoteQueueItem && (
                      <button
                        type="button"
                        className="concurrent-run-btn is-promote"
                        onClick={() => onPromoteQueueItem(q.queue_id)}
                        title="立即并行启动"
                      >
                        <Play size={10} />
                      </button>
                    )}
                    {onCancelQueueItem && (
                      <button
                        type="button"
                        className="concurrent-run-btn is-danger"
                        onClick={() => onCancelQueueItem(q.queue_id)}
                        title="移出队列"
                      >
                        <X size={10.5} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 3. Multi-Agent Parallel Collaboration Radar Cards */}
          {showSwarmSection && (
            <section className="yolo-swarm-deck" aria-label="多代理并行协作卡片">
              <div className="yolo-section-caption">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Network size={12} color="var(--prism-iris)" />
                  多代理并行协同 ({runningSubThreads.length} 运行 / {subThreads.length} 总计)
                </span>
              </div>
              {(railTab === 'swarm' ? subThreads : runningSubThreads).length === 0 ? (
                <div className="yolo-empty-mini">
                  暂无子对话。在主控中直接下达任务，主控会自动派发并分类子对话。
                </div>
              ) : (
                (railTab === 'swarm' ? subThreads.slice(0, 14) : runningSubThreads).map((st) => {
                  const subRunning = activeRuns.has(st.id) || st.status === 'running';
                  const subStream = streams[st.id];
                  const catColor = catColorMap.get(st.category) || 'var(--primary)';
                  return (
                    <button
                      key={st.id}
                      type="button"
                      className={`yolo-swarm-card ${subRunning ? 'is-running' : ''}`}
                      onClick={() => onSelectThread(st.id)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 12, minWidth: 0 }}>
                          {subRunning ? (
                            <StatusLoadingSpinner size={12} subagent />
                          ) : (
                            <span className="cat-dot" style={{ background: catColor }} />
                          )}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {st.title}
                          </span>
                        </span>
                        <span className="mini-chip" style={{ fontSize: 10 }}>
                          {catNameMap.get(st.category) || st.category}
                        </span>
                      </div>
                      <div className="yolo-swarm-snippet">
                        {subRunning && subStream?.visibleText
                          ? subStream.visibleText.slice(-140)
                          : st.fold_summary || st.goal || '点击打开该子对话查看完整执行过程与结果'}
                      </div>
                      <div className="yolo-swarm-foot">
                        <span className="mono">{st.model}</span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: 'var(--primary)' }}>
                          查看完整过程 <ArrowUpRight size={11} />
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </section>
          )}

          {/* 4. SEPARATE PROCESS ARTIFACTS SECTION (Dispatch receipts, code snippets, memory upserts, brief fold logs) */}
          {showProcessSection && (
            <section className="yolo-process-section" aria-label="过程产物栏目">
              <div className="yolo-tier-header is-process">
                <div className="yolo-tier-header-left">
                  <Layers size={12} color="var(--fg-muted)" />
                  <span className="yolo-tier-title">过程产物</span>
                  <span className="yolo-tier-count mono">{processArtifacts.length}</span>
                </div>
                {railTab === 'all' && processArtifacts.length > 0 && (
                  <button
                    type="button"
                    className="yolo-tier-link"
                    onClick={() => setProcessCollapsed((v) => !v)}
                  >
                    {processCollapsed ? '展开' : '折叠'}
                    {processCollapsed ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
                  </button>
                )}
              </div>

              {!processCollapsed && (
                processArtifacts.length === 0 ? (
                  <div className="yolo-empty-mini">
                    暂无过程记录（任务派发回执、中间代码片段、记忆写入和阶段汇报会归类在这里，与上方最终产出严格分离）。
                  </div>
                ) : (
                  <div className="yolo-artifacts-list">
                    {processArtifacts.map((card, idx) => {
                      const meta = KIND_META[card.kind] || KIND_META.response;
                      const isExpanded = expandedCards.has(card.id);
                      const isLong = card.content.length > 360 || card.content.split('\n').length > 9;
                      const isSaved = savedIds.has(card.id);
                      return (
                        <article
                          key={card.id}
                          ref={idx === 0 ? firstProcessRef : undefined}
                          className={`yolo-artifact-card is-tier-process is-kind-${card.kind} ${card.isNew ? 'is-fresh' : ''}`}
                          style={{ '--card-accent': meta.color } as React.CSSProperties}
                        >
                          <div className="yolo-card-head">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                              <span className="yolo-card-kind-pill" style={{ color: meta.color }}>
                                {meta.icon}
                                {meta.label}
                              </span>
                              {card.language && (
                                <span className="mini-chip mono" style={{ fontSize: 10, padding: '0 5px' }}>
                                  {card.language}
                                </span>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                              <span className="mono" style={{ fontSize: 10, color: 'var(--fg-muted)', marginRight: 2 }}>
                                {new Date(card.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                              </span>
                              <button
                                type="button"
                                className="prism-btn is-icon is-ghost"
                                style={{ width: 22, height: 22 }}
                                onClick={() => setReaderCard(card)}
                                title="全屏阅读"
                                aria-label="全屏阅读"
                              >
                                <Expand size={11.5} />
                              </button>
                              <button
                                type="button"
                                className="prism-btn is-icon is-ghost"
                                style={{ width: 22, height: 22 }}
                                onClick={() => onDismissArtifact(card.id)}
                                title="移出过程卡片栏"
                                aria-label="关闭卡片"
                              >
                                <X size={12} />
                              </button>
                            </div>
                          </div>

                          <div className="yolo-card-title">{card.title}</div>

                          <div className={`yolo-card-body is-process-body prism-scroll ${isExpanded ? 'is-expanded' : ''}`}>
                            {card.kind === 'code' && !card.content.trim().startsWith('```') ? (
                              <MarkdownView content={`\`\`\`${card.language || ''}\n${card.content}\n\`\`\``} />
                            ) : (
                              <MarkdownView content={card.content} />
                            )}
                          </div>

                          <div className="yolo-card-foot">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="yolo-card-act"
                                onClick={() => handleCopy(card.id, card.content)}
                                title="复制内容"
                              >
                                <AnimCopyCheckIcon copied={copiedId === card.id} size={11.5} />
                                {copiedId === card.id ? '已复制' : '复制'}
                              </button>

                              {card.kind !== 'memory' && (
                                <button
                                  type="button"
                                  className={`yolo-card-act ${isSaved ? 'is-saved' : ''}`}
                                  onClick={() => handleSaveCard(card)}
                                  disabled={isSaved}
                                  title="沉淀到 Letta 分类共享记忆库"
                                >
                                  <BookmarkPlus size={11.5} />
                                  {isSaved ? '已入记忆' : '存记忆'}
                                </button>
                              )}

                              {card.threadId && card.threadId !== 'main' && (
                                <button
                                  type="button"
                                  className="yolo-card-act is-accent"
                                  onClick={() => onSelectThread(card.threadId!)}
                                >
                                  <ArrowUpRight size={11.5} />
                                  进入子对话
                                </button>
                              )}
                            </div>

                            {isLong && (
                              <button
                                type="button"
                                className="yolo-card-act"
                                onClick={() =>
                                  setExpandedCards((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(card.id)) next.delete(card.id);
                                    else next.add(card.id);
                                    return next;
                                  })
                                }
                              >
                                {isExpanded ? <ChevronUp size={11.5} /> : <ChevronDown size={11.5} />}
                                {isExpanded ? '收起' : '展开'}
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )
              )}
            </section>
          )}
        </div>
      )}

      {/* Bottom Live Runtime Terminal Window Card */}
      {showTerminalSection && (
        <section
          className={`yolo-terminal-card ${railTab === 'terminal' ? 'is-full' : terminalExpanded ? 'is-tall' : ''}`}
          aria-label="运行时命令行窗口卡片"
        >
          <div className="yolo-term-head">
            <div className="yolo-term-dots" aria-hidden="true">
              <span className="is-red" />
              <span className="is-amber" />
              <span className="is-green" />
            </div>
            <div className="yolo-term-title">
              <Terminal size={11.5} />
              <span>{termMode === 'pty' ? 'INTERACTIVE PTY' : 'RUNTIME TERMINAL'}</span>
              {(activeToolRunning || cmdRunning) && <StatusLoadingSpinner size={10} />}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                className="yolo-term-btn"
                style={{
                  background: termMode === 'quick' ? 'rgba(92,141,255,0.22)' : undefined,
                  borderColor: termMode === 'quick' ? 'rgba(124,160,255,0.65)' : undefined,
                }}
                onClick={() => setTermMode('quick')}
              >
                日志
              </button>
              <button
                type="button"
                className="yolo-term-btn"
                style={{
                  background: termMode === 'pty' ? 'rgba(92,141,255,0.22)' : undefined,
                  borderColor: ptySessions.some((s) => s.status === 'needs_input')
                    ? '#f59e0b'
                    : termMode === 'pty'
                      ? 'rgba(124,160,255,0.65)'
                      : undefined,
                }}
                onClick={() => setTermMode('pty')}
                title="切换到可重连 POSIX PTY 交互式终端"
              >
                PTY{ptySessions.length > 0 ? ` (${ptySessions.length})` : ''}
              </button>
              {termMode === 'quick' && toolLogs.length > 0 && (
                <button
                  type="button"
                  className="yolo-term-btn"
                  onClick={onClearTerminal}
                  title="清空终端记录"
                >
                  清屏
                </button>
              )}
              {railTab !== 'terminal' && (
                <button
                  type="button"
                  className="yolo-term-btn"
                  onClick={() => setTerminalExpanded((v) => !v)}
                  title={terminalExpanded ? '还原终端高度' : '放大终端高度'}
                >
                  {terminalExpanded ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
                </button>
              )}
            </div>
          </div>

          {termMode === 'pty' && onRefreshPtySessions && onSeedPtyScrollback ? (
            <InteractivePtyPanel
              sessions={ptySessions}
              scrollbackMap={ptyScrollbackMap}
              defaultThreadId="main"
              defaultCwd={workingDir}
              onRefreshSessions={onRefreshPtySessions}
              onSeedScrollback={onSeedPtyScrollback}
              onNotify={onNotify}
            />
          ) : (
            <>
          <div ref={termScrollRef} className="yolo-term-body prism-scroll">
            {toolLogs.length === 0 ? (
              <div className="yolo-term-welcome">
                <div className="yolo-term-line is-dim">
                  # Corda Live Runtime Console {workingDir ? `· ${workingDir.split('/').slice(-2).join('/')}` : ''}
                </div>
                <div className="yolo-term-line is-dim">
                  # 模型调用的 CLI 工具、子代理派发、技能装载与下方输入的命令均会在此实时呈现
                </div>
                <div className="yolo-term-quick-row">
                  {QUICK_CMDS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="yolo-term-quick-chip"
                      onClick={() => handleRunCommand(c)}
                    >
                      $ {c}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              toolLogs.map((entry) => {
                const isErr = /error|fail|denied|reject/i.test(entry.state) || Boolean(entry.error);
                const isRun = /running|active|pending|in_progress/i.test(entry.state);
                const stateLabel = isRun ? 'RUN' : isErr ? 'ERR' : 'OK';
                return (
                  <div key={entry.id} className={`yolo-term-entry ${isErr ? 'is-err' : isRun ? 'is-run' : 'is-ok'}`}>
                    <div className="yolo-term-cmd-row">
                      <span className="yolo-term-prompt">$</span>
                      <span className="yolo-term-cmd">{entry.command || entry.name}</span>
                      <span className={`yolo-term-badge ${isErr ? 'is-err' : isRun ? 'is-run' : 'is-ok'}`}>
                        {stateLabel}
                      </span>
                      {typeof entry.durationSec === 'number' && entry.durationSec > 0 && (
                        <span className="yolo-term-dur">{entry.durationSec.toFixed(1)}s</span>
                      )}
                    </div>
                    {entry.outputPreview && (
                      <pre className="yolo-term-out">{entry.outputPreview}</pre>
                    )}
                    {entry.error && (
                      <pre className="yolo-term-err">{entry.error}</pre>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <form
            className="yolo-term-input-bar"
            onSubmit={(e) => {
              e.preventDefault();
              handleRunCommand();
            }}
          >
            <span className="yolo-term-prompt">$</span>
            <input
              type="text"
              className="yolo-term-input"
              value={cmdInput}
              onChange={(e) => setCmdInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
                  e.preventDefault();
                  const nextIdx = Math.min(cmdHistory.length - 1, historyIdx + 1);
                  setHistoryIdx(nextIdx);
                  setCmdInput(cmdHistory[nextIdx] || '');
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  const nextIdx = historyIdx - 1;
                  if (nextIdx < 0) {
                    setHistoryIdx(-1);
                    setCmdInput('');
                  } else {
                    setHistoryIdx(nextIdx);
                    setCmdInput(cmdHistory[nextIdx] || '');
                  }
                }
              }}
              placeholder={cmdRunning ? '命令执行中…' : '输入本地 shell 命令（回车执行，↑↓ 历史）'}
              disabled={cmdRunning}
              aria-label="运行时终端命令输入"
            />
            <button
              type="submit"
              className="yolo-term-run-btn"
              disabled={cmdRunning || !cmdInput.trim()}
              title="执行命令"
              aria-label="执行命令"
            >
              <CornerDownLeft size={12} />
            </button>
          </form>
            </>
          )}
        </section>
      )}

      {/* Fullscreen Artifact & Final Deliverable Reader Modal */}
      <dialog
        ref={readerDlgRef}
        className="prism-dialog yolo-reader-dialog"
        aria-label="产物卡片全屏阅读器"
        onClose={() => setReaderCard(null)}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        {readerCard && (
          <>
            <div className="dialog-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                {readerCard.tier === 'final' ? (
                  <span className="yolo-final-badge">
                    <Award size={11} />
                    最终产出
                  </span>
                ) : (
                  <span className="yolo-card-kind-pill" style={{ color: (KIND_META[readerCard.kind] || KIND_META.response).color }}>
                    {(KIND_META[readerCard.kind] || KIND_META.response).icon}
                    {(KIND_META[readerCard.kind] || KIND_META.response).label}
                  </span>
                )}
                <h1 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {readerCard.title}
                </h1>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className={`prism-btn ${readerAnnotateMode ? 'is-primary' : ''}`}
                  style={{ height: 27 }}
                  onClick={() => setReaderAnnotateMode((v) => !v)}
                  title="开启行级审阅批注，点击任意行添加意见并打包发回子对话定向返工"
                >
                  <MessageSquarePlus size={12} />
                  {readerAnnotateMode ? '返回渲染视图' : '行级批注返工'}
                </button>
                <button
                  type="button"
                  className="prism-btn"
                  style={{ height: 27 }}
                  onClick={() => handleCopy(readerCard.id, readerCard.content)}
                >
                  <AnimCopyCheckIcon copied={copiedId === readerCard.id} size={12} />
                  {copiedId === readerCard.id ? '已复制' : '复制全文'}
                </button>
                <button
                  type="button"
                  className="prism-btn is-icon is-ghost"
                  onClick={() => setReaderCard(null)}
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="dialog-body prism-scroll" style={{ maxHeight: '76vh', display: 'flex', flexDirection: 'column', gap: 14 }}>
              {readerCard.qualityGate && (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  <span className={`yolo-qgate-pill ${readerCard.qualityGate.passed ? 'is-pass' : 'is-warn'}`}>
                    {readerCard.qualityGate.passed ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
                    PreDeliver 质检 {readerCard.qualityGate.score}%
                  </span>
                  {readerCard.qualityGate.checks.map((ck) => (
                    <span key={ck.id} className="mini-chip" style={{ fontSize: 10.5 }}>
                      {ck.passed ? '✓' : '⚠'} {ck.label}
                    </span>
                  ))}
                </div>
              )}
              {readerCard.gitDiff?.has_changes && (
                <div className="yolo-diff-box">
                  <div className="yolo-diff-head">
                    <span className="yolo-diff-branch mono">
                      <GitBranch size={11} /> {readerCard.gitDiff.branch}
                    </span>
                    <span className="yolo-diff-stats mono">
                      <span className="is-add">+{readerCard.gitDiff.total_insertions || 0}</span>
                      <span className="is-del">-{readerCard.gitDiff.total_deletions || 0}</span>
                      <span>· {readerCard.gitDiff.changed_files?.length || 0} 文件</span>
                    </span>
                  </div>
                  {readerCard.gitDiff.diff_excerpt && (
                    <pre className="yolo-diff-pre prism-scroll" style={{ maxHeight: 240 }}>
                      {readerCard.gitDiff.diff_excerpt.split('\n').map((line, li) => (
                        <span
                          key={li}
                          className={
                            line.startsWith('+') && !line.startsWith('+++')
                              ? 'diff-line-add'
                              : line.startsWith('-') && !line.startsWith('---')
                                ? 'diff-line-del'
                                : line.startsWith('@@')
                                  ? 'diff-line-hunk'
                                  : 'diff-line-ctx'
                          }
                        >
                          {line}
                          {'\n'}
                        </span>
                      ))}
                    </pre>
                  )}
                </div>
              )}
              {readerCard.media && readerCard.media.length > 0 && (
                <DeliverableMediaGallery
                  media={readerCard.media}
                  maxGridItems={16}
                  threadId={readerCard.threadId}
                  onDesignPickToChat={(prompt, tid) => {
                    onDesignPickToChat?.(prompt, tid);
                    setReaderCard(null);
                  }}
                />
              )}
              {readerAnnotateMode ? (
                <AnnotatableReviewView
                  threadId={readerCard.threadId || 'main'}
                  deliverableId={readerCard.id}
                  targetType="markdown"
                  content={readerCard.content}
                  maxHeight={420}
                  onDispatched={(cnt) => {
                    onNotify?.(`已打包 ${cnt} 条报告行级批注发回返工`);
                    setReaderAnnotateMode(false);
                    setReaderCard(null);
                  }}
                />
              ) : readerCard.kind === 'code' && !readerCard.content.trim().startsWith('```') ? (
                <MarkdownView content={`\`\`\`${readerCard.language || ''}\n${readerCard.content}\n\`\`\``} />
              ) : (
                <MarkdownView content={readerCard.content} />
              )}
            </div>
          </>
        )}
      </dialog>
    </aside>
  );
};
