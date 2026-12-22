import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Gauge,
  History,
  Layers,
  ListChecks,
  MessageSquareQuote,
  Network,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  triggerAnimatedIcon,
  triggerCausticSweep,
  triggerFiberOrbit,
  triggerSendLaunch,
  triggerSonarPulse,
} from '../motion/springEngine';
import type {
  AppSettings,
  CategoryItem,
  ContextMetrics,
  MessageItem,
  ProvidersStatus,
  QueuedTurnItem,
  QuotaChannelSummary,
  QuotaStatus,
  ResolveClarificationInput,
  SkillsCatalog,
  StreamOverlayState,
  ThreadItem,
} from '../types';
import { ClarificationCard } from './ClarificationCard';
import { GeminiGalaxyCanvas } from './GeminiGalaxyCanvas';
import { LivingContextVial } from './LivingContextVial';
import { MarkdownView } from './MarkdownView';
import { ModelCascadePicker } from './ModelCascadePicker';
import { OrchestrationCascadePicker, type OrchestrationPatch } from './OrchestrationCascadePicker';
import { PrismCascadeMenu, type CascadeMenuItem } from './PrismCascadeMenu';
import {
  AnimArrowUpLaunchIcon,
  AnimLayersIcon,
  ModelGlyphCrystal,
  StatusLoadingSpinner,
  ThinkingSpark,
  resolveEffortTier,
  resolveModelBrand,
} from './PrismIcons';
import { PrismRimCanvas } from './PrismRimCanvas';

interface YoloCoreStageProps {
  thread: ThreadItem;
  threads: ThreadItem[];
  messages: MessageItem[];
  categories: CategoryItem[];
  providers: ProvidersStatus | null;
  skillsCatalog?: SkillsCatalog | null;
  quota: QuotaStatus | null;
  contextMetrics: ContextMetrics | null;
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
  activeRuns: Set<string>;
  mode: 'light' | 'dark';
  palette: 'obsidian' | 'warm';
  accent: string;
  prismRimEnabled: boolean;
  animationsPaused: boolean;
  showThinkingRibbon: boolean;
  artifactCount: number;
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
  onSelectThread: (threadId: string) => void;
  onCompactThread: () => void;
  onRefreshQuota: () => Promise<void>;
  onOpenSkillsTab: () => void;
  onFocusLatestArtifact: () => void;
  onResolveClarification?: (payload: ResolveClarificationInput) => Promise<void>;
}

const YOLO_QUICK_PROMPTS = [
  '新增一个6自由度机械臂开发任务，拆分URDF构建、运动学求解与可视化仿真',
  '总结当前工作台全部进展，并把关键决策沉淀为共享记忆',
  '设计一套高帧率桌面端微交互规范，完整报告输出到右侧',
];

function extractShortBrief(msg: MessageItem | null): string {
  if (!msg) return '';
  if (msg.meta?.yolo_brief) {
    const yb = String(msg.meta.yolo_brief).replace(/\s+/g, ' ').trim();
    if (yb) return yb.length > 72 ? `${yb.slice(0, 71)}…` : yb;
  }
  const plain = msg.content
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^#+\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (msg.role === 'fold') {
    const title = msg.meta?.from_thread_title || '子任务';
    if (msg.meta?.error || /(?:无法实现|无法完成|暂无法|权限受限|执行失败|失败)/i.test(plain)) {
      const m = plain.match(/(?:无法实现|无法完成|暂无法|权限受限|执行失败|受限|超时|网络异常)[^。！？.\n]{0,20}/);
      return `「${title}」遇到问题：${m ? m[0].trim() : '执行受阻'}。`;
    }
    const media = msg.meta?.deliverable?.media || msg.meta?.media || [];
    const gifCount = media.filter((x) => x.kind === 'gif').length;
    if (gifCount > 0) return `「${title}」已完成，${gifCount} 款动图与预览已送达右侧「最终产出」。`;
    if (media.length > 0) return `「${title}」已完成，可视化结果已送达右侧「最终产出」。`;
    return `「${title}」已完成，结果已送达右侧「最终产出」。`;
  }

  const dispatched = (msg.meta?.actions || []).filter((a) => a.type === 'dispatch_subtask' && a.title);
  if (dispatched.length > 0) {
    const names = dispatched
      .slice(0, 2)
      .map((a) => `「${a.title}」`)
      .join('、');
    const tail = dispatched.length > 2 ? ` 等 ${dispatched.length} 项子任务` : '';
    return `已派发 ${names}${tail} 并行执行，完成后自动汇报。`;
  }

  if (!plain) return '';
  const firstSentence = plain.split(/(?<=[。！？.!?])\s*/).filter(Boolean)[0] || plain;
  return firstSentence.length > 56 ? `${firstSentence.slice(0, 55)}…` : firstSentence;
}

const CHANNEL_RING_COLORS: Record<
  string,
  { outerStart: string; outerEnd: string; innerStart: string; innerEnd: string; glow: string }
> = {
  agy_gemini: {
    outerStart: '#38BDF8',
    outerEnd: '#3B82F6',
    innerStart: '#A78BFA',
    innerEnd: '#6366F1',
    glow: 'rgba(56, 189, 248, 0.36)',
  },
  agy_claude_gpt: {
    outerStart: '#C084FC',
    outerEnd: '#9333EA',
    innerStart: '#60A5FA',
    innerEnd: '#4F46E5',
    glow: 'rgba(192, 132, 252, 0.34)',
  },
  codex: {
    outerStart: '#34D399',
    outerEnd: '#059669',
    innerStart: '#2DD4BF',
    innerEnd: '#0891B2',
    glow: 'rgba(52, 211, 153, 0.36)',
  },
};

