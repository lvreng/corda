import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  Command,
  Copy as RestoreIcon,
  Database,
  FolderDown,
  Gauge,
  Layers,
  MessageSquare,
  Minus,
  Moon,
  Network,
  Palette,
  Settings,
  Smartphone,
  Sparkles,
  Square,
  Sun,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { api } from './api';
import { release } from './version';
import { ChatStage } from './components/ChatStage';
import { CommandPalette } from './components/CommandPalette';
import { CordaLogoMark } from './components/CordaLogo';
import { CordaV2ControlModal, type V2ControlTab } from './components/CordaV2ControlModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ImportConversationsModal } from './components/ImportConversationsModal';
import { LiveTelemetryRail } from './components/LiveTelemetryRail';
import { NewSubThreadModal } from './components/NewSubThreadModal';
import { OpticalBackdrop } from './components/OpticalBackdrop';
import { PrismCascadeMenu, type CascadeMenuItem } from './components/PrismCascadeMenu';
import {
  AnimPanelIcon,
  AnimSettingsGearIcon,
  AnimSunMoonIcon,
} from './components/PrismIcons';
import { SettingsModal } from './components/SettingsModal';
import { RemoteMobileModal } from './components/RemoteMobileModal';
import { Sidebar } from './components/Sidebar';
import { YoloCoreStage } from './components/YoloCoreStage';
import { YoloOutputRail } from './components/YoloOutputRail';
import { glideIndicator, installGlobalMotionRuntime } from './motion/springEngine';
import type {
  AppSettings,
  AutomationItem,
  CategoryItem,
  CollabEvent,
  ComputeHostItem,
  ContextMetrics,
  CoreMemoryBlock,
  DaemonStatusInfo,
  DagOverview,
  DeliverablePayload,
  ExtensionsCatalog,
  MemoryCategoryMeta,
  MemoryItem,
  MessageItem,
  NeedsYouInbox,
  ProvidersStatus,
  PtySessionItem,
  QueuedTurnItem,
  QuotaStatus,
  ResolveClarificationInput,
  RuntimeToolLogEntry,
  SkillDraftItem,
  SkillsCatalog,
  StreamOverlayState,
  ThreadItem,
  YoloArtifactCard,
} from './types';

const CollabBoard = React.lazy(() =>
  import('./components/CollabBoard').then((m) => ({ default: m.CollabBoard }))
);
const MemoryDagStudio = React.lazy(() =>
  import('./components/MemoryDagStudio').then((m) => ({ default: m.MemoryDagStudio }))
);
const SkillsStudio = React.lazy(() =>
  import('./components/SkillsStudio').then((m) => ({ default: m.SkillsStudio }))
);

declare global {
  interface Window {
    prismDesktop?: {
      isDesktop: boolean;
      platform: string;
      minimize: () => Promise<void>;
      toggleMaximize: () => Promise<boolean>;
      close: () => Promise<void>;
      quitApp?: () => Promise<void>;
      quitAll?: () => Promise<void>;
      getDaemonStatus?: () => Promise<DaemonStatusInfo | null>;
      isMaximized: () => Promise<boolean>;
      setThemeBg: (palette: string, mode: string) => Promise<void>;
      notify?: (payload: { title: string; body: string; threadId?: string; tag?: string }) => Promise<{ shown: boolean }>;
      updateTrayStatus?: (status: { activeCount?: number; minimizeToTray?: boolean }) => Promise<void>;
      onMaximizedChange: (cb: (val: boolean) => void) => () => void;
      onNotificationClick?: (cb: (payload: { threadId?: string; tag?: string }) => void) => () => void;
      onHiddenChange?: (cb: (hidden: boolean) => void) => () => void;
    };
  }
}

type StageTab = 'chat' | 'board' | 'memory' | 'skills';

const QUICK_THEME_PRESETS: Array<{
  id: string;
  mode: 'light' | 'dark' | 'system';
  palette?: 'obsidian' | 'warm';
  label: string;
  sub: string;
  swatch: string;
}> = [
  {
    id: 'crystal',
    mode: 'light',
    palette: 'obsidian',
    label: '晶曜浅色 · Daylight Crystal',
    sub: '黑曜石浅色主题',
    swatch: 'linear-gradient(135deg, #E8EEF6 48%, #2563EB 100%)',
  },
  {
    id: 'alabaster',
    mode: 'light',
    palette: 'warm',
    label: '暖雪花石 · Warm Alabaster',
    sub: '柔和暖白浅色',
    swatch: 'linear-gradient(135deg, #EBE6DC 48%, #C25934 100%)',
  },
  {
    id: 'obsidian',
    mode: 'dark',
    palette: 'obsidian',
    label: '曜黑深色 · Obsidian Dark',
    sub: '深空冷曜黑',
    swatch: 'linear-gradient(135deg, #0B0B0E 48%, #669DF6 100%)',
  },
  {
    id: 'charcoal',
    mode: 'dark',
    palette: 'warm',
    label: '暖炭黑 · Warm Charcoal',
    sub: '低蓝光暖炭黑',
    swatch: 'linear-gradient(135deg, #141413 48%, #D97757 100%)',
  },
  {
    id: 'system',
    mode: 'system',
    label: '跟随系统 · System',
    sub: '自动响应 OS 深浅色',
    swatch: 'linear-gradient(135deg, #F4F7FB 50%, #0B0B0E 50%)',
  },
];

function deliverableToCard(d: DeliverablePayload, isNew = false): YoloArtifactCard {
  return {
    id: d.id || `deliv:${d.thread_id || Date.now()}`,
    tier: 'final',
    kind: 'deliverable',
    title: d.title || d.thread_title || '最终产出',
    summary: d.summary,
    content: d.content || '',
    media: Array.isArray(d.media) ? d.media : [],
    qualityGate: d.quality_gate || null,
    gitDiff: d.git_diff || null,
    trace: d.trace || null,
    registered: Boolean(d.registered),
    provider: d.provider,
    model: d.model,
    threadId: d.thread_id,
    threadTitle: d.thread_title,
    category: d.category,
    categoryName: d.category_name,
    createdAt: d.created_at || new Date().toISOString(),
    isNew,
  };
}

