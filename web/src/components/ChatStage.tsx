import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerUpLeft,
  Database,
  FolderInput,
  GitBranch,
  GitFork,
  GitMerge,
  History,
  Layers,
  Pencil,
  Play,
  Sparkles,
  Square,
  Tag,
  Wand2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import {
  triggerAnimatedIcon,
  triggerCausticSweep,
  triggerFiberOrbit,
  triggerSendLaunch,
  triggerSonarPulse,
  triggerStageGlide,
} from '../motion/springEngine';
import type {
  AppSettings,
  CategoryItem,
  ContextMetrics,
  DeliverableMediaItem,
  GitDiffSummary,
  MessageItem,
  ProvidersStatus,
  QueuedTurnItem,
  ResolveClarificationInput,
  SkillsCatalog,
  StreamOverlayState,
  ThreadItem,
} from '../types';
import { ClarificationCard } from './ClarificationCard';
import { DeliverableMediaGallery } from './DeliverableMediaGallery';
import { LivingContextVial } from './LivingContextVial';
import { MarkdownView } from './MarkdownView';
import { ModelCascadePicker } from './ModelCascadePicker';
import { OrchestrationCascadePicker, type OrchestrationPatch } from './OrchestrationCascadePicker';
import { PrismCascadeMenu, type CascadeMenuItem } from './PrismCascadeMenu';
import {
  AnimArrowUpLaunchIcon,
  AnimCopyCheckIcon,
  AnimLayersIcon,
  AnimTrashSweepIcon,
  StatusLoadingSpinner,
  ThinkingSpark,
  resolveModelBrand,
} from './PrismIcons';
import { PrismRimCanvas } from './PrismRimCanvas';

interface ChatStageProps {
  thread: ThreadItem;
  threads: ThreadItem[];
  messages: MessageItem[];
  categories: CategoryItem[];
  providers: ProvidersStatus | null;
  skillsCatalog?: SkillsCatalog | null;
  contextMetrics: ContextMetrics | null;
  threadMedia?: DeliverableMediaItem[];
  streamState: StreamOverlayState | null;
  activeStreams?: StreamOverlayState[];
  queuedItems?: QueuedTurnItem[];
  nonBlockingMain?: boolean;
  maxMainConcurrency?: number;
  orchestration?: AppSettings['orchestration'];
  defaultSubProvider?: string;
  defaultSubModel?: string;
  onUpdateOrchestration?: (patch: OrchestrationPatch) => void;
  isRunning: boolean;
  mode: 'light' | 'dark';
  accent: string;
  prismRimEnabled: boolean;
  onSendMessage: (
    content: string,
    opts: {
      provider: string;
      model: string;
      orchestration_enabled?: boolean;
      sub_model_mode?: 'auto_difficulty' | 'fixed';
      sub_provider?: string;
      sub_model?: string;
      difficulty_preset?: 'balanced' | 'speed' | 'quality' | 'hybrid';
      auto_fold: boolean;
      queue_mode?: 'parallel' | 'queue';
    }
  ) => void;
  onStop: (runId?: string) => void;
  onCancelQueueItem?: (queueId: string) => void;
  onPromoteQueueItem?: (queueId: string) => void;
  onUpdateThread: (patch: Partial<ThreadItem>) => void;
  onDeleteThread: () => void;
  onSelectThread: (threadId: string) => void;
  onFoldToMain: () => void;
  onCompactThread: () => void;
  onForkThread?: (upToMessageId?: string | null) => Promise<void> | void;
  onRewindThread?: (upToMessageId: string) => Promise<void> | void;
  onEnableWorktree?: () => Promise<void> | void;
  onMergeWorktree?: () => Promise<void> | void;
  onDiscardWorktree?: () => Promise<void> | void;
  onDistillSkill?: () => Promise<void> | void;
  onOpenMemoryTab: () => void;
  onOpenSkillsTab?: () => void;
  onOpenSettings?: () => void;
  onLoadEarlierMessages?: () => Promise<number>;
  onResolveClarification?: (payload: ResolveClarificationInput) => Promise<void>;
  onQuickSaveMemory: (title: string, content: string, threadId: string, category?: string, pinned?: boolean) => void;
}

const STARTER_PROMPTS_MAIN = [
  '帮我规划并并行拆解一个多智能体知识库同步方案：一路做调研，一路写工程落地清单',
  '把我对黑曜石浅色晶曜主题与无损记忆架构的偏好写入长期记忆库并更新 Core Memory',
  '检索我们之前讨论过的架构决策与模型接入方式，汇总当前所有子对话进展',
];

const STARTER_PROMPTS_SUB = [
  '基于当前共享记忆继续细化本子任务的关键实现细节',
  '把本子对话的最新结论沉淀为共享记忆并折叠汇报给主对话',
];

const STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  idle: '待命',
  review: '待确认',
  done: '已完成',
  archived: '历史原对话',
};

const MEM_CAT_ITEMS = [
  { key: 'decision', label: '架构决策 · Decision' },
  { key: 'architecture', label: '系统架构 · Architecture' },
  { key: 'pitfall', label: '排坑经验 · Pitfall' },
  { key: 'preference', label: '用户偏好 · Preference' },
  { key: 'fact', label: '事实知识 · Fact' },
];