function resolveRingTone(pct: number, start: string, end: string): [string, string] {
  if (pct <= 10) return ['#F87171', '#DC2626'];
  if (pct <= 22) return ['#FBBF24', '#D97706'];
  return [start, end];
}

const QuotaRingGauge: React.FC<{ channel: QuotaChannelSummary }> = ({ channel }) => {
  const palette = CHANNEL_RING_COLORS[channel.id] || CHANNEL_RING_COLORS.agy_gemini;
  const has5h = channel.five_hour != null;
  const hasWk = channel.weekly != null;
  const dual = has5h && hasWk;

  const pct5h = channel.five_hour?.pct ?? 0;
  const pctWk = channel.weekly?.pct ?? 0;
  const primaryPct = has5h ? pct5h : pctWk;

  const outerR = dual ? 18.6 : 17.6;
  const innerR = 13.0;
  const outerC = 2 * Math.PI * outerR;
  const innerC = 2 * Math.PI * innerR;
  const outerDash = outerC * (1 - Math.max(0, Math.min(100, has5h ? pct5h : pctWk)) / 100);
  const innerDash = innerC * (1 - Math.max(0, Math.min(100, pctWk)) / 100);

  const [oStart, oEnd] = resolveRingTone(has5h ? pct5h : pctWk, palette.outerStart, palette.outerEnd);
  const [iStart, iEnd] = resolveRingTone(pctWk, palette.innerStart, palette.innerEnd);
  const gradOuterId = `qr-o-${channel.id}`;
  const gradInnerId = `qr-i-${channel.id}`;

  const tipParts = [`${channel.sublabel} (${channel.label})`];
  if (channel.five_hour) {
    tipParts.push(
      `5小时剩余：${channel.five_hour.text}${channel.five_hour.reset_at ? `（重置 ${channel.five_hour.reset_at}）` : ''}`
    );
  }
  if (channel.weekly) {
    tipParts.push(
      `周额度剩余：${channel.weekly.text}${channel.weekly.reset_at ? `（重置 ${channel.weekly.reset_at}）` : ''}`
    );
  }

  return (
    <div className="quota-ring-item" title={tipParts.join('\n')}>
      <div className="quota-ring-svg-wrap" style={{ '--ring-glow': palette.glow } as React.CSSProperties}>
        <svg viewBox="0 0 46 46" className="quota-ring-svg" aria-hidden="true">
          <defs>
            <linearGradient id={gradOuterId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={oStart} />
              <stop offset="100%" stopColor={oEnd} />
            </linearGradient>
            <linearGradient id={gradInnerId} x1="100%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor={iStart} />
              <stop offset="100%" stopColor={iEnd} />
            </linearGradient>
          </defs>
          {/* Outer track + active arc (5h when dual, or single window) */}
          <circle
            cx="23"
            cy="23"
            r={outerR}
            fill="none"
            className="quota-ring-track"
            strokeWidth={dual ? 3.3 : 3.8}
          />
          <circle
            cx="23"
            cy="23"
            r={outerR}
            fill="none"
            stroke={`url(#${gradOuterId})`}
            strokeWidth={dual ? 3.3 : 3.8}
            strokeLinecap="round"
            strokeDasharray={outerC}
            strokeDashoffset={outerDash}
            transform="rotate(-90 23 23)"
            className="quota-ring-arc"
          />
          {/* Inner concentric track + active arc (Weekly when both 5h & Weekly exist) */}
          {dual && (
            <>
              <circle
                cx="23"
                cy="23"
                r={innerR}
                fill="none"
                className="quota-ring-track is-inner"
                strokeWidth={2.6}
              />
              <circle
                cx="23"
                cy="23"
                r={innerR}
                fill="none"
                stroke={`url(#${gradInnerId})`}
                strokeWidth={2.6}
                strokeLinecap="round"
                strokeDasharray={innerC}
                strokeDashoffset={innerDash}
                transform="rotate(-90 23 23)"
                className="quota-ring-arc"
              />
            </>
          )}
        </svg>
        <span className="quota-ring-center mono">
          {Math.round(primaryPct)}
          <small>%</small>
        </span>
      </div>
      <div className="quota-ring-meta">
        <span className="quota-ring-name">{channel.short_label}</span>
        <div className="quota-ring-windows mono">
          {has5h && (
            <span className="quota-win-row">
              <i className="quota-win-dot" style={{ background: oStart }} />
              <span>5h</span>
              <strong>{channel.five_hour!.text}</strong>
            </span>
          )}
          {hasWk && (
            <span className="quota-win-row">
              <i className="quota-win-dot" style={{ background: dual ? iStart : oStart }} />
              <span>周</span>
              <strong>{channel.weekly!.text}</strong>
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

export const YoloCoreStage: React.FC<YoloCoreStageProps> = ({
  thread,
  threads,
  messages,
  categories,
  providers,
  skillsCatalog,
  quota,
  contextMetrics,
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
  activeRuns,
  mode,
  palette,
  accent,
  prismRimEnabled,
  animationsPaused,
  showThinkingRibbon,
  artifactCount,
  onSendMessage,
  onStop,
  onCancelQueueItem,
  onPromoteQueueItem,
  onUpdateThread,
  onSelectThread,
  onCompactThread,
  onRefreshQuota,
  onOpenSkillsTab,
  onFocusLatestArtifact,
  onResolveClarification,
}) => {
  const [draft, setDraft] = useState('');
  const [sendMode, setSendMode] = useState<'parallel' | 'queue'>(nonBlockingMain ? 'parallel' : 'queue');
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const [vialPulseSeq, setVialPulseSeq] = useState(0);
  const [refreshingQuota, setRefreshingQuota] = useState(false);
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);
  const [showPromptPopover, setShowPromptPopover] = useState(false);
  const [showFullThinking, setShowFullThinking] = useState(false);
  const [shockwaveSeq, setShockwaveSeq] = useState(0);

  const stageRef = useRef<HTMLElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const sendBtnRef = useRef<HTMLButtonElement>(null);
  const skillBtnRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const historyDlgRef = useRef<HTMLDialogElement>(null);
  const promptChipRef = useRef<HTMLDivElement>(null);
  const wasRunningRef = useRef(isRunning);

  const providerList = providers?.providers || [];
  const currentBrand = resolveModelBrand(thread.provider, thread.model);
  const currentTier = resolveEffortTier(thread.model);

  const runningSubThreads = useMemo(
    () => threads.filter((t) => t.kind === 'sub' && (activeRuns.has(t.id) || t.status === 'running')),
    [threads, activeRuns]
  );

  const recentSubThreads = useMemo(
    () => threads.filter((t) => t.kind === 'sub').slice(0, 5),
    [threads]
  );

  const catColorMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of categories) m.set(c.slug, c.color);
    return m;
  }, [categories]);

  const latestUserMsg = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'user') return messages[i];
    }
    return null;
  }, [messages]);

  const latestReplyMsg = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'assistant' || m.role === 'fold' || (m.role === 'system' && m.meta?.error)) {
        return m;
      }
    }
    return null;
  }, [messages]);

  const lastFoldIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (latestReplyMsg?.role === 'fold' && latestReplyMsg.id !== lastFoldIdRef.current) {
      const isInitial = lastFoldIdRef.current === null;
      lastFoldIdRef.current = latestReplyMsg.id;
      if (!isInitial) {
        triggerCausticSweep(composerRef.current);
        setVialPulseSeq((s) => s + 1);
        setShockwaveSeq((s) => s + 1);
      }
    }
  }, [latestReplyMsg?.id, latestReplyMsg?.role]);

  const liveStagePhase = useMemo<'idle' | 'thinking' | 'streaming' | 'collab'>(() => {
    if (isRunning) {
      if (streamState?.visibleText && streamState.visibleText.trim().length > 0) return 'streaming';
      return 'thinking';
    }
    if (runningSubThreads.length > 0) return 'collab';
    return 'idle';
  }, [isRunning, streamState?.visibleText, runningSubThreads.length]);

  // Close collapsed prompt popover on outside click or Escape
  useEffect(() => {
    if (!showPromptPopover) return;
    const onDown = (e: PointerEvent) => {
      if (!promptChipRef.current?.contains(e.target as Node)) {
        setShowPromptPopover(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowPromptPopover(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [showPromptPopover]);

  // Caustic sweep + galactic shockwave on turn completion
  useEffect(() => {
    if (wasRunningRef.current && !isRunning) {
      triggerCausticSweep(composerRef.current);
      setVialPulseSeq((s) => s + 1);
      setShockwaveSeq((s) => s + 1);
    }
    wasRunningRef.current = isRunning;
  }, [isRunning]);

  // Sync optional lossless history peek <dialog>
  useEffect(() => {
    const dlg = historyDlgRef.current;
    if (!dlg) return;
    if (showHistoryDrawer && !dlg.open) dlg.showModal();
    else if (!showHistoryDrawer && dlg.open) dlg.close();
  }, [showHistoryDrawer]);

  // Auto-grow minimal sleek composer textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = '34px';
    ta.style.height = `${Math.min(118, Math.max(34, ta.scrollHeight))}px`;
  }, [draft]);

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

  const skillCascadeItems = useMemo((): CascadeMenuItem[] => {
    const enabledSkills = (skillsCatalog?.skills || []).filter((s) => s.enabled);
    const groups = [
      { id: 'ysg-agy', label: 'Antigravity 自定义技能', color: '#2563EB', match: (s: (typeof enabledSkills)[number]) => s.sources.includes('antigravity') },
      { id: 'ysg-codex', label: 'Codex 技能库', color: '#059669', match: (s: (typeof enabledSkills)[number]) => s.sources.includes('codex') },
      { id: 'ysg-agents', label: 'Agents 通用技能', color: '#7C3AED', match: (s: (typeof enabledSkills)[number]) => s.sources.includes('agents') },
      {
        id: 'ysg-plug',
        label: '插件与内置技能',
        color: '#D97706',
        match: (s: (typeof enabledSkills)[number]) =>
          s.sources.includes('antigravity_plugin') || s.sources.includes('antigravity_builtin'),
      },
    ];
    const out: CascadeMenuItem[] = [
      { id: 'ysk-h', type: 'header', label: `挂载本机 Skills（${enabledSkills.length} 可用）` },
    ];
    for (const g of groups) {
      const list = enabledSkills.filter(g.match);
      if (list.length === 0) continue;
      out.push({
        id: g.id,
        label: g.label,
        swatch: g.color,
        badge: `${list.length}`,
        submenuWidth: 268,
        children: [
          { id: `${g.id}-h`, type: 'header', label: `${g.label}（点击切换挂载）` },
          ...list.map((sk) => ({
            id: `${g.id}-${sk.id}`,
            label: sk.name,
            sublabel: sk.description,
            selected: mountedSkillIds.has(sk.id),
            checked: mountedSkillIds.has(sk.id),
            keepOpenOnSelect: true,
            onSelect: () => toggleMountSkill(sk.id),
          })),
        ],
      });
    }
    out.push({ id: 'ysk-sep', type: 'separator' });
    out.push({
      id: 'ysk-open',
      label: '打开完整技能库预览 SKILL.md',
      icon: <Wrench size={13} />,
      onSelect: onOpenSkillsTab,
    });
    return out;
  }, [skillsCatalog, mountedSkillIds, toggleMountSkill, onOpenSkillsTab]);

  const effectiveSendMode: 'parallel' | 'queue' = nonBlockingMain ? sendMode : 'queue';

  const handleSubmit = () => {
    const text = draft.trim();
    if (!text) return;
    const btn = sendBtnRef.current;
    triggerSendLaunch(composerRef.current, btn);
    const arrowSvg = btn?.querySelector('[data-anim-icon="arrow-up-launch"]') || null;
    triggerAnimatedIcon(arrowSvg, 'launch');
    setShockwaveSeq((s) => s + 1);
    if (btn) {
      const r = btn.getBoundingClientRect();
      window.dispatchEvent(
        new CustomEvent('prism:liftoff-wave', {
          detail: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
        })
      );
    }
    setDraft('');
    onSendMessage(text, {
      provider: thread.provider,
      model: thread.model,
      orchestration_enabled: orchestration?.enabled !== false,
      sub_model_mode: orchestration?.subAgentModelMode === 'fixed' ? 'fixed' : 'auto_difficulty',
      sub_provider: orchestration?.subAgentProvider || defaultSubProvider || undefined,
      sub_model: orchestration?.subAgentModel || defaultSubModel || undefined,
      difficulty_preset: orchestration?.difficultyPreset || 'balanced',
      auto_fold: false,
      queue_mode: effectiveSendMode,
    });
  };

  const handleModelChange = (nextProv: string, nextModel: string) => {
    const nextBrand = resolveModelBrand(nextProv, nextModel);
    const camp = nextBrand === 'simulator' ? 'antigravity' : nextBrand;
    triggerFiberOrbit(composerRef.current, camp);
    setShockwaveSeq((s) => s + 1);
    onUpdateThread({ provider: nextProv, model: nextModel });
  };

  const fillPct = Math.max(6, Math.min(100, Math.round((contextMetrics?.fillRatio || 0.08) * 100)));
  const briefText = useMemo(() => {
    if (isRunning) {
      if (streamState?.visibleText) {
        const plain = streamState.visibleText
          .replace(/```[\s\S]*?```/g, '（正在生成代码产物 → 右侧栏）')
          .replace(/\s+/g, ' ')
          .trim();
        return plain.length > 96 ? `${plain.slice(0, 95)}…` : plain;
      }
      return streamState?.stage
        ? `双子星核心推演中：${streamState.stage}，完整结果实时流向右侧产出舱…`
        : '双子星核心正在装载共享记忆、动态分类索引与本机技能…';
    }
    if (latestReplyMsg) {
      return extractShortBrief(latestReplyMsg);
    }
    return 'Gemini 双子座星系主控就绪。说出目标，简短播报留在这里，完整成果与实时命令行流向右侧栏。';
  }, [isRunning, streamState?.visibleText, streamState?.stage, latestReplyMsg]);

  const liveThinkingSnippet = useMemo(() => {
    const raw = isRunning ? streamState?.thinkingText || '' : '';
    if (!raw) return '';
    return raw.replace(/\s+/g, ' ').slice(-120);
  }, [isRunning, streamState?.thinkingText]);

  const quotaChannels = useMemo<QuotaChannelSummary[]>(() => {
    if (quota?.channels && quota.channels.length > 0) {
      return quota.channels;
    }
    // Backwards-compatible fallback if older backend payload lacks `channels`
    const out: QuotaChannelSummary[] = [];
    const agyList = quota?.agy_quotas || [];
    const g5 = agyList.find((q) => /gemini/i.test(q.group) && /five hour/i.test(q.window));
    const gw = agyList.find((q) => /gemini/i.test(q.group) && /weekly/i.test(q.window));
    if (g5 || gw) {
      out.push({
        id: 'agy_gemini',
        provider: 'antigravity',
        label: 'AGY·Gemini',
        short_label: 'Gemini',
        sublabel: 'Antigravity',
        five_hour: g5 && g5.remaining_pct != null ? { pct: g5.remaining_pct, text: g5.remaining_text, reset_at: g5.reset_at } : null,
        weekly: gw && gw.remaining_pct != null ? { pct: gw.remaining_pct, text: gw.remaining_text, reset_at: gw.reset_at } : null,
      });
    }
    const c5 = agyList.find((q) => /claude|gpt/i.test(q.group) && /five hour/i.test(q.window));
    const cw = agyList.find((q) => /claude|gpt/i.test(q.group) && /weekly/i.test(q.window));
    if (c5 || cw) {
      out.push({
        id: 'agy_claude_gpt',
        provider: 'antigravity',
        label: 'AGY·Claude',
        short_label: 'Claude',
        sublabel: 'Antigravity Claude/GPT',
        five_hour: c5 && c5.remaining_pct != null ? { pct: c5.remaining_pct, text: c5.remaining_text, reset_at: c5.reset_at } : null,
        weekly: cw && cw.remaining_pct != null ? { pct: cw.remaining_pct, text: cw.remaining_text, reset_at: cw.reset_at } : null,
      });
    }
    const cxList = quota?.codex_quotas || [];
    const x5 = cxList.find((q) => /five hour|5h/i.test(q.window));
    const xw = cxList.find((q) => /weekly|7d/i.test(q.window));
    if (x5 || xw) {
      out.push({
        id: 'codex',
        provider: 'codex',
        label: 'Codex',
        short_label: 'Codex',
        sublabel: quota?.codex_plan ? `Codex ${quota.codex_plan}` : 'OpenAI Codex',
        five_hour: x5 && x5.remaining_pct != null ? { pct: x5.remaining_pct, text: x5.remaining_text, reset_at: x5.reset_at } : null,
        weekly: xw && xw.remaining_pct != null ? { pct: xw.remaining_pct, text: xw.remaining_text, reset_at: xw.reset_at } : null,
      });
    }
    return out;
  }, [quota]);

  const queueScrollRef = useRef<HTMLDivElement>(null);
  const totalQueueEntries = activeStreams.length + queuedItems.length + runningSubThreads.length;

  const phaseLabel =
    activeStreams.length > 1
      ? `${activeStreams.length} 路主控并发中`
      : liveStagePhase === 'streaming'
        ? '星尘产出 → 右侧舱'
        : liveStagePhase === 'thinking'
          ? '双星谐振推演中'
          : liveStagePhase === 'collab'
            ? `多代理星轨协同 (${runningSubThreads.length})`
            : '双子座待命 · Ready';

  return (
    <section
      ref={stageRef}
      className={`center-stage yolo-core-stage is-phase-${liveStagePhase}`}
      aria-label="YOLO 沉浸式双子座星系主控"
    >
      {/* Borderless Full-Stage WebGL2 Volumetric Gemini Twin-Star Galaxy */}
      <GeminiGalaxyCanvas
        phase={liveStagePhase}
        mode={mode}
        palette={palette}
        paused={animationsPaused}
        satellites={runningSubThreads.map((t) => ({
          id: t.id,
          title: t.title,
          color: catColorMap.get(t.category) || '#2563EB',
        }))}
        streamLen={(streamState?.visibleText?.length || 0) + (streamState?.thinkingText?.length || 0)}
        shockwaveSeq={shockwaveSeq}
        hostRef={stageRef}
      />

      {/* Floating Top Telemetry HUD + Collapsed Current-Prompt Micro-Bar */}
      <div className="yolo-top-stack">
        <div className="yolo-hud-bar">
          {/* HUD 1: Model & Engine State */}
          <div className="yolo-hud-card prism-rim-card">
            <div className="yolo-hud-row">
              <span className="yolo-hud-label">
                <Cpu size={11.5} color="var(--primary)" />
                主控引擎
              </span>
              <span className={`mini-chip ${isRunning ? 'is-running' : 'is-done'}`} style={{ fontSize: 10 }}>
                {isRunning ? <StatusLoadingSpinner size={10} /> : <span className="status-dot is-online" />}
                {phaseLabel}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 2 }}>
              <ModelGlyphCrystal brand={currentBrand} tier={currentTier} size={16} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {thread.model}
                </div>
                <div style={{ fontSize: 10.4, color: 'var(--fg-muted)' }}>
                  {thread.provider.toUpperCase()} · {mountedSkillIds.size > 0 ? `已挂 ${mountedSkillIds.size} Skill` : `${skillsCatalog?.enabled_count ?? 0} 技能就绪`}
                </div>
              </div>
            </div>
          </div>

          {/* HUD 2: Living Context Vial & LCM Compression */}
          <div className="yolo-hud-card prism-rim-card">
            <div className="yolo-hud-row">
              <span className="yolo-hud-label">
                <Layers size={11.5} color="var(--prism-iris)" />
                上下文 & LCM
              </span>
              <button
                type="button"
                className="prism-btn is-ghost"
                style={{ height: 19, padding: '0 6px', fontSize: 10 }}
                onClick={() => {
                  onCompactThread();
                  setVialPulseSeq((s) => s + 1);
                  triggerSonarPulse(stageRef.current);
                }}
                title="立即执行无损折叠"
              >
                <AnimLayersIcon size={10.5} /> 折叠
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
              <LivingContextVial fillPct={fillPct} mode={mode} pulseSeq={vialPulseSeq} size={20} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 650 }}>
                  <span className="mono">{((contextMetrics?.activeTokens || 0) / 1000).toFixed(1)}K / {((contextMetrics?.budgetTokens || 32000) / 1000).toFixed(0)}K</span>
                  <span style={{ color: 'var(--prism-emerald)' }}>
                    {contextMetrics && contextMetrics.compressionPct > 0 ? `-${contextMetrics.compressionPct}%` : `${fillPct}%`}
                  </span>
                </div>
                <div className="yolo-meter-track">
                  <div className="yolo-meter-fill" style={{ width: `${fillPct}%` }} />
                </div>
              </div>
            </div>
          </div>

          {/* HUD 3: Connected Providers Concentric Dual-Ring Quota (Antigravity + Codex · 5h & Weekly) */}
          <div className="yolo-hud-card yolo-quota-hud-card prism-rim-card">
            <div className="yolo-hud-row">
              <span className="yolo-hud-label">
                <Gauge size={11.5} color="var(--prism-amber)" />
                实时额度 · 5h/周
              </span>
              <button
                type="button"
                className="prism-btn is-ghost"
                style={{ height: 19, padding: '0 6px', fontSize: 10 }}
                disabled={refreshingQuota}
                onClick={async () => {
                  setRefreshingQuota(true);
                  try {
                    await onRefreshQuota();
                  } finally {
                    setRefreshingQuota(false);
                  }
                }}
                title="同时刷新 Antigravity (agy) 与 Codex (5h + 周) 真实额度"
              >
                <RefreshCw size={10} className={refreshingQuota ? 'is-spinning' : ''} />
                {refreshingQuota ? '刷新中' : '刷新'}
              </button>
            </div>
            {quotaChannels.length > 0 ? (
              <div className="quota-rings-deck">
                {quotaChannels.map((ch) => (
                  <QuotaRingGauge key={ch.id} channel={ch} />
                ))}
              </div>
            ) : (
              <div style={{ fontSize: 11, color: 'var(--fg-muted)', padding: '6px 0' }}>
                正在同步 Antigravity / Codex 实时额度…
              </div>
            )}
          </div>

          {/* HUD 4 (Full-Width Row inside Top Card Bar): Horizontal Scrollable Concurrent Task Queue */}
          {totalQueueEntries > 0 && (
            <div className="yolo-hud-card yolo-queue-hud-card prism-rim-card" aria-label="顶部并发任务滚动队列">
              <div className="yolo-queue-bar-left">
                <span className="yolo-hud-label" style={{ gap: 5 }}>
                  <ListChecks size={12} color="var(--primary)" />
                  <span>任务队列</span>
                </span>
                <span className="mini-chip is-running mono" style={{ fontSize: 9.8, height: 18, padding: '0 6px' }}>
                  {activeStreams.length + runningSubThreads.length} 运行
                  {queuedItems.length > 0 ? ` · ${queuedItems.length} 排队` : ''}
                </span>
              </div>

              <div
                ref={queueScrollRef}
                className="yolo-queue-scroll-track"
                onWheel={(e) => {
                  const el = queueScrollRef.current;
                  if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
                  if (el.scrollWidth > el.clientWidth) {
                    e.preventDefault();
                    el.scrollLeft += e.deltaY;
                  }
                }}
                title="支持鼠标滚轮左右滚动查看全部并行与排队任务"
              >
                {activeStreams.map((st, idx) => (
                  <span key={st.runId} className="concurrent-run-pill is-running is-top-item">
                    <StatusLoadingSpinner size={10} />
                    <span className="concurrent-run-idx">#{idx + 1}</span>
                    <span className="concurrent-run-label" title={st.promptPreview || st.model || '主控并行推演中'}>
                      {st.promptPreview || st.model || '主控并行推演中'}
                    </span>
                    <span className="concurrent-run-meta mono">
                      {st.visibleText ? `${st.visibleText.length}字` : st.stage || '运行'}
                    </span>
                    <button
                      type="button"
                      className="concurrent-run-btn is-danger"
                      onClick={() => onStop(st.runId)}
                      title="单独中止这一路主控并发任务"
                      aria-label={`中止并发任务 ${idx + 1}`}
                    >
                      <X size={10.5} />
                    </button>
                  </span>
                ))}

                {queuedItems.map((q) => (
                  <span key={q.queue_id} className="concurrent-run-pill is-queued is-top-item">
                    <span className="concurrent-run-idx">排队#{q.position}</span>
                    <span className="concurrent-run-label" title={q.content}>
                      {q.prompt_preview}
                    </span>
                    {onPromoteQueueItem && (
                      <button
                        type="button"
                        className="concurrent-run-btn is-promote"
                        onClick={() => onPromoteQueueItem(q.queue_id)}
                        title="立即并行启动该排队任务"
                        aria-label="立即并行启动"
                      >
                        <Play size={9.5} />
                      </button>
                    )}
                    {onCancelQueueItem && (
                      <button
                        type="button"
                        className="concurrent-run-btn is-danger"
                        onClick={() => onCancelQueueItem(q.queue_id)}
                        title="从队列移除"
                        aria-label="取消排队任务"
                      >
                        <X size={10.5} />
                      </button>
                    )}
                  </span>
                ))}

                {runningSubThreads.map((st) => (
                  <button
                    key={`qsub-${st.id}`}
                    type="button"
                    className="concurrent-run-pill is-sub-live is-top-item"
                    onClick={() => onSelectThread(st.id)}
                    title={`点击进入子对话「${st.title}」查看实时进度`}
                  >
                    <StatusLoadingSpinner size={10} subagent />
                    <span className="concurrent-run-idx" style={{ color: 'var(--prism-iris)' }}>子代理</span>
                    <span className="concurrent-run-label">{st.title}</span>
                    <ArrowRight size={10} style={{ opacity: 0.65, flexShrink: 0 }} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Ultra-Slim Top Utility Strip: Collapsed Current Prompt + Lossless History Peek */}
        <div className="yolo-top-microbar">
          <div className="yolo-galaxy-badge">
            <Sparkles size={11} color="var(--primary)" />
            <span>GEMINI BINARY GALAXY</span>
          </div>

          {latestUserMsg && (
            <div ref={promptChipRef} className="yolo-top-prompt-wrap">
              <button
                type="button"
                className={`yolo-top-prompt-pill ${showPromptPopover ? 'is-open' : ''}`}
                aria-expanded={showPromptPopover}
                onClick={() => setShowPromptPopover((v) => !v)}
                title="点击展开或收起当前指令全文"
              >
                <MessageSquareQuote size={11.5} color="var(--primary)" />
                <span className="yolo-top-prompt-tag">当下指令</span>
                <span className="yolo-top-prompt-preview">{latestUserMsg.content}</span>
                <ChevronDown size={11.5} className="yolo-top-prompt-chev" />
              </button>

              {showPromptPopover && (
                <div className="yolo-prompt-popover prism-scroll" role="region" aria-label="当下指令全文">
                  <div className="yolo-prompt-popover-head">
                    <span>当下指令 · #{latestUserMsg.seq}</span>
                    <button
                      type="button"
                      className="prism-btn is-icon is-ghost"
                      style={{ width: 20, height: 20 }}
                      onClick={() => setShowPromptPopover(false)}
                      aria-label="收起指令"
                    >
                      <X size={12} />
                    </button>
                  </div>
                  <div className="yolo-prompt-popover-body">{latestUserMsg.content}</div>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="yolo-history-peek-btn"
            onClick={() => setShowHistoryDrawer(true)}
            title="YOLO 模式隐藏历史流，点击可随时只读回看 SQLite 不可变原文库"
          >
            <History size={11.5} />
            原文库 ({messages.length})
          </button>
        </div>
      </div>

      {/* Wide Open Borderless Galaxy Space (lets Gemini Twin-Star Galaxy breathe freely!) */}
      <div className="yolo-galaxy-spacer" />

      {/* Bottom Floating Minimal Reply Veil + Composer */}
      <div className="yolo-bottom-stack">
        {/* Live Thinking Whisper Ribbon */}
        {showThinkingRibbon && liveThinkingSnippet && (
          <button
            type="button"
            className="yolo-thinking-ribbon"
            onClick={() => setShowFullThinking((v) => !v)}
            title="点击展开/收起完整思考链"
          >
            <ThinkingSpark brand={currentBrand} streaming />
            <span className="yolo-thinking-ribbon-text">{liveThinkingSnippet}</span>
          </button>
        )}
        {showFullThinking && streamState?.thinkingText && (
          <div className="yolo-thinking-drawer prism-scroll">
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, fontWeight: 650, fontSize: 11 }}>
              <span>实时思维链</span>
              <button type="button" className="prism-btn is-ghost" style={{ height: 20, fontSize: 10.5 }} onClick={() => setShowFullThinking(false)}>
                收起
              </button>
            </div>
            {streamState.thinkingText}
          </div>
        )}

        {/* Featherweight Borderless-Feel Ultra-Brief Reply Spotlight (Auto-surfaces Sub-Thread Completion Reports!) */}
        <div
          className={`yolo-brief-spotlight ${isRunning ? 'is-streaming' : ''} ${
            !isRunning && latestReplyMsg?.role === 'fold' ? 'is-fold-report' : ''
          }`}
        >
          {!isRunning && latestReplyMsg?.role === 'fold' && (
            <div className="yolo-fold-report-bar">
              <span className={`yolo-fold-badge ${latestReplyMsg.meta?.error ? 'is-error' : ''}`}>
                <CheckCircle2 size={11.5} />
                {latestReplyMsg.meta?.error ? '子对话执行中断汇报' : '子对话完成汇报'}
                {latestReplyMsg.meta?.from_category_name ? ` · ${latestReplyMsg.meta.from_category_name}` : ''}
              </span>
              {latestReplyMsg.meta?.from_thread_id && (
                <button
                  type="button"
                  className="yolo-pill-link"
                  style={{ height: 21, padding: '0 8px', fontSize: 10.5 }}
                  onClick={() => onSelectThread(latestReplyMsg.meta!.from_thread_id!)}
                >
                  进入「{(latestReplyMsg.meta.from_thread_title || '子对话').slice(0, 14)}」
                  <ArrowRight size={10.5} />
                </button>
              )}
            </div>
          )}

          <div key={latestReplyMsg?.id || 'live'} className="yolo-brief-text">
            {isRunning && <ThinkingSpark brand={currentBrand} streaming />}
            <span>{briefText}</span>
            {isRunning && <span className="ink-cursor" aria-hidden="true" />}
          </div>

          {!isRunning && latestReplyMsg?.meta?.clarification && onResolveClarification && (
            <ClarificationCard
              messageId={latestReplyMsg.id}
              clarification={latestReplyMsg.meta.clarification}
              variant="compact"
              disabled={isRunning}
              onResolve={onResolveClarification}
              onSelectThread={onSelectThread}
            />
          )}

          {(artifactCount > 0 || recentSubThreads.length > 0) && (
            <div className="yolo-brief-actions">
              {artifactCount > 0 && (
                <button
                  type="button"
                  className="yolo-pill-link"
                  onClick={onFocusLatestArtifact}
                >
                  <Sparkles size={11} color="var(--primary)" />
                  右侧产出舱 · {artifactCount} 卡片
                  <ArrowRight size={11} />
                </button>
              )}
              {recentSubThreads.length > 0 && (
                <div className="yolo-sat-strip">
                  <Network size={11} color="var(--prism-iris)" />
                  {recentSubThreads.map((st) => {
                    const subRun = activeRuns.has(st.id) || st.status === 'running';
                    return (
                      <button
                        key={st.id}
                        type="button"
                        className={`yolo-sat-chip ${subRun ? 'is-running' : ''}`}
                        onClick={() => onSelectThread(st.id)}
                        title={`点击进入子对话「${st.title}」查看完整结果与过程`}
                      >
                        {subRun ? (
                          <StatusLoadingSpinner size={10} subagent />
                        ) : (
                          <span className="cat-dot" style={{ background: catColorMap.get(st.category) || 'var(--primary)' }} />
                        )}
                        <span>{st.title.slice(0, 14)}{st.title.length > 14 ? '…' : ''}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sleek Floating Minimal Composer (Always Non-Blocking! Queue moved cleanly to Top HUD Bar) */}
        <div className="composer-dock yolo-composer-dock">
          {!latestUserMsg && (
            <div className="starter-chips">
              {YOLO_QUICK_PROMPTS.map((s) => (
                <button key={s} type="button" className="starter-chip" onClick={() => setDraft(s)}>
                  ✦ {s}
                </button>
              ))}
            </div>
          )}

          <div
            ref={composerRef}
            className={`composer-shell yolo-composer-shell ${isRunning ? 'prism-running-ring' : ''}`}
            style={{ position: 'relative' }}
          >
            <PrismRimCanvas mode={mode} accent={accent} enabled={prismRimEnabled} borderRadius={16} />

            <textarea
              ref={textareaRef}
              className="composer-textarea yolo-composer-textarea prism-scroll"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              placeholder={
                isRunning
                  ? `主控正在处理 ${activeStreams.length || 1} 路任务 — 无阻塞模式已开启，可直接继续下发下一条指令…`
                  : '向双子座永续主控下达目标（无阻塞多任务并发 · 产物自动路由右侧舱）…'
              }
            />

            <div className="composer-bar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                {onUpdateOrchestration ? (
                  <OrchestrationCascadePicker
                    providers={providerList}
                    mainProviderId={thread.provider}
                    mainModel={thread.model}
                    orchestration={orchestration}
                    defaultSubProvider={defaultSubProvider}
                    defaultSubModel={defaultSubModel}
                    mode={mode}
                    compact
                    onChangeMainModel={handleModelChange}
                    onUpdateOrchestration={onUpdateOrchestration}
                  />
                ) : (
                  <ModelCascadePicker
                    providers={providerList}
                    providerId={thread.provider}
                    model={thread.model}
                    mode={mode}
                    onChange={handleModelChange}
                  />
                )}

                <button
                  ref={skillBtnRef}
                  type="button"
                  className="prism-btn"
                  style={{
                    height: 28,
                    borderRadius: 999,
                    padding: '0 10px',
                    fontSize: 11.4,
                    borderColor: mountedSkillIds.size > 0 ? 'var(--primary)' : undefined,
                    color: mountedSkillIds.size > 0 ? 'var(--primary)' : undefined,
                  }}
                  aria-haspopup="menu"
                  aria-expanded={skillMenuOpen}
                  onClick={() => setSkillMenuOpen((v) => !v)}
                >
                  <Wrench size={11.5} />
                  <span>
                    {mountedSkillIds.size > 0
                      ? `Skills · 已挂 ${mountedSkillIds.size}`
                      : `Skills (${skillsCatalog?.enabled_count ?? 0})`}
                  </span>
                  <ChevronDown size={11} style={{ opacity: 0.65 }} />
                </button>
                <PrismCascadeMenu
                  open={skillMenuOpen}
                  onClose={() => setSkillMenuOpen(false)}
                  anchorEl={skillBtnRef.current}
                  preferredPlacement="top-start"
                  minWidth={246}
                  maxWidth={310}
                  ariaLabel="YOLO 主控挂载本机 Skills"
                  items={skillCascadeItems}
                />

                {nonBlockingMain && (
                  <button
                    type="button"
                    className={`send-mode-pill ${effectiveSendMode === 'parallel' ? 'is-parallel' : 'is-queue'}`}
                    onClick={() => setSendMode((m) => (m === 'parallel' ? 'queue' : 'parallel'))}
                    title={
                      effectiveSendMode === 'parallel'
                        ? `当前为「并行发射」：无需等待，最多 ${maxMainConcurrency} 路同时执行（点击切换为排队跟进）`
                        : '当前为「排队跟进」：等待当前主控任务完成后按序接续（点击切换为并行发射）'
                    }
                  >
                    <Zap size={10.5} />
                    <span>{effectiveSendMode === 'parallel' ? '并行发射' : '排队跟进'}</span>
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <span style={{ fontSize: 10.8, color: 'var(--fg-muted)' }}>
                  {isRunning
                    ? effectiveSendMode === 'parallel'
                      ? `${activeStreams.length || 1}/${maxMainConcurrency} 并发 · 可继续发`
                      : '将加入队尾'
                    : 'Enter 发射'}
                </span>
                {isRunning && (
                  <button
                    type="button"
                    className="prism-stop-orb is-compact"
                    onClick={() => onStop()}
                    title={activeStreams.length > 1 ? '中止全部主控并发任务' : '中止当前推演'}
                    aria-label="中止全部当前推演"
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
                      ? effectiveSendMode === 'parallel'
                        ? '无阻塞并行下发新任务 (Enter)'
                        : '将下一条指令加入排队队列 (Enter)'
                      : 'YOLO 主控发送 (Enter)'
                  }
                  aria-label="发送消息"
                >
                  <AnimArrowUpLaunchIcon size={15} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Optional On-Demand Lossless History Read-Only Drawer */}
      <dialog
        ref={historyDlgRef}
        className="prism-dialog"
        aria-label="永续主控无损原文回溯"
        onClose={() => setShowHistoryDrawer(false)}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <div className="dialog-head">
          <h1>永续主控无损历史记录（只读回溯 · 共 {messages.length} 条）</h1>
          <button type="button" className="prism-btn is-icon is-ghost" onClick={() => setShowHistoryDrawer(false)}>
            <X size={16} />
          </button>
        </div>
        <div className="dialog-body prism-scroll" style={{ maxHeight: '68vh' }}>
          {messages.map((m) => (
            <div
              key={m.id}
              style={{
                padding: '10px 12px',
                borderRadius: 11,
                border: '1px solid var(--border-1)',
                background: m.role === 'user' ? 'var(--bubble-bg)' : 'var(--tonal-1)',
              }}
            >
              <div style={{ fontSize: 11, color: 'var(--fg-muted)', marginBottom: 4, display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ fontWeight: 650 }}>
                  {m.role === 'user' ? '用户指令' : m.role === 'fold' ? '子对话折叠回报' : '主控回复'} · #{m.seq}
                </span>
                <span className="mono">{new Date(m.created_at).toLocaleTimeString()}</span>
              </div>
              <MarkdownView content={m.content} />
            </div>
          ))}
        </div>
      </dialog>
    </section>
  );
};