export const App: React.FC = () => {
  const isDesktop = Boolean(window.prismDesktop?.isDesktop);
  const [isMaximized, setIsMaximized] = useState(false);
  const [windowHidden, setWindowHidden] = useState(false);

  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<StageTab>('chat');
  const [selectedThreadId, setSelectedThreadId] = useState<string>('main');
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1100 : false
  );
  const [showTelemetry, setShowTelemetry] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1220 : true
  );
  const [showSettings, setShowSettings] = useState(false);
  const [showRemoteModal, setShowRemoteModal] = useState(false);
  const [showV2Hub, setShowV2Hub] = useState(false);
  const [v2HubTab, setV2HubTab] = useState<V2ControlTab>('needs_you');
  const [remoteRefreshSignal, setRemoteRefreshSignal] = useState(0);
  const [needsYou, setNeedsYou] = useState<NeedsYouInbox | null>(null);
  const [automations, setAutomations] = useState<AutomationItem[]>([]);
  const [hosts, setHosts] = useState<ComputeHostItem[]>([]);
  const [extensions, setExtensions] = useState<ExtensionsCatalog | null>(null);
  const [daemonInfo, setDaemonInfo] = useState<DaemonStatusInfo | null>(null);
  const [ptySessions, setPtySessions] = useState<PtySessionItem[]>([]);
  const [ptyScrollbackMap, setPtyScrollbackMap] = useState<Record<string, string>>({});
  const [ptyFocusSeq, setPtyFocusSeq] = useState(0);
  const [showNewSub, setShowNewSub] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showCmdPalette, setShowCmdPalette] = useState(false);
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [systemPrefersDark, setSystemPrefersDark] = useState(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );

  const [threads, setThreads] = useState<ThreadItem[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [memoryCategories, setMemoryCategories] = useState<MemoryCategoryMeta[]>([]);
  const [coreBlocks, setCoreBlocks] = useState<CoreMemoryBlock[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [dag, setDag] = useState<DagOverview>({
    summaries: [],
    edges: [],
    stats: { total_messages: 0, total_raw_tokens: 0, compacted_messages: 0, summary_nodes: 0, max_depth: 0 },
  });
  const [events, setEvents] = useState<CollabEvent[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [providers, setProviders] = useState<ProvidersStatus | null>(null);
  const [skillsCatalog, setSkillsCatalog] = useState<SkillsCatalog | null>(null);
  const [skillDrafts, setSkillDrafts] = useState<SkillDraftItem[]>([]);
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [yoloArtifacts, setYoloArtifacts] = useState<YoloArtifactCard[]>([]);
  const [toolLogs, setToolLogs] = useState<RuntimeToolLogEntry[]>([]);
  const [artifactHighlightSeq, setArtifactHighlightSeq] = useState(0);
  const [finalArrivalSeq, setFinalArrivalSeq] = useState(0);
  const [unreadFinalCount, setUnreadFinalCount] = useState(0);
  const [messagesByThread, setMessagesByThread] = useState<Record<string, MessageItem[]>>({});
  const [contextByThread, setContextByThread] = useState<Record<string, ContextMetrics | null>>({});
  const [activeRuns, setActiveRuns] = useState<Set<string>>(new Set());
  const [streamsByRun, setStreamsByRun] = useState<Record<string, StreamOverlayState>>({});
  const [pendingQueues, setPendingQueues] = useState<QueuedTurnItem[]>([]);
  const [sleepRunning, setSleepRunning] = useState(false);

  const selectedThreadRef = useRef(selectedThreadId);
  selectedThreadRef.current = selectedThreadId;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const hydratedYoloRef = useRef(false);
  const themeBtnRef = useRef<HTMLButtonElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const navPillRef = useRef<HTMLSpanElement>(null);
  const navTabRefs = useRef<Record<StageTab, HTMLButtonElement | null>>({
    chat: null,
    board: null,
    memory: null,
    skills: null,
  });
  const prevNavRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const [navPillRect, setNavPillRect] = useState<{ left: number; width: number } | null>(null);

  // Install global Obsidian Prism spring press + animated icon hover + window blur GPU auto-pause
  useEffect(() => installGlobalMotionRuntime(), []);

  // Track viewport width & auto-tuck side panes cleanly when entering compact drawer widths (<=1040px)
  const isCompactDrawerViewport = viewportWidth <= 1040;
  const prevWidthRef = useRef<number>(viewportWidth);
  useEffect(() => {
    let raf = 0;
    const onResize = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const w = window.innerWidth;
        const prev = prevWidthRef.current;
        prevWidthRef.current = w;
        setViewportWidth(w);
        if (prev > 1040 && w <= 1040) {
          setSidebarCollapsed(true);
          setShowTelemetry(false);
        }
      });
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // FLIP-glide center segmented nav indicator pill (`motion-engine.js:glideIndicator`) + ResizeObserver sync
  const syncNavPill = useCallback((animate: boolean) => {
    const navEl = navRef.current;
    const btnEl = navTabRefs.current[activeTab];
    if (!navEl || !btnEl) return;
    const nr = navEl.getBoundingClientRect();
    const br = btnEl.getBoundingClientRect();
    const nextBox = { left: br.left - nr.left, top: br.top - nr.top, width: br.width, height: br.height };
    setNavPillRect({ left: nextBox.left, width: nextBox.width });
    if (animate && prevNavRectRef.current && navPillRef.current) {
      glideIndicator(navPillRef.current, prevNavRectRef.current, nextBox, {
        durationMs: 225,
        stiffness: 430,
        damping: 32,
        slot: 'nav-glide',
      });
    }
    prevNavRectRef.current = nextBox;
  }, [activeTab]);

  useLayoutEffect(() => {
    syncNavPill(true);
  }, [syncNavPill, loading, threads.length, memories.length, skillsCatalog?.enabled_count, viewportWidth]);

  useEffect(() => {
    const navEl = navRef.current;
    if (!navEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncNavPill(false));
    ro.observe(navEl);
    return () => ro.disconnect();
  }, [syncNavPill]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  // Track Electron maximize & hidden/tray state (pauses GPU/Canvas loops when hidden -> ~0% idle CPU)
  useEffect(() => {
    if (!window.prismDesktop) return;
    window.prismDesktop.isMaximized().then(setIsMaximized).catch(() => {});
    const offMax = window.prismDesktop.onMaximizedChange(setIsMaximized);
    const offHid = window.prismDesktop.onHiddenChange?.(setWindowHidden);
    return () => {
      offMax?.();
      offHid?.();
    };
  }, []);

  // Track OS color scheme changes (Modern Web Guidance dark-mode compliance)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const loadThreadMessages = useCallback(async (threadId: string) => {
    try {
      const res = await api.listMessages(threadId, { limit: 200 });
      setMessagesByThread((prev) => ({ ...prev, [threadId]: res.messages }));
      setContextByThread((prev) => ({ ...prev, [threadId]: res.context }));

      // Hydrate recent YOLO process/direct output cards once from existing main thread history
      if (threadId === 'main' && !hydratedYoloRef.current) {
        hydratedYoloRef.current = true;
        const seeded: YoloArtifactCard[] = [];
        for (let i = res.messages.length - 1; i >= 0 && seeded.length < 8; i--) {
          const m = res.messages[i];
          if (m.meta?.systemBoot) continue;
          if (m.role === 'fold') {
            if (m.meta?.deliverable) {
              seeded.push(deliverableToCard(m.meta.deliverable, false));
            }
            seeded.push({
              id: `fold:${m.id}`,
              tier: 'process',
              kind: 'fold',
              title: m.meta?.from_thread_title ? `子对话回报 · ${m.meta.from_thread_title}` : '子对话折叠回报',
              content: m.meta?.yolo_brief || m.content,
              threadId: m.meta?.from_thread_id,
              threadTitle: m.meta?.from_thread_title,
              category: m.meta?.from_category,
              categoryName: m.meta?.from_category_name,
              createdAt: m.created_at,
            });
          } else if (m.role === 'assistant') {
            const hasDispatch = Boolean(m.meta?.actions?.some((a) => a.type === 'dispatch_subtask'));
            if (Array.isArray(m.meta?.yolo_artifacts) && m.meta.yolo_artifacts.length > 0) {
              m.meta.yolo_artifacts.forEach((a, idx) => {
                if (seeded.length >= 8) return;
                const kind = (['deliverable', 'response', 'code', 'report', 'plan', 'fold', 'memory', 'dispatch'].includes(a.kind)
                  ? a.kind
                  : 'response') as YoloArtifactCard['kind'];
                const tier: 'final' | 'process' =
                  a.tier === 'final' || a.tier === 'process'
                    ? a.tier
                    : hasDispatch || kind === 'code' || kind === 'dispatch' || kind === 'fold' || kind === 'memory'
                      ? 'process'
                      : 'final';
                seeded.push({
                  id: `${m.id}:${idx}`,
                  tier,
                  kind,
                  title: a.title || (hasDispatch ? '任务派发回执' : '主控产出'),
                  content: a.content,
                  language: a.language,
                  media: a.media || (idx === 0 && tier === 'final' ? m.meta?.media : undefined),
                  provider: m.meta?.provider,
                  model: m.meta?.model,
                  threadId: 'main',
                  createdAt: m.created_at,
                });
              });
            } else if (m.content.trim().length > 90) {
              const cleanFirstLine = m.content
                .split('\n')[0]
                .replace(/^#+\s*/, '')
                .replace(/\*\*([^*]+)\*\*/g, '$1')
                .replace(/__([^_]+)__/g, '$1')
                .replace(/`([^`]+)`/g, '$1')
                .trim();
              seeded.push({
                id: `msg:${m.id}`,
                tier: hasDispatch ? 'process' : 'final',
                kind: hasDispatch ? 'dispatch' : 'response',
                title: (cleanFirstLine.length > 34 ? `${cleanFirstLine.slice(0, 34)}…` : cleanFirstLine) || '主控输出',
                content: m.content,
                media: !hasDispatch ? m.meta?.media : undefined,
                provider: m.meta?.provider,
                model: m.meta?.model,
                threadId: 'main',
                createdAt: m.created_at,
              });
            }
          }
        }
        if (seeded.length > 0) {
          setYoloArtifacts((prev) => {
            const seenIds = new Set(prev.map((c) => c.id));
            const seenFinalThreads = new Set(
              prev.filter((c) => c.tier === 'final' && c.kind === 'deliverable' && c.threadId).map((c) => c.threadId!)
            );
            const toAppend = seeded.filter((c) => {
              if (seenIds.has(c.id)) return false;
              if (c.tier === 'final' && c.kind === 'deliverable' && c.threadId && seenFinalThreads.has(c.threadId)) {
                return false;
              }
              seenIds.add(c.id);
              if (c.tier === 'final' && c.kind === 'deliverable' && c.threadId) seenFinalThreads.add(c.threadId);
              return true;
            });
            return [...prev, ...toAppend].slice(0, 40);
          });
        }
      }
    } catch {
      // ignore
    }
  }, []);

  const loadEarlierMessages = useCallback(async (threadId: string) => {
    const existing = messagesByThread[threadId] || [];
    if (existing.length === 0) return 0;
    const earliestSeq = existing[0].seq;
    try {
      const res = await api.listMessages(threadId, { limit: 200, beforeSeq: earliestSeq });
      if (res.messages.length === 0) return 0;
      setMessagesByThread((prev) => {
        const cur = prev[threadId] || [];
        const seen = new Set(cur.map((m) => m.id));
        const older = res.messages.filter((m) => !seen.has(m.id));
        return { ...prev, [threadId]: [...older, ...cur] };
      });
      return res.messages.length;
    } catch {
      return 0;
    }
  }, [messagesByThread]);

  const refreshQuota = useCallback(async (force = false) => {
    try {
      const q = await api.getQuota(force);
      setQuota(q);
    } catch {
      // ignore
    }
  }, []);

  const loadBootstrap = useCallback(async () => {
    const data = await api.bootstrap();
    setThreads(data.threads);
    setCategories(data.categories);
    setMemoryCategories(data.memory_categories);
    setCoreBlocks(data.core_blocks);
    setMemories(data.memories);
    setDag(data.dag);
    setEvents(data.events);
    setSettings(data.settings);
    setProviders(data.providers);
    if (data.skills_catalog) setSkillsCatalog(data.skills_catalog);
    if (Array.isArray(data.skill_drafts)) setSkillDrafts(data.skill_drafts);
    if (data.needs_you) setNeedsYou(data.needs_you);
    if (Array.isArray(data.automations)) setAutomations(data.automations);
    if (Array.isArray(data.hosts)) setHosts(data.hosts);
    if (data.extensions) setExtensions(data.extensions);
    if (data.daemon) setDaemonInfo(data.daemon);
    if (Array.isArray(data.pty_sessions)) setPtySessions(data.pty_sessions);
    setActiveRuns(new Set(data.active_runs));
    setPendingQueues(Array.isArray(data.pending_queues) ? data.pending_queues : []);
    if (Array.isArray(data.deliverables) && data.deliverables.length > 0) {
      const delivCards = data.deliverables.map((d) => deliverableToCard(d, false));
      setYoloArtifacts((prev) => {
        const delivThreadIds = new Set(delivCards.map((c) => c.threadId).filter(Boolean));
        const delivIds = new Set(delivCards.map((c) => c.id));
        const rest = prev.filter(
          (c) =>
            !delivIds.has(c.id) &&
            !(c.tier === 'final' && c.kind === 'deliverable' && c.threadId && delivThreadIds.has(c.threadId))
        );
        return [...delivCards, ...rest].slice(0, 40);
      });
    }
    if (Array.isArray(data.active_run_details) && data.active_run_details.length > 0) {
      setStreamsByRun((prev) => {
        const next: Record<string, StreamOverlayState> = {};
        for (const run of data.active_run_details!) {
          const rid = run.run_id || run.thread_id;
          next[rid] = {
            runId: rid,
            threadId: run.thread_id,
            visibleText: prev[rid]?.visibleText || '',
            thinkingText: prev[rid]?.thinkingText || '',
            promptPreview: run.prompt_preview || prev[rid]?.promptPreview || '',
            provider: run.provider,
            model: run.model,
            stage: run.stage || 'running',
            startedAt: run.started_at,
          };
        }
        return next;
      });
      const seededSteps: RuntimeToolLogEntry[] = [];
      for (const run of data.active_run_details) {
        for (const step of run.tool_steps || []) {
          const stableId =
            step.step_index != null
              ? `${run.thread_id}:${step.step_index}:${step.name}`
              : `${run.thread_id}:${step.ts || run.started_at}:${step.name}`;
          seededSteps.push({
            id: stableId,
            threadId: run.thread_id,
            threadTitle: run.thread_title,
            provider: step.provider || run.provider || 'system',
            model: run.model || '',
            name: step.name || 'tool',
            isSubagent: Boolean(step.is_subagent),
            subagentRole: step.subagent_role,
            subagentType: step.subagent_type,
            command: step.command || step.name || 'tool',
            state: step.state || 'ACTIVE',
            outputPreview: step.output_preview || '',
            error: step.error || '',
            durationSec: step.duration_seconds,
            ts: step.ts || new Date(run.started_at).toISOString(),
          });
        }
      }
      if (seededSteps.length > 0) {
        setToolLogs((prev) => {
          const map = new Map(prev.map((x) => [x.id, x]));
          for (const s of seededSteps) map.set(s.id, s);
          return [...map.values()].slice(-80);
        });
      }
    } else {
      setStreamsByRun({});
    }
    setSleepRunning(Boolean(data.sleep_time?.running));
    if (data.main_context_metrics) {
      setContextByThread((prev) => ({ ...prev, main: data.main_context_metrics }));
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    // The selected-thread effect fetches messages after loading changes to false.
    loadBootstrap()
      .catch((err) => {
        setLoading(false);
        notify(`初始化失败：${err.message}`);
      });
    refreshQuota(false);
  }, [loadBootstrap, refreshQuota, notify]);

  const refreshV2State = useCallback(async () => {
    const [ny, autos, h, exts, ptys, dm] = await Promise.all([
      api.getNeedsYou().catch(() => null),
      api.listAutomations().catch(() => null),
      api.listHosts().catch(() => null),
      api.listExtensions().catch(() => null),
      api.listPtySessions().catch(() => null),
      api.getDaemonStatus().catch(() => null),
    ]);
    if (ny) setNeedsYou(ny);
    if (autos) setAutomations(autos.automations || []);
    if (h) setHosts(h.hosts || []);
    if (exts) setExtensions(exts);
    if (ptys) setPtySessions(ptys.sessions || []);
    if (dm) setDaemonInfo(dm);
  }, []);

  const refreshPtySessions = useCallback(async () => {
    const res = await api.listPtySessions().catch(() => null);
    if (res) setPtySessions(res.sessions || []);
  }, []);

  const seedPtyScrollback = useCallback((ptyId: string, text: string) => {
    setPtyScrollbackMap((prev) => ({ ...prev, [ptyId]: text }));
  }, []);

  // Apply active Tier-1 `data` Theme Pack CSS token overrides cleanly & restore when deactivated
  const appliedPackTokensRef = useRef<string[]>([]);
  const activeThemePack = useMemo(
    () => extensions?.theme_packs.find((t) => t.active) || null,
    [extensions]
  );
  useEffect(() => {
    const root = document.documentElement;
    for (const key of appliedPackTokensRef.current) {
      root.style.removeProperty(key);
    }
    appliedPackTokensRef.current = [];
    if (activeThemePack?.css_tokens) {
      for (const [k, v] of Object.entries(activeThemePack.css_tokens)) {
        if (k.startsWith('--') && typeof v === 'string') {
          root.style.setProperty(k, v);
          appliedPackTokensRef.current.push(k);
        }
      }
    }
  }, [activeThemePack]);

  const resolvedMode: 'light' | 'dark' = useMemo(() => {
    const m = settings?.theme?.mode || 'light';
    if (m === 'system') return systemPrefersDark ? 'dark' : 'light';
    return m;
  }, [settings?.theme?.mode, systemPrefersDark]);

  // Normalize motion tier to exact Obsidian Prism levels
  const normalizedMotion = useMemo(() => {
    const raw = settings?.theme?.motionLevel || 'ultra';
    if (raw === 'balanced') return 'standard';
    if (raw === 'calm') return 'subtle';
    if (raw === 'ultra' || raw === 'standard' || raw === 'subtle' || raw === 'off') return raw;
    return 'ultra';
  }, [settings?.theme?.motionLevel]);

  // Sync HTML attributes, <meta name="color-scheme">, localStorage & Electron native background
  useEffect(() => {
    if (!settings) return;
    const html = document.documentElement;
    const palette = settings.theme.palette || 'obsidian';
    const accent = settings.theme.accent || 'follow';
    const modeSetting = settings.theme.mode || 'light';
    const perfMode = settings.theme.perfMode || 'balanced';

    html.setAttribute('data-theme', resolvedMode);
    html.setAttribute('data-palette', palette);
    html.setAttribute('data-accent', accent);
    html.setAttribute('data-motion', normalizedMotion);
    html.setAttribute('data-perf-mode', perfMode);
    html.setAttribute('data-motion-paused', 'false');
    html.removeAttribute('data-win-blur');

    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', modeSetting === 'system' ? 'light dark' : resolvedMode);
    }
    try {
      localStorage.setItem('prismclaw-mode', modeSetting);
      localStorage.setItem('prismclaw-palette', palette);
      localStorage.setItem('prismclaw-accent', accent);
    } catch {
      // ignore
    }
    window.prismDesktop?.setThemeBg(palette, resolvedMode).catch(() => {});
  }, [settings, resolvedMode, normalizedMotion]);

  const patchTheme = useCallback(
    async (patch: Partial<AppSettings['theme']>, keepOpen = false) => {
      if (!settings) return;
      const next = await api.updateSettings({
        theme: {
          ...settings.theme,
          ...patch,
        },
      });
      setSettings(next);
      if (!keepOpen) setShowThemeMenu(false);
    },
    [settings]
  );

  const applyThemePreset = useCallback(
    async (mode: 'light' | 'dark' | 'system', palette?: 'obsidian' | 'warm') => {
      await patchTheme({ mode, ...(palette ? { palette } : {}) });
    },
    [patchTheme]
  );

  const yoloEnabled = Boolean(settings?.yolo?.enabled);

  const toggleYoloMode = useCallback(
    async (focusMain = false) => {
      if (!settings) return;
      const nextEnabled = !settings.yolo?.enabled;
      const next = await api.updateSettings({
        yolo: {
          enabled: nextEnabled,
          briefMaxChars: settings.yolo?.briefMaxChars ?? 120,
          showTerminalCard: settings.yolo?.showTerminalCard !== false,
          showThinkingRibbon: settings.yolo?.showThinkingRibbon !== false,
          autoRouteArtifacts: settings.yolo?.autoRouteArtifacts !== false,
        },
      });
      setSettings(next);
      if (nextEnabled) {
        if (window.innerWidth > 1040) {
          setShowTelemetry(true);
        } else {
          setShowTelemetry(false);
          setSidebarCollapsed(true);
        }
        refreshQuota(false);
        if (focusMain) {
          setSelectedThreadId('main');
          setActiveTab('chat');
        }
        notify('已开启 YOLO 沉浸式单窗口主控模式（主控极简播报 + 右侧实时产物与终端）');
      } else {
        notify('已切回标准全功能对话布局');
      }
    },
    [settings, refreshQuota, notify]
  );

  // 1:1 3-Level Topbar Appearance, Motion & Performance Studio Menu (L1 -> L2 -> L3)
  const studioCascadeItems = useMemo((): CascadeMenuItem[] => {
    if (!settings) return [];
    const curPerf = settings.theme.perfMode || 'balanced';
    return [
      { id: 'st-hdr', type: 'header', label: 'Obsidian Prism 棱镜外观与动效 (三级级联)' },
      {
        id: 'st-theme',
        label: '外观主题与预设',
        badge: resolvedMode === 'light' ? '浅色' : '深色',
        icon: resolvedMode === 'light' ? <Sun size={13.5} /> : <Moon size={13.5} />,
        children: [
          { id: 'th-h', type: 'header', label: '主题系列 (L2 → L3)' },
          {
            id: 'th-light-grp',
            label: '浅色晶曜系 · Light',
            swatch: 'linear-gradient(135deg, #E8EEF6 48%, #2563EB 100%)',
            selected: settings.theme.mode === 'light',
            children: [
              { id: 'th-l3-l', type: 'header', label: '浅色黑曜石预设 (L3)' },
              ...QUICK_THEME_PRESETS.filter((p) => p.mode === 'light').map((p) => ({
                id: `tp-${p.id}`,
                label: p.label,
                sublabel: p.sub,
                swatch: p.swatch,
                selected: settings.theme.mode === p.mode && settings.theme.palette === p.palette,
                checked: settings.theme.mode === p.mode && settings.theme.palette === p.palette,
                onSelect: () => applyThemePreset(p.mode, p.palette),
              })),
            ],
            submenuWidth: 244,
          },
          {
            id: 'th-dark-grp',
            label: '深色黑曜石系 · Dark',
            swatch: 'linear-gradient(135deg, #0B0B0E 48%, #669DF6 100%)',
            selected: settings.theme.mode === 'dark',
            children: [
              { id: 'th-l3-d', type: 'header', label: '深色黑曜石预设 (L3)' },
              ...QUICK_THEME_PRESETS.filter((p) => p.mode === 'dark').map((p) => ({
                id: `tp-${p.id}`,
                label: p.label,
                sublabel: p.sub,
                swatch: p.swatch,
                selected: settings.theme.mode === p.mode && settings.theme.palette === p.palette,
                checked: settings.theme.mode === p.mode && settings.theme.palette === p.palette,
                onSelect: () => applyThemePreset(p.mode, p.palette),
              })),
            ],
            submenuWidth: 244,
          },
          { id: 'th-sep', type: 'separator' },
          {
            id: 'tp-system',
            label: '跟随系统 · System',
            sublabel: '自动响应 OS 深浅色切换',
            swatch: 'linear-gradient(135deg, #F4F7FB 50%, #0B0B0E 50%)',
            selected: settings.theme.mode === 'system',
            checked: settings.theme.mode === 'system',
            onSelect: () => applyThemePreset('system'),
          },
        ],
        submenuWidth: 220,
      },
      {
        id: 'st-accent',
        label: '棱镜强调色',
        badge: settings.theme.accent,
        icon: <Palette size={13.5} />,
        children: [
          { id: 'ac-h', type: 'header', label: '折射强调色 (L2)' },
          ...(
            [
              ['follow', 'Prism Spectrum · 棱镜原彩', 'conic-gradient(#2563EB,#7C3AED,#EA4335,#D97706,#2563EB)'],
              ['cobalt', 'Cobalt · 钴蓝晶光', '#2563EB'],
              ['iris', 'Iris · 鸢尾虹紫', '#7C3AED'],
              ['amber', 'Amber · 琥珀流金', '#D97706'],
              ['mono', 'Graphite Mono · 极简素灰', '#64748B'],
            ] as const
          ).map(([val, lbl, sw]) => ({
            id: `ac-${val}`,
            label: lbl,
            swatch: sw,
            selected: settings.theme.accent === val,
            checked: settings.theme.accent === val,
            onSelect: () => patchTheme({ accent: val }),
          })),
        ],
        submenuWidth: 228,
      },
      {
        id: 'st-motion',
        label: '动效物理与性能',
        badge: `${normalizedMotion.toUpperCase()} · ${curPerf === 'performance' ? '极速' : '平衡'}`,
        icon: <Gauge size={13.5} />,
        children: [
          { id: 'mo-h', type: 'header', label: '动效与帧率调度 (L2 → L3)' },
          {
            id: 'mo-tier',
            label: '动效强度档位',
            badge: normalizedMotion,
            children: [
              { id: 'mt-h', type: 'header', label: 'Obsidian Prism 动效档位 (L3)' },
              ...(
                [
                  ['ultra', 'Ultra · 完整物理动效', '弹簧按压 + 发射光环 + 焦散 + 光纤环'],
                  ['standard', 'Standard · 标准流畅', '保留弹簧、多级菜单与滑轨胶囊'],
                  ['subtle', 'Subtle · 轻盈克制', '仅保留轻量透明度淡入淡出'],
                  ['off', 'Off · 零动效模式', '关闭全部动画与模糊滤镜'],
                ] as const
              ).map(([val, lbl, sub]) => ({
                id: `mt-${val}`,
                label: lbl,
                sublabel: sub,
                selected: normalizedMotion === val,
                checked: normalizedMotion === val,
                onSelect: () => patchTheme({ motionLevel: val }),
              })),
            ],
            submenuWidth: 248,
          },
          {
            id: 'mo-perf',
            label: '渲染性能模式',
            badge: curPerf === 'performance' ? '高性能' : '平衡',
            children: [
              { id: 'mp-h', type: 'header', label: 'GPU 合成性能档位 (L3)' },
              {
                id: 'mp-balanced',
                label: '流畅平衡 · Balanced',
                sublabel: '毛玻璃 + 合成层弹簧 + 持续流畅运转',
                selected: curPerf === 'balanced',
                checked: curPerf === 'balanced',
                onSelect: () => patchTheme({ perfMode: 'balanced' }),
              },
              {
                id: 'mp-performance',
                label: '极速高性能 · Performance',
                sublabel: '关闭实时 backdrop-blur 与焦散，极致 120fps',
                selected: curPerf === 'performance',
                checked: curPerf === 'performance',
                onSelect: () => patchTheme({ perfMode: 'performance' }),
              },
            ],
            submenuWidth: 256,
          },
        ],
        submenuWidth: 226,
      },
      {
        id: 'st-optics',
        label: '光学细节开关',
        icon: <Layers size={13.5} />,
        children: [
          { id: 'op-h', type: 'header', label: '实时开关（点击不关闭菜单）' },
          {
            id: 'op-ripple',
            label: '光学微字涟漪背景',
            checked: settings.theme.rippleEnabled !== false,
            keepOpenOnSelect: true,
            onSelect: () => patchTheme({ rippleEnabled: settings.theme.rippleEnabled === false }, true),
          },
          {
            id: 'op-rim',
            label: '零重绘 Canvas 棱镜光边',
            checked: settings.theme.prismRimEnabled !== false,
            keepOpenOnSelect: true,
            onSelect: () => patchTheme({ prismRimEnabled: settings.theme.prismRimEnabled === false }, true),
          },
          {
            id: 'op-aura',
            label: '底部地平线呼吸光晕',
            checked: settings.theme.horizonAuraEnabled !== false,
            keepOpenOnSelect: true,
            onSelect: () => patchTheme({ horizonAuraEnabled: settings.theme.horizonAuraEnabled === false }, true),
          },
        ],
        submenuWidth: 226,
      },
      { id: 'st-sep-end', type: 'separator' },
      {
        id: 'st-yolo-toggle',
        label: settings.yolo?.enabled ? '关闭 YOLO 沉浸单窗口模式' : '开启 YOLO 沉浸单窗口模式',
        badge: settings.yolo?.enabled ? 'ON' : 'OFF',
        kbd: 'Ctrl⇧Y',
        icon: <Zap size={13.5} color="var(--prism-amber)" />,
        onSelect: () => toggleYoloMode(true),
      },
      {
        id: 'st-open-settings',
        label: '打开完整设置与模型接入中心',
        icon: <Settings size={13.5} />,
        onSelect: () => setShowSettings(true),
      },
    ];
  }, [settings, resolvedMode, normalizedMotion, applyThemePreset, patchTheme, toggleYoloMode]);

  // Global Keyboard Shortcuts (Ctrl+K, Ctrl+B, Ctrl+J, Ctrl+Shift+L, Ctrl+Shift+Y)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      if (k === 'k') {
        e.preventDefault();
        setShowCmdPalette((v) => !v);
      } else if (k === 'b') {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if (k === 'j') {
        e.preventDefault();
        setShowTelemetry((v) => !v);
      } else if (k === 'l' && e.shiftKey) {
        e.preventDefault();
        applyThemePreset(resolvedMode === 'light' ? 'dark' : 'light');
      } else if (k === 'y' && e.shiftKey) {
        e.preventDefault();
        toggleYoloMode(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [applyThemePreset, resolvedMode, toggleYoloMode]);

  useEffect(() => {
    if (!loading && selectedThreadId) {
      loadThreadMessages(selectedThreadId);
    }
  }, [selectedThreadId, loading, loadThreadMessages]);

  // Real-Time Server-Sent Events subscription (with automatic reconnect state reconciliation)
  useEffect(() => {
    const es = new EventSource('/api/events');
    let sseConnectCount = 0;
    const safeParse = (ev: MessageEvent) => {
      try {
        return JSON.parse(ev.data);
      } catch {
        return null;
      }
    };

    es.addEventListener('connected', () => {
      sseConnectCount += 1;
      if (sseConnectCount <= 1) return;
      // Backend restarted or network recovered: reconcile activeRuns, threads & current messages so UI never stays frozen!
      api
        .bootstrap()
        .then((data) => {
          const liveSet = new Set(data.active_runs || []);
          setThreads(data.threads);
          setActiveRuns(liveSet);
          setPendingQueues(Array.isArray(data.pending_queues) ? data.pending_queues : []);
          setStreamsByRun((prev) => {
            const next: Record<string, StreamOverlayState> = {};
            const liveDetails = data.active_run_details || [];
            if (liveDetails.length > 0) {
              for (const run of liveDetails) {
                const rid = run.run_id || run.thread_id;
                next[rid] = {
                  runId: rid,
                  threadId: run.thread_id,
                  visibleText: prev[rid]?.visibleText || '',
                  thinkingText: prev[rid]?.thinkingText || '',
                  promptPreview: run.prompt_preview || prev[rid]?.promptPreview || '',
                  provider: run.provider,
                  model: run.model,
                  stage: run.stage || 'running',
                  startedAt: run.started_at,
                };
              }
            }
            return next;
          });
          setCategories(data.categories);
          setEvents(data.events);
          if (Array.isArray(data.skill_drafts)) setSkillDrafts(data.skill_drafts);
          if (Array.isArray(data.deliverables) && data.deliverables.length > 0) {
            const delivCards = data.deliverables.map((item) => deliverableToCard(item, false));
            setYoloArtifacts((prev) => {
              const delivThreadIds = new Set(delivCards.map((c) => c.threadId).filter(Boolean));
              const delivIds = new Set(delivCards.map((c) => c.id));
              const rest = prev.filter(
                (c) =>
                  !delivIds.has(c.id) &&
                  !(c.tier === 'final' && c.kind === 'deliverable' && c.threadId && delivThreadIds.has(c.threadId))
              );
              return [...delivCards, ...rest].slice(0, 40);
            });
          }
          if (selectedThreadRef.current) {
            loadThreadMessages(selectedThreadRef.current);
          }
        })
        .catch(() => {});
    });

    es.addEventListener('thread_created', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread) return;
      setThreads((prev) => [d.thread, ...prev.filter((t) => t.id !== d.thread.id)]);
    });

    es.addEventListener('thread_updated', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread) return;
      setThreads((prev) => {
        const exists = prev.some((t) => t.id === d.thread.id);
        return exists ? prev.map((t) => (t.id === d.thread.id ? d.thread : t)) : [d.thread, ...prev];
      });
    });

    es.addEventListener('thread_deleted', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread_id) return;
      setThreads((prev) => prev.filter((t) => t.id !== d.thread_id));
      if (selectedThreadRef.current === d.thread_id) setSelectedThreadId('main');
    });

    es.addEventListener('message_created', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread_id || !d?.message) return;
      setMessagesByThread((prev) => {
        const list = prev[d.thread_id] || [];
        if (list.some((m) => m.id === d.message.id)) return prev;
        return { ...prev, [d.thread_id]: [...list, d.message] };
      });
      if (d.thread_id === 'main' && d.message.role === 'fold') {
        const foldCard: YoloArtifactCard = {
          id: `fold:${d.message.id}`,
          tier: 'process',
          kind: 'fold',
          title: d.message.meta?.from_thread_title
            ? `子对话汇报 · ${d.message.meta.from_thread_title}`
            : '子对话折叠回报',
          content: d.message.meta?.yolo_brief || d.message.content,
          threadId: d.message.meta?.from_thread_id,
          threadTitle: d.message.meta?.from_thread_title,
          category: d.message.meta?.from_category,
          categoryName: d.message.meta?.from_category_name,
          createdAt: d.message.created_at || new Date().toISOString(),
          isNew: true,
        };
        setYoloArtifacts((prev) => [foldCard, ...prev.filter((c) => c.id !== foldCard.id)].slice(0, 40));
        if (!d.message.meta?.deliverable) {
          setArtifactHighlightSeq((s) => s + 1);
          const briefText =
            d.message.meta?.yolo_brief ||
            (d.message.meta?.error
              ? `「${d.message.meta?.from_thread_title || '子对话'}」执行遇到问题`
              : `「${d.message.meta?.from_thread_title || '子对话'}」已完成`);
          notify(briefText);
        }
      }
      if (d.thread_id === selectedThreadRef.current) {
        api
          .listMessages(d.thread_id)
          .then((r) => setContextByThread((p) => ({ ...p, [d.thread_id]: r.context })))
          .catch(() => {});
      }
    });

    es.addEventListener('queue_updated', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (Array.isArray(d?.pending_queues)) {
        setPendingQueues(d.pending_queues);
      }
    });

    es.addEventListener('remote_devices_changed', (ev) => {
      const d = safeParse(ev as MessageEvent);
      setRemoteRefreshSignal((n) => n + 1);
      if (d?.action === 'paired' && d?.device?.name) {
        notify(`新手机已通过 Tailscale 安全配对：${d.device.name}`);
      }
    });

    es.addEventListener('stream_start', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread_id) return;
      const rid = d.run_id || d.thread_id;
      setActiveRuns((prev) => new Set(prev).add(d.thread_id));
      setStreamsByRun((prev) => ({
        ...prev,
        [rid]: {
          runId: rid,
          threadId: d.thread_id,
          visibleText: '',
          thinkingText: '',
          promptPreview: d.prompt_preview || prev[rid]?.promptPreview || '',
          provider: d.provider,
          model: d.model,
          stage: 'connecting',
          startedAt: d.started_at || Date.now(),
        },
      }));
      window.dispatchEvent(new CustomEvent('prism:horizon-phase', { detail: { phase: 'start' } }));
    });

    es.addEventListener('stream_delta', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread_id) return;
      const rid = d.run_id || d.thread_id;
      setStreamsByRun((prev) => ({
        ...prev,
        [rid]: {
          ...(prev[rid] || { runId: rid, threadId: d.thread_id, visibleText: '', thinkingText: '' }),
          visibleText: d.visible_text ?? (prev[rid]?.visibleText || '') + (d.delta || ''),
        },
      }));
    });

    es.addEventListener('stream_thinking', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread_id) return;
      const rid = d.run_id || d.thread_id;
      setStreamsByRun((prev) => ({
        ...prev,
        [rid]: {
          ...(prev[rid] || { runId: rid, threadId: d.thread_id, visibleText: '', thinkingText: '' }),
          thinkingText: d.thinking_text ?? (prev[rid]?.thinkingText || '') + (d.delta || ''),
        },
      }));
    });

    es.addEventListener('stream_status', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread_id) return;
      const rid = d.run_id || d.thread_id;
      setStreamsByRun((prev) => ({
        ...prev,
        [rid]: {
          ...(prev[rid] || { runId: rid, threadId: d.thread_id, visibleText: '', thinkingText: '' }),
          stage: d.status?.stage || '',
        },
      }));
    });

    es.addEventListener('stream_end', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread_id) return;
      const rid = d.run_id || null;
      let threadStillActive = typeof d.remaining_runs === 'number' && d.remaining_runs > 0;
      setStreamsByRun((prev) => {
        const next = { ...prev };
        if (rid && next[rid]) {
          delete next[rid];
        } else if (!rid) {
          for (const [k, v] of Object.entries(next)) {
            if (v.threadId === d.thread_id) delete next[k];
          }
        }
        if (Object.values(next).some((v) => v.threadId === d.thread_id)) {
          threadStillActive = true;
        }
        return next;
      });
      if (!threadStillActive) {
        setActiveRuns((prev) => {
          const next = new Set(prev);
          next.delete(d.thread_id);
          return next;
        });
      }
      window.dispatchEvent(new CustomEvent('prism:horizon-phase', { detail: { phase: 'complete' } }));
      api.getQuota(false).then(setQuota).catch(() => {});
    });

    es.addEventListener('stream_tool', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.step) return;
      const step = d.step;
      const stableId =
        step.step_index != null
          ? `${d.thread_id || 'main'}:${step.step_index}:${step.name || 'tool'}`
          : `${d.thread_id || 'main'}:${step.ts || Date.now()}:${step.name || 'shell'}:${(step.command || '').slice(0, 24)}`;
      const entry: RuntimeToolLogEntry = {
        id: stableId,
        threadId: d.thread_id || 'main',
        threadTitle: d.thread_title || d.thread_id || '主控',
        provider: step.provider || d.provider || 'system',
        model: d.model || '',
        name: step.name || 'tool',
        isSubagent: Boolean(step.is_subagent),
        subagentRole: step.subagent_role || undefined,
        subagentType: step.subagent_type || undefined,
        command: step.command || step.name || 'tool',
        state: step.state || 'DONE',
        outputPreview: step.output_preview || '',
        error: step.error || '',
        durationSec: typeof step.duration_seconds === 'number' ? step.duration_seconds : undefined,
        ts: step.ts || new Date().toISOString(),
      };
      setToolLogs((prev) => {
        const idx = prev.findIndex((x) => x.id === stableId);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = entry;
          return copy;
        }
        return [...prev, entry].slice(-80);
      });
    });

    es.addEventListener('deliverable_ready', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.deliverable) return;
      const card = deliverableToCard(d.deliverable, true);
      const replacePrior = Boolean(d.deliverable.supersedes_thread_deliverable && card.threadId);
      setYoloArtifacts((prev) => {
        const filtered = prev.filter(
          (c) =>
            c.id !== card.id &&
            !(replacePrior && c.tier === 'final' && c.kind === 'deliverable' && c.threadId === card.threadId)
        );
        return [card, ...filtered].slice(0, 40);
      });
      setFinalArrivalSeq((s) => s + 1);
      setUnreadFinalCount((n) => n + 1);
      setArtifactHighlightSeq((s) => s + 1);
      const delivBody = d.deliverable.summary || `「${card.title}」最终产出已送达右侧产出舱`;
      notify(delivBody);
      if (settingsRef.current?.desktop?.notifyOnDeliverable !== false) {
        window.prismDesktop?.notify?.({
          title: '✦ Corda 最终产出已送达',
          body: `${card.title}${card.qualityGate ? ` · 质检 ${card.qualityGate.score}%` : ''}`,
          threadId: card.threadId || 'main',
          tag: card.id,
        }).catch(() => {});
      }
    });

    es.addEventListener('yolo_artifact', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d || !Array.isArray(d.artifacts) || d.artifacts.length === 0) return;
      const createdAt = d.created_at || new Date().toISOString();
      const incoming: YoloArtifactCard[] = d.artifacts.map(
        (
          a: {
            tier?: 'final' | 'process';
            title?: string;
            kind?: string;
            language?: string;
            content?: string;
            media?: YoloArtifactCard['media'];
          },
          idx: number
        ) => {
          const kind = (['deliverable', 'response', 'code', 'report', 'plan', 'fold', 'memory', 'dispatch'].includes(String(a.kind))
            ? a.kind
            : 'response') as YoloArtifactCard['kind'];
          const tier: 'final' | 'process' =
            a.tier === 'final' || a.tier === 'process'
              ? a.tier
              : kind === 'deliverable' || kind === 'report' || kind === 'plan'
                ? 'final'
                : 'process';
          return {
            id: `${d.message_id || Date.now()}:${idx}`,
            tier,
            kind,
            title: a.title || '主控产出',
            content: a.content || '',
            language: a.language,
            media: a.media || (idx === 0 && tier === 'final' && Array.isArray(d.media) ? d.media : undefined),
            provider: d.provider,
            model: d.model,
            threadId: d.thread_id || 'main',
            createdAt,
            isNew: true,
          };
        }
      );
      setYoloArtifacts((prev) => {
        const incomingIds = new Set(incoming.map((c) => c.id));
        return [...incoming, ...prev.filter((c) => !incomingIds.has(c.id))].slice(0, 40);
      });
      const finalIncomingCount = incoming.filter((c) => c.tier === 'final').length;
      if (finalIncomingCount > 0) {
        setFinalArrivalSeq((s) => s + 1);
        setUnreadFinalCount((n) => n + finalIncomingCount);
      }
      setArtifactHighlightSeq((s) => s + 1);
    });

    es.addEventListener('stream_error', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread_id) return;
      const rid = d.run_id || null;
      let threadStillActive = typeof d.remaining_runs === 'number' && d.remaining_runs > 0;
      setStreamsByRun((prev) => {
        const next = { ...prev };
        if (rid && next[rid]) {
          delete next[rid];
        } else if (!rid) {
          for (const [k, v] of Object.entries(next)) {
            if (v.threadId === d.thread_id) delete next[k];
          }
        }
        if (Object.values(next).some((v) => v.threadId === d.thread_id)) {
          threadStillActive = true;
        }
        return next;
      });
      if (!threadStillActive) {
        setActiveRuns((prev) => {
          const next = new Set(prev);
          next.delete(d.thread_id);
          return next;
        });
      }
      window.dispatchEvent(new CustomEvent('prism:horizon-phase', { detail: { phase: 'error-halted' } }));
      notify(`模型执行异常：${d.error || '未知错误'}`);
    });

    es.addEventListener('memory_upserted', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.memory) return;
      setMemories((prev) => [d.memory, ...prev.filter((m) => m.id !== d.memory.id)]);
      if (d.memory.supersedes_id) {
        setMemories((prev) =>
          prev.map((m) =>
            m.id === d.memory.supersedes_id ? { ...m, status: 'superseded', superseded_by_id: d.memory.id } : m
          )
        );
      }
      const memCard: YoloArtifactCard = {
        id: `mem:${d.memory.id}`,
        tier: 'process',
        kind: 'memory',
        title: `[${d.memory.category}] ${d.memory.title}`,
        content: d.memory.content,
        threadId: d.memory.source_thread_id || undefined,
        category: d.memory.category,
        createdAt: d.memory.updated_at || new Date().toISOString(),
        isNew: true,
      };
      setYoloArtifacts((prev) => [memCard, ...prev.filter((c) => c.id !== memCard.id)].slice(0, 40));
    });

    es.addEventListener('memory_updated', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.memory) return;
      setMemories((prev) => prev.map((m) => (m.id === d.memory.id ? d.memory : m)));
    });

    es.addEventListener('core_memory_updated', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.block) return;
      setCoreBlocks((prev) => {
        const exists = prev.some((b) => b.block_key === d.block.block_key);
        return exists ? prev.map((b) => (b.block_key === d.block.block_key ? d.block : b)) : [...prev, d.block];
      });
    });

    es.addEventListener('dag_updated', () => {
      api.getDag(null).then(setDag).catch(() => {});
    });

    es.addEventListener('categories_updated', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (d?.categories) setCategories(d.categories);
      if (d?.is_new && d?.changed?.name) {
        notify(`已动态新增子对话分类：「${d.changed.name}」`);
      }
    });

    es.addEventListener('clarification_requested', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread_id || !d?.message_id || !d?.clarification) return;
      setMessagesByThread((prev) => {
        const list = prev[d.thread_id];
        if (!list) return prev;
        return {
          ...prev,
          [d.thread_id]: list.map((m) =>
            m.id === d.message_id ? { ...m, meta: { ...m.meta, clarification: d.clarification } } : m
          ),
        };
      });
      setArtifactHighlightSeq((s) => s + 1);
      notify('检测到多个相近任务，请点选确认本次要推进的准确目标');
    });

    es.addEventListener('clarification_resolved', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.thread_id || !d?.message_id || !d?.clarification) return;
      setMessagesByThread((prev) => {
        const list = prev[d.thread_id];
        if (!list) return prev;
        return {
          ...prev,
          [d.thread_id]: list.map((m) =>
            m.id === d.message_id ? { ...m, meta: { ...m.meta, clarification: d.clarification } } : m
          ),
        };
      });
      api.getNeedsYou().then(setNeedsYou).catch(() => {});
    });

    es.addEventListener('execution_changed', () => window.dispatchEvent(new Event('corda:execution')));
    es.addEventListener('needs_you_changed', () => {
      api.getNeedsYou().then(setNeedsYou).catch(() => {});
    });

    es.addEventListener('automations_changed', () => {
      api.listAutomations().then((r) => setAutomations(r.automations || [])).catch(() => {});
    });

    es.addEventListener('hosts_changed', () => {
      api.listHosts().then((r) => setHosts(r.hosts || [])).catch(() => {});
    });

    es.addEventListener('pty_status', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (d?.session?.id) {
        setPtySessions((prev) => [d.session, ...prev.filter((s) => s.id !== d.session.id)]);
      } else {
        api.listPtySessions().then((r) => setPtySessions(r.sessions || [])).catch(() => {});
      }
      api.getNeedsYou().then(setNeedsYou).catch(() => {});
    });

    es.addEventListener('pty_data', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.pty_id || typeof d.chunk !== 'string') return;
      setPtyScrollbackMap((prev) => {
        const next = (prev[d.pty_id] || '') + d.chunk;
        return { ...prev, [d.pty_id]: next.length > 65536 ? next.slice(-65536) : next };
      });
    });

    es.addEventListener('pty_closed', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.pty_id) return;
      setPtySessions((prev) => prev.filter((s) => s.id !== d.pty_id));
      setPtyScrollbackMap((prev) => {
        const copy = { ...prev };
        delete copy[d.pty_id];
        return copy;
      });
    });

    es.addEventListener('collab_event', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (!d?.id) return;
      setEvents((prev) => [d, ...prev.filter((e) => e.id !== d.id)].slice(0, 120));
      if (
        [
          'dispatch',
          'fold',
          'skill_load',
          'sleep_cycle',
          'category_upsert',
          'cross_recall',
          'clarification',
          'clarification_resolved',
          'dag_wait',
          'dag_handoff',
          'worktree_created',
          'worktree_merged',
          'skill_distilled',
          'thread_forked',
          'thread_rewound',
        ].includes(d.event_type)
      ) {
        const cmdLabel =
          d.event_type === 'dispatch'
            ? 'corda dispatch-subtask'
            : d.event_type === 'fold'
              ? 'corda fold-to-main'
              : d.event_type === 'skill_load'
                ? 'corda skill-mount'
                : d.event_type === 'category_upsert'
                  ? 'corda category-upsert'
                  : d.event_type === 'cross_recall'
                    ? 'corda cross-category-recall'
                    : d.event_type === 'clarification'
                      ? 'corda clarify-intent'
                      : d.event_type === 'clarification_resolved'
                        ? 'corda target-confirmed'
                        : d.event_type === 'dag_wait'
                          ? 'corda dag-stage-wait'
                          : d.event_type === 'dag_handoff'
                            ? 'corda dag-handoff-wake'
                            : d.event_type === 'worktree_created'
                              ? 'corda git-worktree-isolate'
                              : d.event_type === 'worktree_merged'
                                ? 'corda git-worktree-merge'
                                : d.event_type === 'skill_distilled'
                                  ? 'corda hermes-skill-distill'
                                  : d.event_type === 'thread_forked'
                                    ? 'corda thread-fork'
                                    : d.event_type === 'thread_rewound'
                                      ? 'corda lossless-rewind'
                                      : 'corda sleep-consolidate';
        setToolLogs((prev) =>
          [
            ...prev,
            {
              id: `ev:${d.id}`,
              threadId: d.target_thread_id || d.source_thread_id || 'main',
              threadTitle: 'Corda Orchestrator',
              provider: 'orchestrator',
              model: 'core',
              name: d.event_type,
              command: cmdLabel,
              state: 'DONE',
              outputPreview: d.summary || '',
              error: '',
              ts: d.created_at || new Date().toISOString(),
            },
          ].slice(-80)
        );
      }
    });

    es.addEventListener('skills_updated', () => {
      api.listSkills(false).then(setSkillsCatalog).catch(() => {});
    });

    es.addEventListener('skill_drafts_updated', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (Array.isArray(d?.drafts)) {
        setSkillDrafts(d.drafts);
      } else {
        api.listSkillDrafts().then((r) => setSkillDrafts(r.drafts || [])).catch(() => {});
      }
    });

    es.addEventListener('thread_rewound', (ev) => {
      const d = safeParse(ev as MessageEvent);
      if (d?.thread_id) {
        loadThreadMessages(d.thread_id);
      }
    });

    es.addEventListener('sleep_cycle_start', () => setSleepRunning(true));
    es.addEventListener('sleep_cycle_done', (ev) => {
      setSleepRunning(false);
      const d = safeParse(ev as MessageEvent);
      api.getDag(null).then(setDag).catch(() => {});
      api.listSkillDrafts().then((r) => setSkillDrafts(r.drafts || [])).catch(() => {});
      if (d) {
        const extra = [
          d.memories_extracted ? `沉淀 ${d.memories_extracted} 记忆` : '',
          d.skills_distilled ? `蒸馏 ${d.skills_distilled} 技能草稿` : '',
        ].filter(Boolean);
        notify(
          `Sleep-Time 整理完成：新增 ${d.leaf_summaries_created || 0} 摘要，重分类 ${d.subthreads_reclassified || 0} 子对话${extra.length ? `，${extra.join('、')}` : ''}`
        );
      }
    });

    return () => es.close();
  }, [notify, loadThreadMessages]);

  const switchTab = (tab: StageTab) => {
    const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
    if (typeof doc.startViewTransition === 'function') {
      doc.startViewTransition(() => setActiveTab(tab));
    } else {
      setActiveTab(tab);
    }
  };

  const selectThreadAndChat = (threadId: string) => {
    setSelectedThreadId(threadId);
    if (activeTab !== 'chat') switchTab('chat');
    if (window.innerWidth <= 1040) {
      setSidebarCollapsed(true);
    }
  };

  const currentThread = useMemo(
    () => threads.find((t) => t.id === selectedThreadId) || threads.find((t) => t.kind === 'main') || null,
    [threads, selectedThreadId]
  );

  const pendingMainClarification = useMemo(() => {
    const mainMsgs = messagesByThread.main || [];
    for (let i = mainMsgs.length - 1; i >= 0; i--) {
      const m = mainMsgs[i];
      if (m.role === 'assistant' && m.meta?.clarification && !m.meta.clarification.resolved) {
        return { messageId: m.id, clarification: m.meta.clarification };
      }
      // Stop looking past a newer non-clarification user/assistant exchange
      if (m.role === 'user') break;
    }
    return null;
  }, [messagesByThread]);

  const handleResolveClarification = useCallback(
    async (threadId: string, payload: ResolveClarificationInput) => {
      try {
        const targetThread = threads.find((t) => t.id === threadId);
        const res = await api.resolveClarification(threadId, {
          ...payload,
          provider: payload.provider || targetThread?.provider,
          model: payload.model || targetThread?.model,
        });
        if (res.mode === 'continue_subthread') {
          notify(`已确认目标，正在精准接续子对话执行…`);
        } else if (res.mode === 'new_subthread') {
          notify(`已确认新建独立子对话推进本次任务`);
        } else {
          notify(`已确认任务目标，主控正在执行…`);
        }
      } catch (err) {
        notify(`确认目标失败：${(err as Error).message}`);
      }
    },
    [threads, notify]
  );

  const streamsByThread = useMemo(() => {
    const map: Record<string, StreamOverlayState[]> = {};
    const list = Object.values(streamsByRun).sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
    for (const st of list) {
      if (!map[st.threadId]) map[st.threadId] = [];
      map[st.threadId].push(st);
    }
    return map;
  }, [streamsByRun]);

  const streams = useMemo(() => {
    const latest: Record<string, StreamOverlayState> = {};
    for (const [tid, list] of Object.entries(streamsByThread)) {
      if (list.length > 0) latest[tid] = list[list.length - 1];
    }
    return latest;
  }, [streamsByThread]);

  const allActiveStreams = useMemo(
    () => Object.values(streamsByRun).sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0)),
    [streamsByRun]
  );

  const queuesByThread = useMemo(() => {
    const map: Record<string, QueuedTurnItem[]> = {};
    for (const q of pendingQueues) {
      if (!map[q.thread_id]) map[q.thread_id] = [];
      map[q.thread_id].push(q);
    }
    return map;
  }, [pendingQueues]);

  const handleSendThreadMessage = useCallback(
    async (
      threadId: string,
      content: string,
      opts?: {
        provider?: string;
        model?: string;
        effort?: string;
        orchestration_enabled?: boolean;
        sub_model_mode?: 'auto_difficulty' | 'fixed';
        sub_provider?: string;
        sub_model?: string;
        difficulty_preset?: 'balanced' | 'speed' | 'quality' | 'hybrid';
        auto_fold?: boolean;
        queue_mode?: 'parallel' | 'queue';
      }
    ) => {
      try {
        const res = await api.sendMessage(threadId, { content, ...opts });
        if (res.queued) {
          notify(`已加入执行队列（第 ${res.position || 1} 位），前序任务结束后自动启动`);
        }
      } catch (err) {
        notify(`发送失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const handleUpdateOrchestration = useCallback(
    async (patch: Partial<NonNullable<AppSettings['orchestration']>>) => {
      if (!settings) return;
      const nextOrch = {
        ...(settings.orchestration || {}),
        ...patch,
      };
      const nextProviders =
        patch.subAgentProvider && patch.subAgentModel
          ? {
              ...settings.providers,
              defaultSubProvider: patch.subAgentProvider,
              defaultSubModel: patch.subAgentModel,
            }
          : settings.providers;
      const optimistic: AppSettings = {
        ...settings,
        orchestration: nextOrch,
        providers: nextProviders,
      };
      setSettings(optimistic);
      try {
        const saved = await api.updateSettings({
          orchestration: patch,
          ...(patch.subAgentProvider && patch.subAgentModel
            ? { providers: { defaultSubProvider: patch.subAgentProvider, defaultSubModel: patch.subAgentModel } }
            : {}),
        });
        setSettings((current) => (current === optimistic ? saved : current));
        if (patch.enabled === false) {
          notify('已切换为单对话直答模式（仅主对话直接作答）');
        } else if (patch.subAgentModelMode === 'fixed' && patch.subAgentModel) {
          notify(`编排模式：子代理锁定使用 ${patch.subAgentModel}`);
        } else if (patch.difficultyPreset) {
          const presetLabels: Record<string, string> = {
            balanced: '均衡智能',
            speed: '极致速度',
            quality: '顶尖质量',
            hybrid: '跨通道混编',
          };
          notify(`编排自动难度策略已切至「${presetLabels[patch.difficultyPreset] || patch.difficultyPreset}」`);
        } else if (patch.subAgentModelMode === 'auto_difficulty') {
          notify('编排模式：已开启主对话按任务难度自动分配子代理模型');
        } else if (patch.enabled === true) {
          notify('已开启多代理编排模式');
        }
      } catch (err) {
        setSettings((current) => (current === optimistic ? settings : current));
        notify(`更新编排模式失败：${(err as Error).message}`);
      }
    },
    [settings, notify]
  );

  const handleStopRun = useCallback(
    async (threadId: string, runId?: string) => {
      try {
        await api.stopThread(threadId, runId ? { run_id: runId } : undefined);
        notify(runId ? '已中止该路任务，其余并发任务不受影响' : '已发送中止指令');
      } catch (err) {
        notify(`中止失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const handleCancelQueueItem = useCallback(
    async (queueId: string) => {
      try {
        await api.cancelQueueItem(queueId);
        notify('已从待执行队列移除');
      } catch (err) {
        notify(`移除队列项失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const handlePromoteQueueItem = useCallback(
    async (queueId: string) => {
      try {
        const res = await api.promoteQueueItem(queueId);
        notify(res.launched_immediately ? '已提前并行启动该任务' : '已将该任务置顶为下一个执行');
      } catch (err) {
        notify(`优先启动失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const handleForkThread = useCallback(
    async (threadId: string, upToMessageId?: string | null) => {
      try {
        const res = await api.forkThread(threadId, { up_to_message_id: upToMessageId || null });
        selectThreadAndChat(res.thread.id);
        notify(`已无损分叉为独立子对话「${res.thread.title}」（继承 ${res.copied_messages} 条上下文）`);
      } catch (err) {
        notify(`分叉失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const handleRewindThread = useCallback(
    async (threadId: string, upToMessageId: string) => {
      try {
        const res = await api.rewindThread(threadId, upToMessageId);
        setMessagesByThread((prev) => ({ ...prev, [threadId]: res.messages }));
        notify(`已无损回溯：归档 ${res.removed_count} 条后续消息至快照点（随时可查证）`);
      } catch (err) {
        notify(`回溯失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const handleEnableWorktree = useCallback(
    async (threadId: string) => {
      try {
        const res = await api.enableWorktree(threadId);
        if (res.ok) {
          notify(`已为该子对话建立独立 Git Worktree 沙箱：${res.branch}`);
        } else {
          notify(`无法启用 Worktree：${res.reason || '当前目录不是 Git 仓库'}`);
        }
      } catch (err) {
        notify(`启用 Worktree 失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const handleMergeWorktree = useCallback(
    async (threadId: string) => {
      try {
        const res = await api.mergeWorktree(threadId, true);
        if (res.ok) {
          notify(res.warning || `已将 Worktree 改动安全合并至主分支${res.commit ? ` (${res.commit.slice(0, 7)})` : ''}`);
          if (res.cleanup && !res.cleanup.removed_worktree) return;
          setYoloArtifacts((prev) =>
            prev.map((c) => (c.threadId === threadId ? { ...c, gitDiff: null } : c))
          );
        } else {
          notify(`合并受阻：${res.reason || '请先提交或清理主工作区变更'}`);
        }
      } catch (err) {
        notify(`合并 Worktree 失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const handleDiscardWorktree = useCallback(
    async (threadId: string) => {
      try {
        const res = await api.discardWorktree(threadId);
        if (res.ok) {
          notify('已安全清理并丢弃该子对话的独立 Worktree 分支');
          setYoloArtifacts((prev) =>
            prev.map((c) => (c.threadId === threadId ? { ...c, gitDiff: null } : c))
          );
        } else {
          notify(`清理 Worktree 失败：${res.reason || '未知错误'}`);
        }
      } catch (err) {
        notify(`清理 Worktree 失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const handleDistillSkill = useCallback(
    async (threadId?: string) => {
      try {
        const res = await api.distillSkill(threadId);
        const list = await api.listSkillDrafts();
        setSkillDrafts(list.drafts || []);
        if (threadId) {
          if (res.draft) {
            notify(`已从该子对话自动蒸馏技能草稿「${res.draft.name}」，可前往「技能库 Skills」审阅转正`);
          } else {
            notify(res.reason || '该子对话暂无可提取的复用步骤');
          }
        } else {
          const count = res.drafts?.length || 0;
          notify(count > 0 ? `自动蒸馏发现 ${count} 份新的技能草稿` : '当前没有新的高频经验需要蒸馏');
        }
      } catch (err) {
        notify(`技能蒸馏失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const handleApproveSkillDraft = useCallback(
    async (draftId: string, overrides?: { name?: string; slug?: string; content?: string }) => {
      try {
        const res = await api.approveSkillDraft(draftId, overrides);
        if (res.catalog) setSkillsCatalog(res.catalog);
        const list = await api.listSkillDrafts();
        setSkillDrafts(list.drafts || []);
        notify(`已审批转正为本机常驻技能「${res.draft.name}」，即刻生效！`);
      } catch (err) {
        notify(`审批转正失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const handleDeleteSkillDraft = useCallback(
    async (draftId: string) => {
      try {
        await api.deleteSkillDraft(draftId);
        setSkillDrafts((prev) => prev.filter((d) => d.id !== draftId));
        notify('已移除该技能草稿');
      } catch (err) {
        notify(`移除草稿失败：${(err as Error).message}`);
      }
    },
    [notify]
  );

  const agyReady = providers?.providers.find((p) => p.id === 'antigravity')?.authenticated;
  const codexReady = providers?.providers.find((p) => p.id === 'codex')?.authenticated;
  const claudeReady = providers?.providers.find((p) => p.id === 'claude')?.authenticated;
  const needsYouCount = needsYou?.total || 0;
  const runningSubCount = threads.filter((t) => t.kind === 'sub' && (activeRuns.has(t.id) || t.status === 'running')).length;
  const mainRunCount = (streamsByThread.main || []).length || (activeRuns.has('main') ? 1 : 0);
  const liveSubagentWorkerCount = useMemo(
    () =>
      toolLogs.filter(
        (l) =>
          activeRuns.has(l.threadId) &&
          l.isSubagent &&
          !/done|complete|error|fail/i.test(l.state)
      ).length,
    [toolLogs, activeRuns]
  );
  const liveTotalActiveCount = runningSubCount + liveSubagentWorkerCount + mainRunCount;
  const pendingSkillDraftCount = useMemo(
    () => skillDrafts.filter((d) => d.status === 'draft').length,
    [skillDrafts]
  );

  // Sync live active task count & minimizeToTray preference with Electron System Tray
  useEffect(() => {
    window.prismDesktop?.updateTrayStatus?.({
      activeCount: liveTotalActiveCount,
      minimizeToTray: settings?.desktop?.minimizeToTray === true,
    }).catch(() => {});
  }, [liveTotalActiveCount, settings?.desktop?.minimizeToTray]);

  // Clicking a native OS deliverable notification restores Corda and focuses the deliverable/thread
  useEffect(() => {
    const off = window.prismDesktop?.onNotificationClick?.((payload) => {
      setActiveTab('chat');
      if (payload?.threadId && payload.threadId !== 'main' && !settingsRef.current?.yolo?.enabled) {
        setSelectedThreadId(payload.threadId);
      } else {
        setShowTelemetry(true);
        setArtifactHighlightSeq((s) => s + 1);
      }
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, []);

  const themeBadgeLabel = useMemo(() => {
    if (!settings) return 'Crystal';
    if (resolvedMode === 'light') return settings.theme.palette === 'warm' ? '暖雪花石' : '晶曜浅色';
    return settings.theme.palette === 'warm' ? '暖炭黑' : '曜黑深色';
  }, [settings, resolvedMode]);

  if (loading || !settings) {
    return (
      <div
        style={{
          height: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: 'var(--bg)',
          color: 'var(--fg-secondary)',
        }}
      >
        正在唤醒 Corda 铭弦永续工作台…
      </div>
    );
  }

  return (
    <div
      className={`app-shell ${isDesktop ? 'is-desktop-frameless' : ''} ${
        sidebarCollapsed ? 'is-sidebar-collapsed' : ''
      } ${yoloEnabled ? 'is-yolo-mode' : ''} ${isCompactDrawerViewport ? 'is-drawer-viewport' : ''}`}
    >
      {/* Full-Screen Theme-Aware 1:1 Obsidian Prism Optical Wave Field + Bottom Horizon Glow */}
      <OpticalBackdrop
        mode={resolvedMode}
        palette={settings.theme.palette}
        accent={settings.theme.accent}
        isActive={activeRuns.size > 0 || sleepRunning}
        ambientEnabled={settings.theme.ambientEnabled !== false}
        rippleEnabled={settings.theme.rippleEnabled !== false}
        horizonAuraEnabled={settings.theme.horizonAuraEnabled !== false}
        prismRimEnabled={settings.theme.prismRimEnabled !== false}
        paused={windowHidden}
        perfMode={settings.theme.perfMode || 'balanced'}
        videoUrl={activeThemePack?.video_url || ''}
        videoOpacity={extensions?.video_wallpaper_opacity ?? 0.86}
      />

      {/* Unified Frameless Glass Top Command Bar */}
      <header
        className="topbar"
        onDoubleClick={(e) => {
          if (!isDesktop) return;
          if ((e.target as HTMLElement).closest('button, input, select, .no-drag')) return;
          window.prismDesktop?.toggleMaximize();
        }}
      >
        <div className="brand-cluster">
          <button
            type="button"
            className="prism-btn is-icon is-ghost"
            onClick={() =>
              setSidebarCollapsed((v) => {
                const nextCollapsed = !v;
                if (!nextCollapsed && isCompactDrawerViewport) setShowTelemetry(false);
                return nextCollapsed;
              })
            }
            title="折叠/展开左侧导航栏 (Ctrl+B)"
            aria-label="折叠或展开左侧导航栏"
          >
            <AnimPanelIcon side="left" size={15} />
          </button>

          <div className={`prism-logo-orb ${activeRuns.size > 0 || sleepRunning ? 'is-busy' : ''}`} title="Corda · 铭弦永续工作台">
            <CordaLogoMark size={20} busy={activeRuns.size > 0 || sleepRunning} />
          </div>
          <div className="brand-title">
            <span className="brand-word">Corda</span>
            <span className="mini-chip mono" style={{ fontSize: 9.5, padding: '0 5px', color: 'var(--primary)' }}>
              {release}
            </span>
            <span className="mini-chip brand-theme-chip" style={{ fontSize: 10, padding: '0 6px' }}>
              {themeBadgeLabel}
            </span>
          </div>
        </div>

        {/* Center Segmented Mode Switcher with 1:1 FLIP Glide Indicator Pill */}
        <nav
          ref={navRef}
          className={`nav-segmented no-drag ${navPillRect ? 'has-glide' : ''}`}
          aria-label="主工作视图切换"
        >
          {navPillRect && (
            <span
              ref={navPillRef}
              className="nav-glide-pill"
              style={{
                left: `${Math.round(navPillRect.left)}px`,
                width: `${Math.round(navPillRect.width)}px`,
              }}
              aria-hidden="true"
            />
          )}
          <button
            ref={(el) => {
              navTabRefs.current.chat = el;
            }}
            type="button"
            className={`nav-tab ${activeTab === 'chat' ? 'is-active' : ''}`}
            onClick={() => switchTab('chat')}
          >
            <MessageSquare size={13.5} />
            <span className="nav-label-full">对话工作区</span>
            <span className="nav-label-short">对话</span>
          </button>
          <button
            ref={(el) => {
              navTabRefs.current.board = el;
            }}
            type="button"
            className={`nav-tab ${activeTab === 'board' ? 'is-active' : ''}`}
            onClick={() => switchTab('board')}
          >
            <Network size={13.5} />
            <span className="nav-label-full">实时协作看板</span>
            <span className="nav-label-short">看板</span>
            <span className={`nav-tab-badge ${liveTotalActiveCount > 0 ? 'is-live' : ''}`}>
              {runningSubCount + liveSubagentWorkerCount > 0
                ? `${runningSubCount + liveSubagentWorkerCount} 运行`
                : activeRuns.has('main')
                  ? '主控运行'
                  : '待命'}
            </span>
          </button>
          <button
            ref={(el) => {
              navTabRefs.current.memory = el;
            }}
            type="button"
            className={`nav-tab ${activeTab === 'memory' ? 'is-active' : ''}`}
            onClick={() => switchTab('memory')}
          >
            <Database size={13.5} />
            <span className="nav-label-full">记忆中枢 & LCM</span>
            <span className="nav-label-short">记忆</span>
            <span className="nav-tab-badge">{memories.filter((m) => m.status === 'active').length}</span>
          </button>
          <button
            ref={(el) => {
              navTabRefs.current.skills = el;
            }}
            type="button"
            className={`nav-tab ${activeTab === 'skills' ? 'is-active' : ''}`}
            onClick={() => switchTab('skills')}
          >
            <Wrench size={13.5} />
            <span className="nav-label-full">技能库 Skills</span>
            <span className="nav-label-short">技能</span>
            <span className={`nav-tab-badge ${pendingSkillDraftCount > 0 ? 'is-live' : ''}`}>
              {pendingSkillDraftCount > 0
                ? `${skillsCatalog?.enabled_count ?? 0} · +${pendingSkillDraftCount}草稿`
                : skillsCatalog?.enabled_count ?? 0}
            </span>
          </button>
        </nav>

        {/* Right Utility Cluster + 3-Level Studio Menu + Native Frameless Controls */}
        <div className="topbar-actions no-drag">
          <button
            type="button"
            className="prism-btn topbar-cmd-btn"
            style={{ height: 29, padding: '0 9px' }}
            onClick={() => setShowCmdPalette(true)}
            title="打开全局命令与记忆跳转面板 (Ctrl+K)"
            aria-label="打开命令面板 (Ctrl+K)"
          >
            <Command size={12.5} />
            <span className="kbd-hint topbar-btn-label">Ctrl K</span>
          </button>

          <button
            type="button"
            className={`yolo-toggle-pill ${yoloEnabled ? 'is-on' : ''}`}
            data-testid="yolo-toggle-btn"
            onClick={() => toggleYoloMode(true)}
            title={yoloEnabled ? 'YOLO 沉浸主控模式已开启 (Ctrl+Shift+Y 点击切换)' : '一键进入 YOLO 沉浸式单窗口主控模式 (Ctrl+Shift+Y)'}
          >
            <Zap size={12.5} />
            <span>YOLO</span>
            <span className={`yolo-toggle-led ${yoloEnabled ? 'is-on' : ''}`} />
          </button>

          <button
            type="button"
            className="prism-btn"
            style={{
              height: 29,
              padding: '0 9px',
              borderColor: needsYouCount > 0 ? 'rgba(245, 158, 11, 0.55)' : undefined,
              color: needsYouCount > 0 ? '#f59e0b' : undefined,
            }}
            data-testid="v2-hub-btn"
            onClick={() => {
              setV2HubTab(needsYouCount > 0 ? 'needs_you' : 'extensions');
              setShowV2Hub(true);
              refreshV2State();
            }}
            title="Corda 指挥中枢（待你拍板、执行时间线、定时自动化、SSH 算力主机、三层扩展 HUD、后台引擎与 Worktree）"
          >
            <BellRing size={12.5} />
            <span className="topbar-btn-label" style={{ fontSize: 12 }}>
              {needsYouCount > 0 ? `待拍板 (${needsYouCount})` : '指挥中枢'}
            </span>
          </button>

          <button
            type="button"
            className="provider-pill"
            onClick={() => setShowSettings(true)}
            title="查看 Antigravity / Codex / Claude Code 官方接入状态"
          >
            <span className={`status-dot ${agyReady ? 'is-online' : 'is-warn'}`} />
            <span>AGY</span>
            <span style={{ opacity: 0.35 }}>|</span>
            <span className={`status-dot ${codexReady ? 'is-online' : 'is-warn'}`} />
            <span>GPT</span>
            <span style={{ opacity: 0.35 }}>|</span>
            <span className={`status-dot ${claudeReady ? 'is-online' : 'is-warn'}`} />
            <span>CLD</span>
          </button>

          {/* 1:1 3-Level Obsidian Prism Appearance, Motion & Performance Cascading Menu */}
          <button
            ref={themeBtnRef}
            type="button"
            className="prism-btn is-icon"
            aria-haspopup="menu"
            aria-expanded={showThemeMenu}
            data-testid="studio-cascade-trigger"
            onClick={() => setShowThemeMenu((v) => !v)}
            title="Obsidian Prism 主题、动效与性能三级菜单 (Ctrl+Shift+L)"
            aria-label="打开主题与动效三级菜单"
          >
            <AnimSunMoonIcon mode={resolvedMode} size={14.5} />
          </button>
          <PrismCascadeMenu
            open={showThemeMenu}
            onClose={() => setShowThemeMenu(false)}
            anchorEl={themeBtnRef.current}
            preferredPlacement="bottom-end"
            minWidth={248}
            maxWidth={304}
            ariaLabel="黑曜石棱镜外观与动效三级菜单"
            items={studioCascadeItems}
            footer={
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 6px', fontSize: 10.5, color: 'var(--fg-muted)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Sparkles size={11} color="var(--primary)" />
                  悬停展开二级 / 三级菜单
                </span>
                <span className="mono">{normalizedMotion.toUpperCase()}</span>
              </div>
            }
          />

          <button
            type="button"
            className="prism-btn is-icon topbar-rail-toggle"
            onClick={() => {
              setShowTelemetry((v) => {
                const next = !v;
                if (next && isCompactDrawerViewport) setSidebarCollapsed(true);
                return next;
              });
            }}
            title={yoloEnabled ? '切换右侧最终产出与终端舱 (Ctrl+J)' : '切换右侧实时协同脉动栏 (Ctrl+J)'}
            aria-label="切换右侧面板"
          >
            <AnimPanelIcon side="right" size={14.5} />
            {yoloEnabled && unreadFinalCount > 0 && !showTelemetry && (
              <span className="topbar-rail-dot" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="prism-btn topbar-import-btn"
            style={{ height: 29, padding: '0 9px' }}
            data-testid="import-agents-btn"
            onClick={() => setShowImportModal(true)}
            title="导入其他 Agent 对话（Antigravity / Codex / Claude Code / Cursor / 文件）"
            aria-label="导入其他 Agent 对话"
          >
            <FolderDown size={13} color="var(--primary)" />
            <span className="topbar-btn-label" style={{ fontSize: 12 }}>导入对话</span>
          </button>

          <button
            type="button"
            className="prism-btn topbar-mobile-btn"
            style={{ height: 29, padding: '0 9px' }}
            data-testid="remote-mobile-btn"
            onClick={() => setShowRemoteModal(true)}
            title="手机端 PWA 远程控制与扫码配对 (Tailscale 零信任私网)"
            aria-label="打开手机远程控制与扫码配对"
          >
            <Smartphone size={13} />
            <span className="topbar-btn-label" style={{ fontSize: 12 }}>手机远程</span>
          </button>

          <button
            type="button"
            className="prism-btn is-icon"
            onClick={() => setShowSettings(true)}
            title="设置与官方模型接入"
            aria-label="设置与官方模型接入"
          >
            <AnimSettingsGearIcon size={14.5} />
          </button>

          {/* Native Frameless Desktop Window Controls (Zero Black Top Strip!) */}
          {isDesktop && (
            <div className="win-controls" aria-label="窗口控制">
              <button
                type="button"
                className="win-btn"
                onClick={() => window.prismDesktop?.minimize()}
                title="最小化"
                aria-label="最小化窗口"
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                className="win-btn"
                onClick={() => window.prismDesktop?.toggleMaximize()}
                title={isMaximized ? '还原窗口' : '最大化窗口'}
                aria-label={isMaximized ? '还原窗口' : '最大化窗口'}
              >
                {isMaximized ? <RestoreIcon size={12.5} /> : <Square size={12} />}
              </button>
              <button
                type="button"
                className="win-btn is-close"
                onClick={(e) => {
                  if (e.shiftKey || settings.desktop?.minimizeToTray !== true) {
                    window.prismDesktop?.quitApp?.();
                  } else {
                    window.prismDesktop?.close();
                  }
                }}
                title={
                  settings.desktop?.minimizeToTray === true
                    ? '最小化到托盘（Shift+点击 或 Ctrl+Q 彻底退出）'
                    : '关闭并彻底退出 Corda (Ctrl+Q)'
                }
                aria-label="关闭应用"
              >
                <X size={15} />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Frosted Scrim for Compact-Viewport Slide-Over Drawers (<=1040px) */}
      {isCompactDrawerViewport && (!sidebarCollapsed || showTelemetry) && (
        <div
          className="drawer-scrim"
          onClick={() => {
            setSidebarCollapsed(true);
            setShowTelemetry(false);
          }}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar */}
      <ErrorBoundary name="左侧导航栏">
        <Sidebar
          threads={threads}
          categories={categories}
          providers={providers}
          selectedThreadId={selectedThreadId}
          activeRuns={activeRuns}
          sleepRunning={sleepRunning}
          onSelectThread={selectThreadAndChat}
          onReclassifyThread={async (threadId, categorySlug) => {
            await api.updateThread(threadId, { category: categorySlug });
            notify(`已将子对话归类至 [${categorySlug}]`);
          }}
          onUpdateThread={async (threadId, patch) => {
            await api.updateThread(threadId, patch);
          }}
          onFoldThread={async (threadId) => {
            await api.foldThread(threadId);
            notify('已将子对话结论折叠汇报回永续主对话');
          }}
          onDeleteThread={async (threadId) => {
            await api.deleteThread(threadId);
            notify('已删除该子对话');
          }}
          onNewSubThread={() => setShowNewSub(true)}
          onImportConversations={() => setShowImportModal(true)}
          onRunSleepCycle={async () => {
            try {
              await api.triggerSleepCycle(true);
            } catch (err) {
              notify(`整理失败：${(err as Error).message}`);
            }
          }}
        />
      </ErrorBoundary>

      {/* Center Active View */}
      <ErrorBoundary name="主工作视图">
      {activeTab === 'chat' &&
        currentThread &&
        (yoloEnabled && currentThread.kind === 'main' ? (
          <YoloCoreStage
            thread={currentThread}
            threads={threads}
            messages={messagesByThread[currentThread.id] || []}
            categories={categories}
            providers={providers}
            skillsCatalog={skillsCatalog}
            quota={quota}
            contextMetrics={contextByThread[currentThread.id] || null}
            streamState={streams[currentThread.id] || null}
            activeStreams={streamsByThread[currentThread.id] || []}
            queuedItems={queuesByThread[currentThread.id] || []}
            nonBlockingMain={settings.orchestration?.nonBlockingMain !== false}
            maxMainConcurrency={settings.orchestration?.maxMainConcurrency ?? 4}
            orchestration={settings.orchestration}
            defaultSubProvider={settings.providers.defaultSubProvider}
            defaultSubModel={settings.providers.defaultSubModel}
            onUpdateOrchestration={handleUpdateOrchestration}
            isRunning={activeRuns.has(currentThread.id)}
            activeRuns={activeRuns}
            mode={resolvedMode}
            palette={settings.theme.palette}
            accent={settings.theme.accent}
            prismRimEnabled={settings.theme.prismRimEnabled !== false}
            animationsPaused={windowHidden}
            showThinkingRibbon={settings.yolo?.showThinkingRibbon !== false}
            artifactCount={yoloArtifacts.length}
            onSendMessage={(content, opts) => handleSendThreadMessage(currentThread.id, content, opts)}
            onStop={(runId) => handleStopRun(currentThread.id, runId)}
            onCancelQueueItem={handleCancelQueueItem}
            onPromoteQueueItem={handlePromoteQueueItem}
            onUpdateThread={async (patch) => {
              await api.updateThread(currentThread.id, patch);
              if (currentThread.kind === 'main' && patch.provider && patch.model) {
                const nextProviders = { defaultMainProvider: patch.provider, defaultMainModel: patch.model };
                setSettings((s) => (s ? { ...s, providers: { ...s.providers, ...nextProviders } } : s));
                api.updateSettings({ providers: nextProviders }).catch(() => {});
              }
            }}
            onSelectThread={selectThreadAndChat}
            onCompactThread={async () => {
              const res = await api.compactThread(currentThread.id, true);
              setDag(await api.getDag(null));
              await loadThreadMessages(currentThread.id);
              notify(`LCM 无损折叠完成：生成 ${res.leaves.length} 叶子摘要 / ${res.condensed.length} 聚合摘要`);
            }}
            onRefreshQuota={async () => {
              await refreshQuota(true);
              notify('已刷新真实模型额度状态');
            }}
            onOpenSkillsTab={() => switchTab('skills')}
            onFocusLatestArtifact={() => {
              setShowTelemetry(true);
              setArtifactHighlightSeq((s) => s + 1);
            }}
            onResolveClarification={(payload) => handleResolveClarification(currentThread.id, payload)}
          />
        ) : (
          <ChatStage
            thread={currentThread}
            threads={threads}
            messages={messagesByThread[currentThread.id] || []}
            categories={categories}
            providers={providers}
            skillsCatalog={skillsCatalog}
            contextMetrics={contextByThread[currentThread.id] || null}
            threadMedia={
              yoloArtifacts.find(
                (a) => a.tier === 'final' && a.threadId === currentThread.id && a.media && a.media.length > 0
              )?.media || []
            }
            streamState={streams[currentThread.id] || null}
            activeStreams={streamsByThread[currentThread.id] || []}
            queuedItems={queuesByThread[currentThread.id] || []}
            nonBlockingMain={settings.orchestration?.nonBlockingMain !== false}
            maxMainConcurrency={settings.orchestration?.maxMainConcurrency ?? 4}
            orchestration={settings.orchestration}
            defaultSubProvider={settings.providers.defaultSubProvider}
            defaultSubModel={settings.providers.defaultSubModel}
            onUpdateOrchestration={handleUpdateOrchestration}
            isRunning={activeRuns.has(currentThread.id)}
            mode={resolvedMode}
            accent={settings.theme.accent}
            prismRimEnabled={settings.theme.prismRimEnabled !== false}
            onSendMessage={(content, opts) => handleSendThreadMessage(currentThread.id, content, opts)}
            onStop={(runId) => handleStopRun(currentThread.id, runId)}
            onCancelQueueItem={handleCancelQueueItem}
            onPromoteQueueItem={handlePromoteQueueItem}
            onUpdateThread={async (patch) => {
              await api.updateThread(currentThread.id, patch);
              if (currentThread.kind === 'main' && patch.provider && patch.model) {
                const nextProviders = { defaultMainProvider: patch.provider, defaultMainModel: patch.model };
                setSettings((s) => (s ? { ...s, providers: { ...s.providers, ...nextProviders } } : s));
                api.updateSettings({ providers: nextProviders }).catch(() => {});
              }
            }}
            onDeleteThread={async () => {
              if (currentThread.kind === 'main') return;
              await api.deleteThread(currentThread.id);
              notify(`已删除子对话「${currentThread.title}」`);
            }}
            onSelectThread={selectThreadAndChat}
            onFoldToMain={async () => {
              await api.foldThread(currentThread.id);
              notify(`已将「${currentThread.title}」折叠汇报回主对话`);
            }}
            onCompactThread={async () => {
              const res = await api.compactThread(currentThread.id, true);
              setDag(await api.getDag(null));
              await loadThreadMessages(currentThread.id);
              notify(`LCM 无损折叠完成：生成 ${res.leaves.length} 叶子摘要 / ${res.condensed.length} 聚合摘要`);
            }}
            onForkThread={(upToMessageId) => handleForkThread(currentThread.id, upToMessageId)}
            onRewindThread={(upToMessageId) => handleRewindThread(currentThread.id, upToMessageId)}
            onEnableWorktree={() => handleEnableWorktree(currentThread.id)}
            onMergeWorktree={() => handleMergeWorktree(currentThread.id)}
            onDiscardWorktree={() => handleDiscardWorktree(currentThread.id)}
            onDistillSkill={() => handleDistillSkill(currentThread.id)}
            onOpenMemoryTab={() => switchTab('memory')}
            onOpenSkillsTab={() => switchTab('skills')}
            onOpenSettings={() => setShowSettings(true)}
            onLoadEarlierMessages={() => loadEarlierMessages(currentThread.id)}
            onResolveClarification={(payload) => handleResolveClarification(currentThread.id, payload)}
            onQuickSaveMemory={async (title, content, threadId, category = 'fact', pinned = false) => {
              await api.createMemory({
                category,
                domain: currentThread.category || 'general',
                title,
                content,
                tags: ['对话摘录'],
                pinned,
                source_thread_id: threadId,
              });
              notify(`已沉淀至共享记忆库 [${category}]：${title}`);
            }}
          />
        ))}

      <React.Suspense fallback={<div role="status">正在加载…</div>}>
      {activeTab === 'board' && (
        <CollabBoard
          threads={threads}
          categories={categories}
          memories={memories}
          events={events}
          activeRuns={activeRuns}
          streams={streams}
          activeStreams={allActiveStreams}
          pendingQueues={pendingQueues}
          toolLogs={toolLogs}
          animationsPaused={windowHidden}
          onSelectThread={selectThreadAndChat}
          onStopThread={async (threadId, runId) => {
            await handleStopRun(threadId, runId);
          }}
          onCancelQueueItem={handleCancelQueueItem}
          onPromoteQueueItem={handlePromoteQueueItem}
          onUpdateThread={async (threadId, patch) => {
            await api.updateThread(threadId, patch);
          }}
          onFoldThread={async (threadId) => {
            await api.foldThread(threadId);
            notify('已将子对话结论折叠回永续主对话');
          }}
          onNewSubThread={() => setShowNewSub(true)}
          onOpenMemoryTab={() => switchTab('memory')}
        />
      )}

      {activeTab === 'memory' && (
        <MemoryDagStudio
          coreBlocks={coreBlocks}
          memories={memories}
          memoryCategories={memoryCategories}
          dag={dag}
          threads={threads}
          onSaveCoreBlock={async (key, content, label, description) => {
            await api.updateCoreBlock(key, { content, label, description });
            notify(`已更新 Core Memory <${key}>`);
          }}
          onCreateMemory={async (payload) => {
            await api.createMemory(payload);
            notify(`已写入分类共享记忆：${payload.title}`);
          }}
          onPinMemory={async (id) => {
            await api.togglePinMemory(id);
          }}
          onArchiveMemory={async (id) => {
            await api.archiveMemory(id);
            notify('已归档该记忆条目');
          }}
          onCompactThread={async (tid) => {
            const res = await api.compactThread(tid, true);
            setDag(await api.getDag(null));
            notify(`LCM 折叠完成：新增 ${res.leaves.length} 叶子节点 / ${res.condensed.length} 高层节点`);
          }}
          onSelectThread={selectThreadAndChat}
        />
      )}

      {activeTab === 'skills' && (
        <SkillsStudio
          catalog={skillsCatalog}
          skillDrafts={skillDrafts}
          currentThread={currentThread}
          onRefresh={async () => {
            const next = await api.refreshSkills();
            setSkillsCatalog(next);
            notify(`已重新扫描本机技能库：发现 ${next.total} 个去重 Skills`);
          }}
          onToggleEnabled={async (skillId, enabled) => {
            await api.updateSkill(skillId, { enabled });
            setSkillsCatalog(await api.listSkills(false));
            notify(enabled ? `已启用本机技能：${skillId}` : `已停用技能：${skillId}`);
          }}
          onTogglePinned={async (skillId, pinned) => {
            await api.updateSkill(skillId, { pinned });
            setSkillsCatalog(await api.listSkills(false));
            notify(pinned ? `已全局置顶技能：${skillId}` : `已取消置顶：${skillId}`);
          }}
          onToggleMountThread={async (skillId) => {
            if (!currentThread) return;
            const cur = new Set(currentThread.enabled_skills || []);
            if (cur.has(skillId)) cur.delete(skillId);
            else cur.add(skillId);
            await api.updateThread(currentThread.id, { enabled_skills: [...cur] });
            notify(cur.has(skillId) ? `已挂载 Skill「${skillId}」到当前对话` : `已从当前对话卸载「${skillId}」`);
          }}
          onJumpToChatWithSkill={async (skill) => {
            if (currentThread) {
              const cur = new Set(currentThread.enabled_skills || []);
              cur.add(skill.id);
              await api.updateThread(currentThread.id, { enabled_skills: [...cur] });
            }
            switchTab('chat');
            notify(`已挂载 Skill「${skill.name}」，现在可直接在对话中使用`);
          }}
          onDistillAuto={() => handleDistillSkill()}
          onApproveDraft={handleApproveSkillDraft}
          onDeleteDraft={handleDeleteSkillDraft}
        />
      )}
      </React.Suspense>
      </ErrorBoundary>

      {/* Optional Right Panel: YOLO Output & Terminal Rail OR Standard Live Telemetry Rail */}
      {showTelemetry && (
        <ErrorBoundary name="右侧产出与协同面板">
          {yoloEnabled ? (
            <YoloOutputRail
              artifacts={yoloArtifacts}
              toolLogs={toolLogs}
              threads={threads}
              categories={categories}
              activeRuns={activeRuns}
              streams={streams}
              mainStream={streams.main || null}
              mainActiveStreams={streamsByThread.main || []}
              mainQueuedItems={queuesByThread.main || []}
              isMainRunning={activeRuns.has('main')}
              mainProvider={threads.find((t) => t.kind === 'main')?.provider || settings.providers.defaultMainProvider}
              mainModel={threads.find((t) => t.kind === 'main')?.model || settings.providers.defaultMainModel}
              showTerminalCard={settings.yolo?.showTerminalCard !== false}
              highlightSeq={artifactHighlightSeq}
              finalArrivalSeq={finalArrivalSeq}
              unreadFinalCount={unreadFinalCount}
              onClearUnreadFinal={() => setUnreadFinalCount(0)}
              workingDir={threads.find((t) => t.kind === 'main')?.working_dir}
              pendingClarification={pendingMainClarification}
              onStopRun={(runId) => handleStopRun('main', runId)}
              onCancelQueueItem={handleCancelQueueItem}
              onPromoteQueueItem={handlePromoteQueueItem}
              onDismissArtifact={(id) => setYoloArtifacts((prev) => prev.filter((c) => c.id !== id))}
              onClearArtifacts={() => setYoloArtifacts([])}
              onClearTerminal={() => setToolLogs([])}
              onSaveToMemory={async (title, content, category = 'fact') => {
                await api.createMemory({
                  category,
                  domain: 'general',
                  title,
                  content,
                  tags: ['YOLO产物'],
                  pinned: false,
                  source_thread_id: 'main',
                });
                notify(`已将产物沉淀至共享记忆库 [${category}]：${title}`);
              }}
              onSelectThread={selectThreadAndChat}
              onResolveClarification={(payload) => handleResolveClarification('main', payload)}
              onMergeWorktree={handleMergeWorktree}
              onDiscardWorktree={handleDiscardWorktree}
              onDistillSkill={handleDistillSkill}
              onDesignPickToChat={(prompt, targetTid) => {
                const tid = targetTid || 'main';
                handleSendThreadMessage(tid, prompt, { queue_mode: 'parallel' });
                notify('已通过 Design Mode 将元素定向修改指令直传对话');
              }}
              ptySessions={ptySessions}
              ptyScrollbackMap={ptyScrollbackMap}
              onRefreshPtySessions={refreshPtySessions}
              onSeedPtyScrollback={seedPtyScrollback}
              ptyFocusSeq={ptyFocusSeq}
              onNotify={notify}
              onExecTerminal={async (command) => {
                try {
                  await api.execTerminal(command, threads.find((t) => t.kind === 'main')?.working_dir);
                } catch (err) {
                  notify(`终端命令执行失败：${(err as Error).message}`);
                }
              }}
            />
          ) : (
            <LiveTelemetryRail events={events} onSelectThread={selectThreadAndChat} />
          )}
        </ErrorBoundary>
      )}

      {/* Native <dialog> Modals */}
      <CommandPalette
        open={showCmdPalette}
        threads={threads}
        memories={memories}
        onClose={() => setShowCmdPalette(false)}
        onSelectThread={selectThreadAndChat}
        onSwitchTab={switchTab}
        onNewSubThread={() => setShowNewSub(true)}
        onImportConversations={() => setShowImportModal(true)}
        onRunSleepCycle={() => api.triggerSleepCycle(true).catch(() => {})}
        onOpenSettings={() => setShowSettings(true)}
        onApplyPreset={(mode, palette) => applyThemePreset(mode, palette)}
      />

      <SettingsModal
        open={showSettings}
        settings={settings}
        providers={providers}
        onClose={() => setShowSettings(false)}
        onSaveSettings={async (patch) => {
          const wasYolo = Boolean(settings.yolo?.enabled);
          const next = await api.updateSettings(patch);
          setSettings(next);
          if (!wasYolo && next.yolo?.enabled) {
            setShowTelemetry(true);
            refreshQuota(false);
          }
          setProviders(await api.refreshProviders());
          notify('设置已保存并立即生效');
        }}
        onRefreshProviders={async () => {
          setProviders(await api.refreshProviders());
          notify('已重新检测本机官方模型接入状态');
        }}
        onOpenRemoteMobile={() => {
          setShowSettings(false);
          setShowRemoteModal(true);
        }}
      />

      <RemoteMobileModal
        open={showRemoteModal}
        settings={settings}
        refreshSignal={remoteRefreshSignal}
        onClose={() => setShowRemoteModal(false)}
        onSaveSettings={async (patch) => {
          const next = await api.updateSettings(patch);
          setSettings(next);
          notify('手机远程控制策略已保存并生效');
        }}
        onNotify={notify}
      />

      <ImportConversationsModal
        open={showImportModal}
        categories={categories}
        onClose={() => setShowImportModal(false)}
        onImported={async (_importedThreads, summary) => {
          notify(summary);
          try {
            const [tRes, mRes] = await Promise.all([
              api.listThreads(true),
              api.listMemories({ status: 'all' }),
            ]);
            setThreads(tRes.threads || []);
            setMemories(mRes.memories || []);
          } catch {
            // SSE events also update threads live
          }
        }}
        onOpenThread={(threadId) => {
          selectThreadAndChat(threadId);
        }}
      />

      <CordaV2ControlModal
        open={showV2Hub}
        initialTab={v2HubTab}
        needsYou={needsYou}
        automations={automations}
        hosts={hosts}
        extensions={extensions}
        daemon={daemonInfo}
        categories={categories}
        onClose={() => setShowV2Hub(false)}
        onRefreshAll={refreshV2State}
        onSelectThread={selectThreadAndChat}
        onMergeWorktree={handleMergeWorktree}
        onApproveSkillDraft={handleApproveSkillDraft}
        onOpenPtyTab={() => {
          setShowTelemetry(true);
          setPtyFocusSeq((n) => n + 1);
        }}
        onExtensionsUpdated={(cat) => setExtensions(cat)}
        onVideoOpacityChange={async (opacity) => {
          const next = await api.updateSettings({
            extensions: {
              ...(settings.extensions || {}),
              videoWallpaperOpacity: opacity,
            },
          });
          setSettings(next);
          setExtensions(await api.listExtensions());
        }}
        onNotify={notify}
      />

      <NewSubThreadModal
        open={showNewSub}
        categories={categories}
        providers={providers}
        hosts={hosts}
        defaultProvider={settings.providers.defaultSubProvider}
        defaultModel={
          settings.providers.defaultSubProvider === 'codex'
            ? settings.providers.defaultCodexModel
            : settings.providers.defaultSubProvider === 'claude'
              ? settings.providers.defaultClaudeModel || 'claude-sonnet-4-6'
              : settings.providers.defaultSubModel
        }
        onClose={() => setShowNewSub(false)}
        onCreate={async (payload) => {
          const { thread } = await api.createSubThread(payload);
          selectThreadAndChat(thread.id);
          notify(`已创建分类子对话 [${thread.category}]：${thread.title}`);
        }}
      />

      {/* Toast Notification (Top-Center below Topbar so it never occludes composer or terminal buttons) */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: 58,
            left: '50%',
            transform: 'translateX(-50%)',
            maxWidth: 'min(540px, calc(100vw - 28px))',
            pointerEvents: 'none',
            zIndex: 90,
            padding: '8px 14px',
            borderRadius: 999,
            border: '1px solid var(--border-2)',
            background: 'var(--popover-bg)',
            backdropFilter: 'blur(20px)',
            boxShadow: 'var(--glass-shadow)',
            fontSize: 12.2,
            color: 'var(--fg)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          ✦ {toast}
        </div>
      )}
    </div>
  );
};