export const ChatStage: React.FC<ChatStageProps> = ({
  thread,
  threads,
  messages,
  categories,
  providers,
  skillsCatalog,
  contextMetrics,
  threadMedia = [],
  streamState,
  activeStreams = [],
  queuedItems = [],
  nonBlockingMain = true,
  maxMainConcurrency = 4,
  orchestration,
  defaultSubProvider,
  defaultSubModel,
  onUpdateOrchestration,
  isRunning,
  mode,
  accent,
  prismRimEnabled,
  onSendMessage,
  onStop,
  onCancelQueueItem,
  onPromoteQueueItem,
  onUpdateThread,
  onDeleteThread,
  onSelectThread,
  onFoldToMain,
  onCompactThread,
  onForkThread,
  onRewindThread,
  onEnableWorktree,
  onMergeWorktree,
  onDiscardWorktree,
  onDistillSkill,
  onOpenMemoryTab,
  onOpenSkillsTab,
  onOpenSettings,
  onLoadEarlierMessages,
  onResolveClarification,
  onQuickSaveMemory,
}) => {
  const [draft, setDraft] = useState('');
  const [sendMode, setSendMode] = useState<'parallel' | 'queue'>(nonBlockingMain ? 'parallel' : 'queue');
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [autoFold, setAutoFold] = useState(thread.kind === 'sub');
  const [showVial, setShowVial] = useState(false);
  const [vialPulseSeq, setVialPulseSeq] = useState(0);
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(thread.title);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [liftoffMsgId, setLiftoffMsgId] = useState<string | null>(null);
  const [diffModalOpen, setDiffModalOpen] = useState(false);
  const [liveDiff, setLiveDiff] = useState<GitDiffSummary | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [busyWorktreeAction, setBusyWorktreeAction] = useState(false);
  const diffDlgRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = diffDlgRef.current;
    if (!dlg) return;
    if (diffModalOpen && !dlg.open) dlg.showModal();
    else if (!diffModalOpen && dlg.open) dlg.close();
  }, [diffModalOpen]);

  const openLiveDiffModal = async () => {
    setDiffModalOpen(true);
    setLoadingDiff(true);
    try {
      const res = await api.getThreadDiff(thread.id);
      setLiveDiff(res.diff);
    } catch {
      setLiveDiff(null);
    } finally {
      setLoadingDiff(false);
    }
  };

  // Custom Glass Sub-Thread Header Menus (Category / Status) + Composer Skill Mount Menu
  const [catMenuOpen, setCatMenuOpen] = useState(false);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const catBtnRef = useRef<HTMLButtonElement>(null);
  const statusBtnRef = useRef<HTMLButtonElement>(null);
  const skillBtnRef = useRef<HTMLButtonElement>(null);

  // Curated 3-Level Right-Click Context Menu on Messages (context-menu-btw.js 1:1)
  const [msgCtx, setMsgCtx] = useState<{
    msg: MessageItem;
    point: { x: number; y: number };
  } | null>(null);

  const stageRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const vialRef = useRef<HTMLDivElement>(null);
  const vialBtnRef = useRef<HTMLButtonElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const sendBtnRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const prevThreadIdRef = useRef(thread.id);
  const prevMsgCountRef = useRef(messages.length);
  const wasRunningRef = useRef(isRunning);

  // Vertical Stage Glide on thread change (`stream-choreography.js:856`)
  useEffect(() => {
    setAutoFold(thread.kind === 'sub');
    setEditingTitle(false);
    setTitleDraft(thread.title);
    if (prevThreadIdRef.current !== thread.id) {
      const prevIdx = threads.findIndex((t) => t.id === prevThreadIdRef.current);
      const nextIdx = threads.findIndex((t) => t.id === thread.id);
      triggerStageGlide(scrollRef.current, nextIdx >= prevIdx ? 'up' : 'down');
      prevThreadIdRef.current = thread.id;
      prevMsgCountRef.current = messages.length;
    }
  }, [thread.id, thread.kind, thread.title, threads, messages.length]);

  // Liftoff bubble animation when fresh user message lands + caustic sweep on assistant turn completion
  useEffect(() => {
    if (messages.length > prevMsgCountRef.current) {
      const last = messages[messages.length - 1];
      if (last?.role === 'user') {
        setLiftoffMsgId(last.id);
        window.setTimeout(() => setLiftoffMsgId((cur) => (cur === last.id ? null : cur)), 520);
      } else if (last?.role === 'fold' || last?.role === 'assistant') {
        setVialPulseSeq((s) => s + 1);
      }
      if (!showScrollBottom) {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }
    }
    prevMsgCountRef.current = messages.length;
  }, [messages, showScrollBottom]);

  useEffect(() => {
    if (streamState?.visibleText && !showScrollBottom) {
      bottomRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }
  }, [streamState?.visibleText, showScrollBottom]);

  // Caustic sweep across Composer when a stream turn completes (`stream-choreography.js:948`)
  useEffect(() => {
    if (wasRunningRef.current && !isRunning) {
      triggerCausticSweep(composerRef.current);
      setVialPulseSeq((s) => s + 1);
    }
    wasRunningRef.current = isRunning;
  }, [isRunning]);

  // Auto-grow composer textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = '44px';
    ta.style.height = `${Math.min(180, Math.max(44, ta.scrollHeight))}px`;
  }, [draft]);

  // Track scroll position for floating Scroll-to-Bottom Glass Pill (`agy-scroll-bottom`)
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distFromBottom > 180);
  }, []);

  // Dismiss Context Vial popover on outside click / Esc
  useEffect(() => {
    if (!showVial) return;
    const onDown = (e: MouseEvent) => {
      if (vialRef.current && !vialRef.current.contains(e.target as Node)) setShowVial(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowVial(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [showVial]);

  const providerList = providers?.providers || [];
  const currentBrand = resolveModelBrand(thread.provider, thread.model);

  const threadLookup = useMemo(() => {
    const m = new Map<string, ThreadItem>();
    for (const t of threads) m.set(t.id, t);
    return m;
  }, [threads]);

  const catLookup = useMemo(() => {
    const m = new Map<string, CategoryItem>();
    for (const c of categories) m.set(c.slug, c);
    return m;
  }, [categories]);

  const effectiveSendMode: 'parallel' | 'queue' =
    thread.kind === 'main' && nonBlockingMain ? sendMode : 'queue';

  const liveStreamList = useMemo<StreamOverlayState[]>(() => {
    if (activeStreams.length > 0) return activeStreams;
    if (isRunning && streamState) return [streamState];
    if (isRunning) {
      return [
        {
          runId: thread.id,
          threadId: thread.id,
          visibleText: '',
          thinkingText: '',
          provider: thread.provider,
          model: thread.model,
          stage: 'connecting',
        },
      ];
    }
    return [];
  }, [activeStreams, isRunning, streamState, thread.id, thread.provider, thread.model]);

  const handleSubmit = () => {
    const text = draft.trim();
    if (!text) return;

    // 1:1 Obsidian Prism Send Liftoff Burst + Composer Recoil + Optical Backdrop Wave!
    const btn = sendBtnRef.current;
    triggerSendLaunch(composerRef.current, btn);
    const arrowSvg = btn?.querySelector('[data-anim-icon="arrow-up-launch"]') || null;
    triggerAnimatedIcon(arrowSvg, 'launch');
    if (btn) {
      const r = btn.getBoundingClientRect();
      window.dispatchEvent(
        new CustomEvent('prism:liftoff-wave', {
          detail: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
        })
      );
    }

    setDraft('');
    setShowScrollBottom(false);
    const runnableModel = /\(imported/i.test(thread.model || '')
      ? providers?.providers.find((p) => p.id === thread.provider)?.default_model || ''
      : thread.model;
    onSendMessage(text, {
      provider: thread.provider,
      model: runnableModel,
      ...(thread.kind === 'main'
        ? {
            orchestration_enabled: orchestration?.enabled !== false,
            sub_model_mode: orchestration?.subAgentModelMode === 'fixed' ? 'fixed' : 'auto_difficulty',
            sub_provider: orchestration?.subAgentProvider || defaultSubProvider || undefined,
            sub_model: orchestration?.subAgentModel || defaultSubModel || undefined,
            difficulty_preset: orchestration?.difficultyPreset || 'balanced',
          }
        : {}),
      auto_fold: autoFold,
      queue_mode: effectiveSendMode,
    });
  };

  const handleModelChange = (nextProv: string, nextModel: string) => {
    const nextBrand = resolveModelBrand(nextProv, nextModel);
    const camp = nextBrand === 'simulator' ? 'antigravity' : nextBrand;
    triggerFiberOrbit(composerRef.current, camp);
    onUpdateThread({ provider: nextProv, model: nextModel });
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const t = titleDraft.trim();
    if (t && t !== thread.title) {
      onUpdateThread({ title: t });
    }
  };

  // Curated 3-Level Right-Click Menu for messages (`context-menu-btw.js` + L2/L3 cascade)
  const msgCtxItems = useMemo((): CascadeMenuItem[] => {
    if (!msgCtx) return [];
    const m = msgCtx.msg;
    return [
      {
        id: 'mctx-copy',
        label: '复制整段消息内容',
        kbd: '⌘C',
        icon: <Copy size={13.5} />,
        onSelect: () => {
          navigator.clipboard?.writeText(m.content).catch(() => {});
          setCopiedId(m.id);
          window.setTimeout(() => setCopiedId(null), 1500);
        },
      },
      {
        id: 'mctx-save-mem',
        label: '沉淀到分类共享记忆',
        badge: 'L2→L3',
        icon: <BookmarkPlus size={13.5} />,
        children: [
          { id: 'mc-h', type: 'header', label: '选择记忆分类 (L2)' },
          ...MEM_CAT_ITEMS.map((mc): CascadeMenuItem => ({
            id: `mc-${mc.key}`,
            label: mc.label,
            children: [
              { id: `mc-l3-h-${mc.key}`, type: 'header', label: '沉淀方式 (L3)' },
              {
                id: `mc-std-${mc.key}`,
                label: '标准写入共享索引',
                sublabel: '支持 FTS5 CJK 全文检索与冲突演进',
                onSelect: () => {
                  onQuickSaveMemory(`${thread.title.slice(0, 24)} · #${m.seq}`, m.content.slice(0, 800), thread.id, mc.key, false);
                  triggerSonarPulse(stageRef.current);
                },
              },
              {
                id: `mc-pin-${mc.key}`,
                label: '置顶为核心共享记忆',
                sublabel: '优先注入主控与所有子对话 Layer 1 索引',
                onSelect: () => {
                  onQuickSaveMemory(`${thread.title.slice(0, 24)} · #${m.seq}`, m.content.slice(0, 800), thread.id, mc.key, true);
                  triggerSonarPulse(stageRef.current);
                },
              },
            ],
            submenuWidth: 230,
          })),
        ],
        submenuWidth: 224,
      },
      { id: 'mctx-sep-1', type: 'separator' },
      {
        id: 'mctx-quote',
        label: '引用到输入框继续追问',
        kbd: '/btw',
        icon: <Sparkles size={13.5} />,
        onSelect: () => {
          const snippet = m.content.slice(0, 180).replace(/\n+/g, ' ');
          setDraft((prev) => `${prev ? `${prev}\n` : ''}> 引用 #${m.seq}：${snippet}\n\n请基于以上内容进一步细化：`);
          textareaRef.current?.focus();
        },
      },
      {
        id: 'mctx-lcm',
        label: 'LCM 无损压缩与记忆动作',
        icon: <Layers size={13.5} />,
        children: [
          { id: 'mlcm-h', type: 'header', label: '无损上下文引擎 (L2)' },
          {
            id: 'mlcm-compact',
            label: '立即执行 LCM 无损折叠',
            onSelect: () => {
              onCompactThread();
              triggerSonarPulse(vialBtnRef.current);
              setVialPulseSeq((s) => s + 1);
            },
          },
          ...(thread.kind === 'sub'
            ? [
                {
                  id: 'mlcm-fold',
                  label: 'Context-Folding 折叠汇报主控',
                  icon: <GitBranch size={13} />,
                  onSelect: onFoldToMain,
                },
              ]
            : []),
          {
            id: 'mlcm-open',
            label: '打开记忆中枢 & DAG 视图',
            icon: <Database size={13} />,
            onSelect: onOpenMemoryTab,
          },
        ],
        submenuWidth: 228,
      },
      ...(onForkThread || onRewindThread
        ? [
            { id: 'mctx-sep-branch', type: 'separator' as const },
            ...(onForkThread
              ? [
                  {
                    id: 'mctx-fork',
                    label: '从此回合分叉独立探索 (Fork)',
                    icon: <GitFork size={13.5} />,
                    onSelect: () => onForkThread(m.id),
                  },
                ]
              : []),
            ...(onRewindThread
              ? [
                  {
                    id: 'mctx-rewind',
                    label: '无损回溯到此回合 (Rewind)',
                    icon: <History size={13.5} />,
                    danger: true,
                    onSelect: () => onRewindThread(m.id),
                  },
                ]
              : []),
          ]
        : []),
    ];
  }, [msgCtx, thread.title, thread.id, thread.kind, onQuickSaveMemory, onCompactThread, onFoldToMain, onOpenMemoryTab, onForkThread, onRewindThread]);

  const mountedSkillIds = useMemo(() => new Set(thread.enabled_skills || []), [thread.enabled_skills]);

  const toggleMountSkill = useCallback(
    (skillId: string) => {
      const next = new Set(thread.enabled_skills || []);
      if (next.has(skillId)) next.delete(skillId);
      else next.add(skillId);
      onUpdateThread({ enabled_skills: [...next] });
    },
    [thread.enabled_skills, onUpdateThread]
  );

  // 2-Level Cascading Skill Mount Menu (L1: Source Camp -> L2: Local Codex / Antigravity Skills)
  const skillCascadeItems = useMemo((): CascadeMenuItem[] => {
    const enabledSkills = (skillsCatalog?.skills || []).filter((s) => s.enabled);
    const groups: Array<{ id: string; label: string; color: string; match: (s: (typeof enabledSkills)[number]) => boolean }> = [
      { id: 'sg-agy', label: 'Antigravity 自定义技能', color: '#2563EB', match: (s) => s.sources.includes('antigravity') },
      { id: 'sg-codex', label: 'Codex 技能库', color: '#059669', match: (s) => s.sources.includes('codex') },
      { id: 'sg-agents', label: 'Agents 通用技能', color: '#7C3AED', match: (s) => s.sources.includes('agents') },
      {
        id: 'sg-plug',
        label: '插件与内置技能',
        color: '#D97706',
        match: (s) => s.sources.includes('antigravity_plugin') || s.sources.includes('antigravity_builtin'),
      },
    ];

    const out: CascadeMenuItem[] = [
      {
        id: 'sk-hdr',
        type: 'header',
        label: `挂载本机 Skills 到当前对话（共 ${enabledSkills.length} 可用）`,
      },
    ];

    for (const g of groups) {
      const list = enabledSkills.filter(g.match);
      if (list.length === 0) continue;
      const mountedInGroup = list.filter((s) => mountedSkillIds.has(s.id)).length;
      out.push({
        id: g.id,
        label: g.label,
        swatch: g.color,
        badge: mountedInGroup > 0 ? `已挂 ${mountedInGroup}/${list.length}` : `${list.length}`,
        submenuWidth: 274,
        children: [
          { id: `${g.id}-h`, type: 'header', label: `${g.label}（点击切换挂载）` },
          ...list.map((sk): CascadeMenuItem => ({
            id: `${g.id}-${sk.id}`,
            label: sk.name,
            sublabel: sk.description,
            badge: sk.pinned ? '置顶' : undefined,
            selected: mountedSkillIds.has(sk.id),
            checked: mountedSkillIds.has(sk.id),
            keepOpenOnSelect: true,
            onSelect: () => toggleMountSkill(sk.id),
          })),
        ],
      });
    }

    if (mountedSkillIds.size > 0) {
      out.push({ id: 'sk-sep-clr', type: 'separator' });
      out.push({
        id: 'sk-clear',
        label: `清空当前对话挂载（${mountedSkillIds.size}）`,
        danger: true,
        onSelect: () => onUpdateThread({ enabled_skills: [] }),
      });
    }

    if (onOpenSkillsTab) {
      out.push({ id: 'sk-sep-open', type: 'separator' });
      out.push({
        id: 'sk-open-hub',
        label: '打开完整技能库预览全部 SKILL.md',
        icon: <Wrench size={13.5} />,
        onSelect: onOpenSkillsTab,
      });
    }
    return out;
  }, [skillsCatalog, mountedSkillIds, toggleMountSkill, onUpdateThread, onOpenSkillsTab]);

  const fillPct = Math.max(6, Math.min(100, Math.round((contextMetrics?.fillRatio || 0.08) * 100)));
  const activeTotal = Math.max(1, contextMetrics?.activeTokens || 1);
  const currentCat = catLookup.get(thread.category);

  return (
    <section ref={stageRef} className="center-stage" aria-label={thread.title}>
      {/* Thread Header Bar */}
      <div className="stage-header">
        <div className="stage-header-left">
          {thread.kind === 'sub' ? (
            <button
              type="button"
              className="prism-btn is-ghost"
              style={{ padding: '0 8px' }}
              onClick={() => onSelectThread('main')}
              title="返回永续主对话"
            >
              <CornerUpLeft size={14} />
              主控
            </button>
          ) : (
            <Sparkles size={16} color="var(--primary)" />
          )}

          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              {editingTitle && thread.kind === 'sub' ? (
                <input
                  className="prism-input"
                  style={{ height: 26, width: 240, fontSize: 13 }}
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitTitle}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitTitle();
                    if (e.key === 'Escape') {
                      setTitleDraft(thread.title);
                      setEditingTitle(false);
                    }
                  }}
                />
              ) : (
                <>
                  <span className="stage-header-title">{thread.title}</span>
                  {thread.kind === 'sub' && (
                    <button
                      type="button"
                      className="prism-btn is-icon is-ghost"
                      style={{ width: 22, height: 22 }}
                      title="重命名子对话"
                      onClick={() => setEditingTitle(true)}
                    >
                      <Pencil size={11} />
                    </button>
                  )}
                </>
              )}
              <span className="mini-chip">
                {thread.kind === 'main' ? '永续主线' : `子对话 · ${thread.id.slice(0, 10)}`}
              </span>
              {thread.worktree_branch && (
                <button
                  type="button"
                  className="worktree-pill mono"
                  onClick={openLiveDiffModal}
                  title={`查看独立 Git Worktree (${thread.worktree_path || ''}) 改动并合并或丢弃`}
                >
                  <GitBranch size={10.5} />
                  {thread.worktree_branch} · Diff
                </button>
              )}
              {Array.isArray(thread.depends_on) && thread.depends_on.length > 0 && (
                <span
                  className={`dag-dep-pill ${thread.handoff_payload?.handed_off_at ? 'is-ready' : 'is-waiting'}`}
                  title={`阶段依赖上游：${thread.depends_on.join(', ')}`}
                >
                  {thread.handoff_payload?.handed_off_at
                    ? `⇄ 已接力上游 (${thread.handoff_payload.received_from?.length || thread.depends_on.length})`
                    : `⏳ 依赖上游 (${thread.depends_on.length})`}
                </span>
              )}
            </div>
            {thread.goal && <div className="stage-header-goal">{thread.goal}</div>}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {thread.kind === 'sub' && (
            <>
              {/* Custom Obsidian Prism Glass Category Menu */}
              <button
                ref={catBtnRef}
                type="button"
                className="prism-btn"
                aria-haspopup="menu"
                aria-expanded={catMenuOpen}
                onClick={() => setCatMenuOpen((v) => !v)}
              >
                <span className="cat-dot" style={{ background: currentCat?.color || 'var(--primary)' }} />
                {currentCat?.name || thread.category}
                <ChevronDown size={12} style={{ opacity: 0.65 }} />
              </button>
              <PrismCascadeMenu
                open={catMenuOpen}
                onClose={() => setCatMenuOpen(false)}
                anchorEl={catBtnRef.current}
                preferredPlacement="bottom-end"
                minWidth={210}
                ariaLabel="切换子对话分类"
                items={[
                  { id: 'cat-hdr', type: 'header', label: '子对话分类分区' },
                  ...categories.map((c) => ({
                    id: `hc-${c.slug}`,
                    label: c.name,
                    sublabel: c.description,
                    swatch: c.color,
                    selected: thread.category === c.slug,
                    checked: thread.category === c.slug,
                    onSelect: () => onUpdateThread({ category: c.slug }),
                  })),
                ]}
              />

              {/* Custom Obsidian Prism Glass Status & Priority 2-Level Menu */}
              <button
                ref={statusBtnRef}
                type="button"
                className="prism-btn"
                aria-haspopup="menu"
                aria-expanded={statusMenuOpen}
                onClick={() => setStatusMenuOpen((v) => !v)}
              >
                <Tag size={12} color="var(--primary)" />
                {STATUS_LABELS[thread.status] || thread.status} · {thread.priority}
                <ChevronDown size={12} style={{ opacity: 0.65 }} />
              </button>
              <PrismCascadeMenu
                open={statusMenuOpen}
                onClose={() => setStatusMenuOpen(false)}
                anchorEl={statusBtnRef.current}
                preferredPlacement="bottom-end"
                minWidth={206}
                ariaLabel="子对话状态与优先级菜单"
                items={[
                  { id: 'st-hdr', type: 'header', label: '任务状态' },
                  ...(Object.entries(STATUS_LABELS) as Array<[ThreadItem['status'], string]>).map(([k, lbl]) => ({
                    id: `hst-${k}`,
                    label: lbl,
                    selected: thread.status === k,
                    checked: thread.status === k,
                    onSelect: () => onUpdateThread({ status: k }),
                  })),
                  { id: 'st-sep', type: 'separator' },
                  {
                    id: 'st-prio-sub',
                    label: '切换优先级',
                    badge: thread.priority,
                    icon: <FolderInput size={13} />,
                    children: [
                      { id: 'p-h', type: 'header', label: '优先级 (L2)' },
                      ...(['P0', 'P1', 'P2'] as const).map((p) => ({
                        id: `hp-${p}`,
                        label: p === 'P0' ? 'P0 · 紧急高优' : p === 'P1' ? 'P1 · 重要' : 'P2 · 常规',
                        selected: thread.priority === p,
                        checked: thread.priority === p,
                        onSelect: () => onUpdateThread({ priority: p }),
                      })),
                    ],
                  },
                  { id: 'st-sep-adv', type: 'separator' },
                  ...(onEnableWorktree && !thread.worktree_branch
                    ? [
                        {
                          id: 'st-wt-enable',
                          label: '启用独立 Git Worktree 沙箱',
                          icon: <GitBranch size={13} />,
                          onSelect: () => onEnableWorktree(),
                        },
                      ]
                    : []),
                  ...(thread.worktree_branch
                    ? [
                        {
                          id: 'st-wt-diff',
                          label: '查看 Worktree Diff / 合并分支',
                          icon: <GitMerge size={13} />,
                          onSelect: openLiveDiffModal,
                        },
                      ]
                    : []),
                  ...(onForkThread
                    ? [
                        {
                          id: 'st-fork',
                          label: '分叉此子对话独立探索 (Fork)',
                          icon: <GitFork size={13} />,
                          onSelect: () => onForkThread(null),
                        },
                      ]
                    : []),
                  ...(onDistillSkill
                    ? [
                        {
                          id: 'st-distill',
                          label: '蒸馏为自演进技能草稿 (SKILL.md)',
                          icon: <Wand2 size={13} />,
                          onSelect: () => onDistillSkill(),
                        },
                      ]
                    : []),
                ]}
              />

              <button
                type="button"
                className="prism-btn"
                onClick={() => {
                  onFoldToMain();
                  triggerCausticSweep(composerRef.current);
                }}
                title="将当前子对话最新结论通过 Context-Folding 折叠汇报到主对话"
              >
                <GitBranch size={13} color="var(--primary)" />
                折叠汇报
              </button>
            </>
          )}

          <button
            type="button"
            className="prism-btn"
            onClick={() => {
              onCompactThread();
              triggerSonarPulse(vialBtnRef.current);
              setVialPulseSeq((s) => s + 1);
            }}
            title="立即对本对话历史执行 Lossless-Claw 无损摘要折叠（原文永不丢失）"
          >
            <AnimLayersIcon size={13} />
            无损折叠
          </button>

          {/* 1:1 Living 24-Node Shallow-Water Physics Obsidian Prism Context Vial */}
          <div className="context-vial-wrap" ref={vialRef}>
            <button
              ref={vialBtnRef}
              type="button"
              className="context-vial-btn"
              onClick={() => {
                setShowVial((v) => !v);
                setVialPulseSeq((s) => s + 1);
              }}
              title="悬停或点击晃动流体上下文瓶 · 查看 Lossless-Claw 压缩占比"
            >
              <LivingContextVial fillPct={fillPct} mode={mode} pulseSeq={vialPulseSeq} size={19} />
              <span>
                {((contextMetrics?.activeTokens || 0) / 1000).toFixed(1)}K
                {contextMetrics && contextMetrics.compressionPct > 0 ? ` · -${contextMetrics.compressionPct}%` : ''}
              </span>
            </button>

            {showVial && contextMetrics && (
              <div
                className="vial-popover"
                style={{ animation: 'ag-cs-lens-in 190ms var(--ag-ease-spring) backwards' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 650, fontSize: 12.5 }}>
                  <span>LCM 上下文棱镜瓶</span>
                  <span style={{ color: 'var(--primary)' }}>{fillPct}% 预算</span>
                </div>
                <div className="vial-stacked-bar" aria-hidden="true">
                  <div
                    style={{
                      width: `${Math.round((contextMetrics.coreTokens / activeTotal) * 100)}%`,
                      background: 'var(--prism-cobalt)',
                    }}
                  />
                  <div
                    style={{
                      width: `${Math.round((contextMetrics.sharedIndexTokens / activeTotal) * 100)}%`,
                      background: 'var(--prism-iris)',
                    }}
                  />
                  <div
                    style={{
                      width: `${Math.round((contextMetrics.dagTokens / activeTotal) * 100)}%`,
                      background: 'var(--prism-amber)',
                    }}
                  />
                  <div
                    style={{
                      width: `${Math.round((contextMetrics.tailTokens / activeTotal) * 100)}%`,
                      background: 'var(--prism-emerald)',
                    }}
                  />
                </div>
                <div style={{ display: 'grid', gap: 5, fontSize: 12, color: 'var(--fg-secondary)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>● Letta Core Memory</span>
                    <span className="mono">{contextMetrics.coreTokens} tok</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>● 共享记忆 Layer 1 索引</span>
                    <span className="mono">{contextMetrics.sharedIndexTokens} tok</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>● LCM DAG 前沿摘要 ({contextMetrics.frontierSummaryCount})</span>
                    <span className="mono">{contextMetrics.dagTokens} tok</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span>● Fresh Tail 原文尾部</span>
                    <span className="mono">{contextMetrics.tailTokens} tok</span>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      paddingTop: 6,
                      marginTop: 4,
                      borderTop: '1px solid var(--border-1)',
                      color: 'var(--prism-emerald)',
                      fontWeight: 600,
                    }}
                  >
                    <span>无损折叠已省 Token</span>
                    <span className="mono">
                      {contextMetrics.savedTokens} ({contextMetrics.compressionPct}%)
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
                    原始消息库共 {contextMetrics.rawMessageCount} 条（{contextMetrics.rawHistoryTokens} tok），100% 不可变保存。
                  </div>
                </div>
              </div>
            )}
          </div>

          {thread.kind === 'sub' && (
            <button
              type="button"
              className="prism-btn is-icon is-ghost"
              onClick={onDeleteThread}
              title="删除此子对话"
              aria-label="删除此子对话"
            >
              <AnimTrashSweepIcon size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Message Stream */}
      <div ref={scrollRef} className="chat-scroll prism-scroll" onScroll={handleScroll}>
        <div className="chat-column">
          {onLoadEarlierMessages && messages.length > 0 && thread.message_count > messages.length && (
            <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 4 }}>
              <button
                type="button"
                className="prism-btn is-ghost"
                disabled={loadingEarlier}
                style={{ fontSize: 11.5, height: 28, padding: '0 12px' }}
                onClick={async () => {
                  setLoadingEarlier(true);
                  try {
                    await onLoadEarlierMessages();
                  } finally {
                    setLoadingEarlier(false);
                  }
                }}
              >
                {loadingEarlier
                  ? '正在加载更早的原始对话…'
                  : `加载更早的 ${Math.min(200, thread.message_count - messages.length)} 条原始消息（当前已显示 ${messages.length} / ${thread.message_count} 条）`}
              </button>
            </div>
          )}
          {messages.map((m, msgIdx) => {
            const isRecent = msgIdx >= messages.length - 1;

            if (m.role === 'user') {
              return (
                <div
                  key={m.id}
                  className="msg-entry"
                  data-ag-cs-liftoff-bubble={liftoffMsgId === m.id ? '1' : undefined}
                >
                  <div className="msg-user-wrap">
                    <div className="msg-user-bubble">
                      {m.meta?.dispatchedFromMain && (
                        <div style={{ fontSize: 10.5, color: 'var(--primary)', fontWeight: 600, marginBottom: 4 }}>
                          ✦ 来自永续主控自动分发任务
                        </div>
                      )}
                      {m.content}
                    </div>
                  </div>
                </div>
              );
            }

            if (m.role === 'fold') {
              const srcThread = m.meta?.from_thread_id ? threadLookup.get(m.meta.from_thread_id) : null;
              return (
                <div
                  key={m.id}
                  className="msg-entry"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMsgCtx({ msg: m, point: { x: e.clientX, y: e.clientY } });
                  }}
                >
                  <div
                    className="fold-card prism-rim-card"
                    data-ag-cs-caustic={isRecent ? '1' : undefined}
                  >
                    <div className="fold-card-header">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 650 }}>
                        <GitBranch size={14} color="var(--primary)" />
                        Context-Folding 折叠回报 · {m.meta?.from_thread_title || m.meta?.from_thread_id}
                        {m.meta?.from_category && (
                          <span className="mini-chip">
                            {m.meta.from_category_name || categories.find((c) => c.slug === m.meta?.from_category)?.name || m.meta.from_category}
                          </span>
                        )}
                      </span>
                      {srcThread && (
                        <button
                          type="button"
                          className="prism-btn"
                          style={{ height: 25, fontSize: 11 }}
                          onClick={() => onSelectThread(srcThread.id)}
                        >
                          点开该子对话 <ArrowRight size={12} />
                        </button>
                      )}
                    </div>
                    <MarkdownView content={m.meta?.yolo_brief || m.content} />
                    {m.meta?.deliverable?.media && m.meta.deliverable.media.length > 0 && (
                      <div style={{ marginTop: 8 }}>
                        <DeliverableMediaGallery media={m.meta.deliverable.media} compact maxGridItems={6} />
                      </div>
                    )}
                  </div>
                </div>
              );
            }

            if (m.role === 'system') {
              return (
                <div
                  key={m.id}
                  className="msg-entry"
                  style={{
                    padding: '10px 13px',
                    borderRadius: 11,
                    border: m.meta?.error ? '1px solid var(--chip-p0-bd)' : '1px solid var(--border-1)',
                    background: m.meta?.error ? 'var(--chip-p0-bg)' : 'var(--tonal-1)',
                    fontSize: 12.2,
                    color: m.meta?.error ? 'var(--chip-p0-fg)' : 'var(--fg-secondary)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div>{m.content}</div>
                  {m.meta?.error && onOpenSettings && /权限|permission|sandbox/i.test(m.content) && (
                    <div>
                      <button
                        type="button"
                        className="prism-btn"
                        style={{ height: 26, fontSize: 11 }}
                        onClick={onOpenSettings}
                      >
                        打开设置调整 Antigravity 权限模式
                      </button>
                    </div>
                  )}
                </div>
              );
            }

            const actions = m.meta?.actions || [];
            const dispatchActions = actions.filter((a) => a.type === 'dispatch_subtask' && a.subthread_id);
            const memoryActions = actions.filter(
              (a) =>
                a.type === 'upsert_category' ||
                a.type === 'memory_upsert' ||
                a.type === 'core_memory_update' ||
                a.type === 'organize_subthread'
            );
            const isThinkOpen = Boolean(expandedThinking[m.id]);
            const msgBrand = resolveModelBrand(m.meta?.provider || thread.provider, m.meta?.model || thread.model);

            return (
              <div
                key={m.id}
                className="msg-entry"
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMsgCtx({ msg: m, point: { x: e.clientX, y: e.clientY } });
                }}
              >
                <div className="msg-assistant-header">
                  <ThinkingSpark brand={msgBrand} streaming={false} />
                  <span style={{ fontWeight: 650, color: 'var(--fg-secondary)' }}>
                    {thread.kind === 'main' ? 'Corda 主控' : thread.title}
                  </span>
                  {m.meta?.model && <span className="mini-chip">{m.meta.model}</span>}
                  {m.meta?.tool_steps && m.meta.tool_steps.length > 0 && (
                    <span className="mini-chip" title={m.meta.tool_steps.map((t) => `${t.name}[${t.state}]`).join(', ')}>
                      <Wrench size={10} /> {m.meta.tool_steps.length} 工具步骤
                    </span>
                  )}
                  {m.meta?.loaded_skills && m.meta.loaded_skills.length > 0 && (
                    <span
                      className="mini-chip is-done"
                      title={`已装载技能：${m.meta.loaded_skills.map((s) => `${s.name}(${s.reason})`).join('、')}`}
                    >
                      Skill: {m.meta.loaded_skills.map((s) => s.name).join(', ')}
                    </span>
                  )}
                  {m.meta?.recalled_evidence && (
                    <span className="mini-chip is-running">
                      <Database size={10} /> 已跨类/无损检索上下文
                    </span>
                  )}
                  {m.compacted_into_summary_id && (
                    <span className="mini-chip" title={`已归入无损 DAG 节点 ${m.compacted_into_summary_id}`}>
                      LCM 已折叠
                    </span>
                  )}
                  {m.meta?.quality_gate && (
                    <span
                      className={`yolo-qgate-pill ${m.meta.quality_gate.passed ? 'is-pass' : 'is-warn'}`}
                      title={m.meta.quality_gate.checks
                        .map((ck) => `${ck.passed ? '✓' : '⚠'} ${ck.label}${ck.detail ? `: ${ck.detail}` : ''}`)
                        .join('\n')}
                    >
                      {m.meta.quality_gate.passed ? <CheckCircle2 size={10} /> : <AlertTriangle size={10} />}
                      质检 {m.meta.quality_gate.score}%
                    </span>
                  )}

                  {/* Subtle Hover Action Bar with Animated Copy-Check, Sonar Memory Pin, Fork & Rewind */}
                  <div className="msg-hover-bar" style={{ marginLeft: 'auto' }}>
                    <button
                      type="button"
                      className="prism-btn is-ghost"
                      style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                      title="复制回复全文（右键本消息可展开三级快捷菜单）"
                      onClick={(e) => {
                        navigator.clipboard?.writeText(m.content).catch(() => {});
                        setCopiedId(m.id);
                        const svg = e.currentTarget.querySelector('[data-anim-icon="copy-check"]');
                        requestAnimationFrame(() => triggerAnimatedIcon(svg, 'check'));
                        window.setTimeout(() => setCopiedId(null), 1500);
                      }}
                    >
                      <AnimCopyCheckIcon copied={copiedId === m.id} size={11.5} />
                      {copiedId === m.id ? '已复制' : '复制'}
                    </button>
                    <button
                      type="button"
                      className="prism-btn is-ghost"
                      style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                      title="一键沉淀为分类共享记忆"
                      onClick={(e) => {
                        onQuickSaveMemory(
                          `${thread.title.slice(0, 26)} · 摘录 #${m.seq}`,
                          m.content.slice(0, 600),
                          thread.id
                        );
                        triggerSonarPulse(e.currentTarget.closest('.msg-entry') as HTMLElement | null);
                      }}
                    >
                      <BookmarkPlus size={11} /> 存入记忆
                    </button>
                    {onForkThread && (
                      <button
                        type="button"
                        className="prism-btn is-ghost"
                        style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                        title="从此回合无损分叉出新子对话独立探索"
                        onClick={() => onForkThread(m.id)}
                      >
                        <GitFork size={11} /> 分叉
                      </button>
                    )}
                    {onRewindThread && msgIdx < messages.length - 1 && (
                      <button
                        type="button"
                        className="prism-btn is-ghost"
                        style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                        title="无损回溯到此回合（被裁掉的后续消息将自动归档至快照表）"
                        onClick={() => onRewindThread(m.id)}
                      >
                        <History size={11} /> 回溯
                      </button>
                    )}
                    <span className="mono" style={{ fontSize: 10.5, paddingLeft: 4 }}>
                      #{m.seq}
                    </span>
                  </div>
                </div>

                {m.thinking && (
                  <div>
                    <button
                      type="button"
                      className="prism-btn is-ghost"
                      aria-expanded={isThinkOpen}
                      style={{ height: 24, padding: '0 6px', fontSize: 11.5, color: 'var(--fg-muted)' }}
                      onClick={() => setExpandedThinking((p) => ({ ...p, [m.id]: !p[m.id] }))}
                    >
                      {isThinkOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <ThinkingSpark brand={msgBrand} streaming={false} />
                      思考过程 ({m.thinking.length} 字)
                    </button>
                    {isThinkOpen && <div className="thinking-box is-unfolding">{m.thinking}</div>}
                  </div>
                )}

                <MarkdownView content={m.content} />

                {/* Inline Visual Media Gallery (GIFs / Images / Preview HTML) */}
                {(() => {
                  const displayMedia =
                    thread.kind === 'sub' && isRecent && threadMedia.length > 0
                      ? threadMedia
                      : m.meta?.media || [];
                  if (displayMedia.length === 0) return null;
                  return (
                    <div className="chat-thread-media-wrap">
                      <div className="chat-thread-media-label">✦ 本轮生成的可视化最终产物</div>
                      <DeliverableMediaGallery media={displayMedia} maxGridItems={12} />
                    </div>
                  );
                })()}

                {/* Interactive Task Disambiguation & Target Confirmation Card */}
                {m.meta?.clarification && onResolveClarification && (
                  <ClarificationCard
                    messageId={m.id}
                    clarification={m.meta.clarification}
                    variant="full"
                    disabled={isRunning}
                    onResolve={onResolveClarification}
                    onSelectThread={onSelectThread}
                  />
                )}

                {/* Inline Live Dispatch Cards with Orbit Spinner & Caustic Sweep */}
                {dispatchActions.length > 0 && (
                  <div className="action-cards-grid">
                    {dispatchActions.map((act, idx) => {
                      const live = act.subthread_id ? threadLookup.get(act.subthread_id) : null;
                      const st = live?.status || 'queued';
                      const runningNow = st === 'running';
                      return (
                        <button
                          key={`${act.subthread_id}-${idx}`}
                          type="button"
                          className={`dispatch-card prism-rim-card ${runningNow ? 'prism-running-ring' : ''}`}
                          data-ag-cs-caustic={isRecent && st === 'done' ? '1' : undefined}
                          onClick={() => act.subthread_id && onSelectThread(act.subthread_id)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                            <span className="mini-chip">
                              {categories.find((c) => c.slug === (live?.category || act.category))?.name ||
                                live?.category ||
                                act.category ||
                                'general'}
                            </span>
                            <span className={`mini-chip ${runningNow ? 'is-running' : st === 'done' ? 'is-done' : ''}`}>
                              {runningNow ? (
                                <StatusLoadingSpinner size={12} subagent />
                              ) : (
                                <span
                                  className={`status-dot ${st === 'done' ? 'is-online' : 'is-warn'}`}
                                />
                              )}
                              {runningNow ? '并行执行中' : st === 'done' ? '已完成折叠' : st === 'queued' ? '已派发' : st}
                            </span>
                          </div>
                          <div style={{ fontWeight: 650, fontSize: 13 }}>{live?.title || act.title}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--fg-muted)', lineHeight: 1.46 }}>
                            {(live?.fold_summary || act.prompt || '').slice(0, 96)}
                          </div>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 6,
                              flexWrap: 'wrap',
                              fontSize: 11,
                              color: 'var(--primary)',
                              fontWeight: 550,
                              marginTop: 2,
                            }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {live?.model || act.model}
                              </span>
                              {act.routing_mode === 'fixed' ? (
                                <span
                                  className="dispatch-routing-chip is-fixed"
                                  title={act.routing_reason || '固定指定子代理模型'}
                                >
                                  指定模型
                                </span>
                              ) : act.difficulty ? (
                                <span
                                  className={`dispatch-routing-chip is-${act.difficulty}`}
                                  title={act.routing_reason || '主对话按任务难度自动分配模型'}
                                >
                                  ✨ 自动·
                                  {act.difficulty_label ||
                                    (act.difficulty === 'simple'
                                      ? '简单'
                                      : act.difficulty === 'complex'
                                        ? '复杂'
                                        : '中等')}
                                </span>
                              ) : null}
                            </span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              直接进入子对话 <ArrowRight size={12} />
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Memory & Core Memory Action Chips */}
                {memoryActions.length > 0 && (
                  <div className="memory-chip-strip">
                    {memoryActions.map((act, idx) => (
                      <button key={idx} type="button" className="memory-action-pill" onClick={onOpenMemoryTab}>
                        <Database size={11} />
                        {act.type === 'upsert_category'
                          ? `已动态新建/更新分类：[${act.name || act.slug}]`
                          : act.type === 'memory_upsert'
                            ? `已写入共享记忆 [${act.category}]：${act.title}`
                            : act.type === 'core_memory_update'
                              ? `已更新 Core Memory <${act.block_key}>`
                              : `已重分类子对话：${act.title} → ${act.category}`}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {/* Live Streaming Assistant Bubbles (Supports Multiple Concurrent Main Runs!) */}
          {liveStreamList.map((st, idx) => {
            const runBrand = resolveModelBrand(st.provider || thread.provider, st.model || thread.model);
            const isMulti = liveStreamList.length > 1;
            return (
              <div key={st.runId} className={`msg-entry ${isMulti ? 'is-concurrent-stream' : ''}`}>
                <div className="msg-assistant-header" style={{ justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0, flexWrap: 'wrap' }}>
                    <StatusLoadingSpinner size={15} />
                    <ThinkingSpark brand={runBrand} streaming />
                    <span style={{ fontWeight: 650, color: 'var(--primary)' }}>
                      {isMulti ? `并发任务 #${idx + 1} · ` : ''}
                      {st.model || thread.model} 正在实时推演…
                    </span>
                    {st.stage && <span className="mini-chip is-running">{st.stage}</span>}
                  </div>
                  <button
                    type="button"
                    className="prism-btn is-danger"
                    style={{ height: 22, padding: '0 8px', fontSize: 10.5, borderRadius: 999 }}
                    onClick={() => onStop(st.runId === thread.id ? undefined : st.runId)}
                    title="单独中止这一路推演"
                  >
                    <Square size={9} fill="currentColor" /> 中止
                  </button>
                </div>
                {st.promptPreview && (
                  <div className="concurrent-bubble-prompt" title={st.promptPreview}>
                    对应指令：{st.promptPreview}
                  </div>
                )}
                {st.thinkingText && (
                  <div className="thinking-box is-unfolding" data-ag-cs-thought-streaming="1">
                    {st.thinkingText}
                  </div>
                )}
                <div className="msg-prose">
                  {st.visibleText ? (
                    <>
                      <MarkdownView content={st.visibleText} />
                      <span className="ink-cursor" aria-hidden="true" />
                    </>
                  ) : (
                    <span style={{ color: 'var(--fg-muted)' }}>
                      正在装载 Letta Core Memory + 共享记忆索引 + LCM DAG 前沿摘要…
                      <span className="ink-cursor" aria-hidden="true" />
                    </span>
                  )}
                </div>
              </div>
            );
          })}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* 1:1 Floating Scroll-to-Bottom Glass Pill (`style.css:816`) */}
      {showScrollBottom && (
        <button
          type="button"
          className="agy-scroll-bottom"
          onClick={() => {
            bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
            setShowScrollBottom(false);
          }}
        >
          <ArrowDown size={13} />
          回到底部
        </button>
      )}

      {/* Floating Crystal Composer (Always Non-Blocking!) */}
      <div className="composer-dock">
        {messages.length <= 2 && (
          <div className="starter-chips">
            {(thread.kind === 'main' ? STARTER_PROMPTS_MAIN : STARTER_PROMPTS_SUB).map((s) => (
              <button key={s} type="button" className="starter-chip" onClick={() => setDraft(s)}>
                ✦ {s}
              </button>
            ))}
          </div>
        )}

        {/* Active Concurrent Runs & Pending Queue Strip */}
        {(liveStreamList.length > 0 || queuedItems.length > 0) && (
          <div className="concurrent-run-strip" aria-label="并发任务与待执行队列">
            {liveStreamList.map((st, idx) => (
              <span key={st.runId} className="concurrent-run-pill is-running">
                <StatusLoadingSpinner size={10} />
                <span className="concurrent-run-idx">#{idx + 1}</span>
                <span className="concurrent-run-label" title={st.promptPreview || st.model || '推演中'}>
                  {st.promptPreview || st.model || '实时推演中'}
                </span>
                <span className="concurrent-run-meta mono">
                  {st.visibleText ? `${st.visibleText.length}字` : st.stage || '运行'}
                </span>
                <button
                  type="button"
                  className="concurrent-run-btn is-danger"
                  onClick={() => onStop(st.runId === thread.id ? undefined : st.runId)}
                  title="单独中止本路任务"
                  aria-label={`中止任务 ${idx + 1}`}
                >
                  <X size={10.5} />
                </button>
              </span>
            ))}
            {queuedItems.map((q) => (
              <span key={q.queue_id} className="concurrent-run-pill is-queued">
                <span className="concurrent-run-idx">排队#{q.position}</span>
                <span className="concurrent-run-label" title={q.content}>
                  {q.prompt_preview}
                </span>
                {onPromoteQueueItem && (
                  <button
                    type="button"
                    className="concurrent-run-btn is-promote"
                    onClick={() => onPromoteQueueItem(q.queue_id)}
                    title={thread.kind === 'main' ? '立即并行启动' : '提前至下一位执行'}
                    aria-label="提前执行"
                  >
                    <Play size={9.5} />
                  </button>
                )}
                {onCancelQueueItem && (
                  <button
                    type="button"
                    className="concurrent-run-btn is-danger"
                    onClick={() => onCancelQueueItem(q.queue_id)}
                    title="从待执行队列移除"
                    aria-label="取消排队"
                  >
                    <X size={10.5} />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}

        <div
          ref={composerRef}
          className={`composer-shell ${isRunning ? 'prism-running-ring' : ''}`}
          style={{ position: 'relative' }}
        >
          <PrismRimCanvas mode={mode} accent={accent} enabled={prismRimEnabled} borderRadius={15} />

          <textarea
            ref={textareaRef}
            className="composer-textarea prism-scroll"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            placeholder={
              thread.kind === 'main'
                ? isRunning
                  ? `主控正在并行执行 ${liveStreamList.length || 1} 路任务 — 无需等待，直接输入下一条任务立即并发下发…`
                  : '在永续主控输入任何目标、复合任务或记忆检索需求（支持无阻塞多任务并发 · Enter 发送 · Shift+Enter 换行）…'
                : isRunning
                  ? `子对话「${thread.title}」执行中 — 可直接输入后续指令自动串行排队，保护工作区文件安全…`
                  : `直接向子对话「${thread.title}」下达指令，结果将实时同步共享记忆…`
            }
          />
          <div className="composer-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
              {thread.kind === 'main' && onUpdateOrchestration ? (
                /* Silky 2-Level Orchestration Mode + Main & Sub-Agent Model Cascade Selector */
                <OrchestrationCascadePicker
                  providers={providerList}
                  mainProviderId={thread.provider}
                  mainModel={thread.model}
                  orchestration={orchestration}
                  defaultSubProvider={defaultSubProvider}
                  defaultSubModel={defaultSubModel}
                  mode={mode}
                  onChangeMainModel={handleModelChange}
                  onUpdateOrchestration={onUpdateOrchestration}
                />
              ) : (
                /* Sub-thread direct 3-Level Model & Reasoning Selector */
                <ModelCascadePicker
                  providers={providerList}
                  providerId={thread.provider}
                  model={thread.model}
                  mode={mode}
                  onChange={handleModelChange}
                />
              )}

              {/* Native Codex + Antigravity Skills Mount Cascade Button */}
              <button
                ref={skillBtnRef}
                type="button"
                className="prism-btn"
                style={{
                  height: 29,
                  borderRadius: 999,
                  padding: '0 10px',
                  fontSize: 11.5,
                  borderColor: mountedSkillIds.size > 0 ? 'var(--primary)' : undefined,
                  color: mountedSkillIds.size > 0 ? 'var(--primary)' : undefined,
                }}
                aria-haspopup="menu"
                aria-expanded={skillMenuOpen}
                onClick={() => setSkillMenuOpen((v) => !v)}
                title="挂载本机 Codex / Antigravity Skills 到当前对话"
              >
                <Wrench size={12} />
                <span>
                  {mountedSkillIds.size > 0
                    ? `Skills · 已挂 ${mountedSkillIds.size}`
                    : `Skills (${skillsCatalog?.enabled_count ?? 0})`}
                </span>
                <ChevronDown size={11.5} style={{ opacity: 0.65 }} />
              </button>
              <PrismCascadeMenu
                open={skillMenuOpen}
                onClose={() => setSkillMenuOpen(false)}
                anchorEl={skillBtnRef.current}
                preferredPlacement="top-start"
                minWidth={246}
                maxWidth={310}
                ariaLabel="挂载本机 Skills 二级菜单"
                items={skillCascadeItems}
              />

              {thread.kind === 'main' && nonBlockingMain && (
                <button
                  type="button"
                  className={`send-mode-pill ${effectiveSendMode === 'parallel' ? 'is-parallel' : 'is-queue'}`}
                  onClick={() => setSendMode((m) => (m === 'parallel' ? 'queue' : 'parallel'))}
                  title={
                    effectiveSendMode === 'parallel'
                      ? `并行发射模式（最多 ${maxMainConcurrency} 路并发，无需等待；点击切换为排队跟进）`
                      : '排队跟进模式（等待前序主控任务结束后按序执行；点击切换为并行发射）'
                  }
                >
                  <Zap size={10.5} />
                  <span>{effectiveSendMode === 'parallel' ? '并行发射' : '排队跟进'}</span>
                </button>
              )}

              {thread.kind === 'sub' && (
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 11.5,
                    color: 'var(--fg-muted)',
                    cursor: 'pointer',
                  }}
                >
                  <input type="checkbox" checked={autoFold} onChange={(e) => setAutoFold(e.target.checked)} />
                  完成后自动折叠回主控
                </label>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <span className="composer-bar-hint" style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
                {isRunning
                  ? thread.kind === 'main' && effectiveSendMode === 'parallel'
                    ? `${liveStreamList.length || 1}/${maxMainConcurrency} 并发 · 可继续发`
                    : '发送将自动排队'
                  : thread.kind === 'main'
                    ? '主控发送'
                    : '子任务发送'}
              </span>
              {isRunning && (
                <button
                  type="button"
                  className="prism-stop-orb is-compact"
                  onClick={() => onStop()}
                  title={liveStreamList.length > 1 ? '停止全部并发推演' : '停止当前推演'}
                  aria-label="停止当前推演"
                >
                  <Square size={10} fill="currentColor" />
                </button>
              )}
              <button
                ref={sendBtnRef}
                type="button"
                className="prism-send-orb"
                onClick={handleSubmit}
                disabled={!draft.trim()}
                title={
                  isRunning
                    ? thread.kind === 'main' && effectiveSendMode === 'parallel'
                      ? '无阻塞并行下发新任务 (Enter)'
                      : '加入待执行队列 (Enter)'
                    : thread.kind === 'main'
                      ? '主控发送 (Enter)'
                      : '下达子任务 (Enter)'
                }
                aria-label="发送消息"
              >
                <AnimArrowUpLaunchIcon size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 1:1 Curated 3-Level Right-Click Context Menu on Messages */}
      <PrismCascadeMenu
        open={Boolean(msgCtx)}
        onClose={() => setMsgCtx(null)}
        anchorPoint={msgCtx?.point}
        variant="context"
        minWidth={228}
        ariaLabel="消息三级快捷操作菜单"
        header={
          msgCtx ? (
            <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span>消息 #{msgCtx.msg.seq} · 快捷操作</span>
              <span className="mini-chip">右键菜单</span>
            </span>
          ) : undefined
        }
        items={msgCtxItems}
      />

      {/* P1-B: Isolated Git Worktree Live Diff & Merge/Discard Dialog */}
      <dialog
        ref={diffDlgRef}
        className="prism-dialog yolo-reader-dialog"
        aria-label="Worktree Git Diff 审阅与安全合并"
        onClose={() => setDiffModalOpen(false)}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <div className="dialog-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <GitBranch size={15} color="var(--primary)" />
            <h1 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Worktree 分支改动审阅 · {thread.worktree_branch || thread.title}
            </h1>
          </div>
          <button
            type="button"
            className="prism-btn is-icon is-ghost"
            onClick={() => setDiffModalOpen(false)}
          >
            <X size={16} />
          </button>
        </div>
        <div className="dialog-body prism-scroll" style={{ maxHeight: '72vh', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {loadingDiff ? (
            <div style={{ fontSize: 12.5, color: 'var(--primary)' }}>正在读取 Worktree Git Diff…</div>
          ) : !liveDiff || !liveDiff.has_changes ? (
            <div className="empty-state">当前 Worktree 分支暂无相对主分支的代码改动。</div>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <span className="mini-chip mono">{liveDiff.worktree_path || thread.worktree_path}</span>
                <span className="yolo-diff-stats mono">
                  <span className="is-add">+{liveDiff.total_insertions || 0}</span>
                  <span className="is-del">-{liveDiff.total_deletions || 0}</span>
                  <span>· {liveDiff.changed_files?.length || 0} 文件变更</span>
                </span>
              </div>
              {liveDiff.changed_files && liveDiff.changed_files.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {liveDiff.changed_files.map((f) => (
                    <span key={f.path} className="mini-chip mono" style={{ fontSize: 10.5 }}>
                      {f.path} (+{f.insertions}/-{f.deletions})
                    </span>
                  ))}
                </div>
              )}
              {liveDiff.diff_excerpt && (
                <pre className="yolo-diff-pre prism-scroll" style={{ maxHeight: '46vh' }}>
                  {liveDiff.diff_excerpt.split('\n').map((line, li) => (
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
            </>
          )}
        </div>
        <div className="dialog-foot">
          <button type="button" className="prism-btn" onClick={() => setDiffModalOpen(false)}>
            关闭
          </button>
          {onDiscardWorktree && thread.worktree_branch && (
            <button
              type="button"
              className="prism-btn is-danger"
              disabled={busyWorktreeAction}
              onClick={async () => {
                setBusyWorktreeAction(true);
                try {
                  await onDiscardWorktree();
                  setDiffModalOpen(false);
                } finally {
                  setBusyWorktreeAction(false);
                }
              }}
            >
              丢弃并清理分支
            </button>
          )}
          {onMergeWorktree && thread.worktree_branch && liveDiff?.has_changes && (
            <button
              type="button"
              className="prism-btn is-primary"
              disabled={busyWorktreeAction}
              onClick={async () => {
                setBusyWorktreeAction(true);
                try {
                  await onMergeWorktree();
                  setDiffModalOpen(false);
                } finally {
                  setBusyWorktreeAction(false);
                }
              }}
            >
              <GitMerge size={13} />
              {busyWorktreeAction ? '合并中…' : '安全合并回主分支'}
            </button>
          )}
        </div>
      </dialog>
    </section>
  );
};
