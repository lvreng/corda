import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bot,
  Clock,
  Cpu,
  Database,
  GitBranch,
  History,
  LayoutGrid,
  Network,
  Play,
  Plus,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import type {
  CategoryItem,
  CollabEvent,
  MemoryItem,
  QueuedTurnItem,
  RuntimeToolLogEntry,
  StreamOverlayState,
  ThreadItem,
} from '../types';
import { StatusLoadingSpinner } from './PrismIcons';

interface CollabBoardProps {
  threads: ThreadItem[];
  categories: CategoryItem[];
  memories: MemoryItem[];
  events: CollabEvent[];
  activeRuns: Set<string>;
  streams: Record<string, StreamOverlayState>;
  activeStreams?: StreamOverlayState[];
  pendingQueues?: QueuedTurnItem[];
  toolLogs: RuntimeToolLogEntry[];
  animationsPaused: boolean;
  onSelectThread: (threadId: string) => void;
  onStopThread?: (threadId: string, runId?: string) => Promise<void> | void;
  onCancelQueueItem?: (queueId: string) => void;
  onPromoteQueueItem?: (queueId: string) => void;
  onUpdateThread: (threadId: string, patch: Partial<ThreadItem>) => void;
  onFoldThread: (threadId: string) => void;
  onNewSubThread: () => void;
  onOpenMemoryTab: () => void;
}

type TopoNodeKind = 'subthread' | 'subagent' | 'tool';

interface LiveTopoNode {
  id: string;
  kind: TopoNodeKind;
  title: string;
  subtitle: string;
  categoryName: string;
  accent: string;
  state: 'running' | 'queued' | 'recent_done' | 'history';
  threadId: string;
  startedAt?: number;
  liveChars?: number;
  memoryCount?: number;
  provider?: string;
}

const KANBAN_COLS: Array<{ id: string; label: string; statuses: string[]; accent: string }> = [
  { id: 'running', label: '实时并行中 · Running', statuses: ['running'], accent: 'var(--primary)' },
  { id: 'queued', label: '排队待执行 · Queued', statuses: ['queued', 'idle'], accent: '#64748B' },
  { id: 'review', label: '待人工确认 · Review', statuses: ['review', 'waiting_user'], accent: 'var(--prism-amber)' },
  { id: 'done', label: '已折叠完成 · Folded', statuses: ['done', 'archived'], accent: 'var(--prism-emerald)' },
];

const RECENT_DONE_WINDOW_MS = 90_000;

function formatElapsed(startedAt?: number, nowMs = Date.now()): string {
  if (!startedAt) return '';
  const sec = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m${String(s).padStart(2, '0')}s`;
}

function isImportedHistoricalThread(t: ThreadItem): boolean {
  if (t.status === 'archived') return true;
  const tags = t.tags || [];
  return tags.some((tag) => /import|原记录|源:AGY|源:CSR|源:GPT/i.test(tag));
}

export const CollabBoard: React.FC<CollabBoardProps> = ({
  threads,
  categories,
  memories,
  events,
  activeRuns,
  streams,
  activeStreams = [],
  pendingQueues = [],
  toolLogs,
  animationsPaused,
  onSelectThread,
  onStopThread,
  onCancelQueueItem,
  onPromoteQueueItem,
  onUpdateThread,
  onFoldThread,
  onNewSubThread,
  onOpenMemoryTab,
}) => {
  const [catFilter, setCatFilter] = useState<string>('all');
  const [viewLayout, setViewLayout] = useState<'both' | 'topology' | 'kanban'>('both');
  const [topoScope, setTopoScope] = useState<'live' | 'recent'>('live');
  const [kanbanScope, setKanbanScope] = useState<'active' | 'all'>('active');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const [expandedCols, setExpandedCols] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());

  const catMap = useMemo(() => {
    const m = new Map<string, CategoryItem>();
    for (const c of categories) m.set(c.slug, c);
    return m;
  }, [categories]);

  const mainThread = useMemo(() => threads.find((t) => t.kind === 'main'), [threads]);
  const mainLiveStreams = useMemo(
    () => activeStreams.filter((s) => s.threadId === 'main'),
    [activeStreams]
  );
  const isMainRunning = mainLiveStreams.length > 0 || activeRuns.has('main') || mainThread?.status === 'running';

  const allSubThreads = useMemo(() => {
    return threads
      .filter((t) => t.kind === 'sub')
      .filter((t) => catFilter === 'all' || t.category === catFilter);
  }, [threads, catFilter]);

  // Separate truly LIVE sub-threads (running / queued) vs recently folded (<90s) vs historical
  const runningSubThreads = useMemo(
    () =>
      allSubThreads.filter((t) => activeRuns.has(t.id) || t.status === 'running'),
    [allSubThreads, activeRuns]
  );

  const queuedSubThreads = useMemo(
    () =>
      allSubThreads.filter((t) => !activeRuns.has(t.id) && t.status === 'queued'),
    [allSubThreads, activeRuns]
  );

  // Live native CLI subagents (invoke_subagent / browser_subagent / run_workflow / swarm)
  // AND active runtime tool workers executing inside currently running threads!
  const liveRuntimeWorkers = useMemo(() => {
    if (activeRuns.size === 0) return [];
    const relevant: RuntimeToolLogEntry[] = [];
    for (const log of toolLogs) {
      if (!activeRuns.has(log.threadId)) continue;
      const runStarted = streams[log.threadId]?.startedAt || 0;
      const logTs = Date.parse(log.ts || '') || 0;
      if (runStarted && logTs && logTs < runStarted - 2000) continue;
      const isStepRunning = !/done|complete|success|error|fail|denied/i.test(log.state || '');
      if (log.isSubagent || isStepRunning) {
        relevant.push(log);
      }
    }
    return relevant.slice(-8);
  }, [toolLogs, activeRuns, streams]);

  // Sub-threads completed within the last 90 seconds (fresh live fold-back feedback)
  const recentDoneSubThreads = useMemo(() => {
    return allSubThreads
      .filter((t) => {
        if (activeRuns.has(t.id) || t.status === 'running' || t.status === 'queued') return false;
        if (t.status !== 'done') return false;
        if (isImportedHistoricalThread(t)) return false;
        const ts = Date.parse(t.last_activity_at || t.updated_at || '') || 0;
        return ts > 0 && nowMs - ts <= RECENT_DONE_WINDOW_MS;
      })
      .slice(0, 4);
  }, [allSubThreads, activeRuns, nowMs]);

  const hasAnyLiveActivity =
    isMainRunning ||
    runningSubThreads.length > 0 ||
    queuedSubThreads.length > 0 ||
    pendingQueues.length > 0 ||
    liveRuntimeWorkers.length > 0 ||
    recentDoneSubThreads.length > 0;

  // 1-second live clock ONLY while tasks are actively running (zero idle CPU overhead!)
  useEffect(() => {
    if (!hasAnyLiveActivity) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasAnyLiveActivity]);

  const activeMemoryCount = useMemo(() => memories.filter((m) => m.status === 'active').length, [memories]);

  // Check if a memory/cross-recall event occurred very recently (< 30s) so the Main <-> Memory spine only pulses when real!
  const hasFreshMemoryFlow = useMemo(() => {
    return events.slice(0, 12).some((e) => {
      if (!['memory_upsert', 'core_edit', 'cross_recall', 'fold'].includes(e.event_type)) return false;
      const ts = Date.parse(e.created_at || '') || 0;
      return ts > 0 && nowMs - ts <= 30_000;
    });
  }, [events, nowMs]);

  // Build truthful Topology middle-tier nodes
  const topoMiddleNodes = useMemo<LiveTopoNode[]>(() => {
    const nodes: LiveTopoNode[] = [];

    // 1. ALL currently running Corda sub-threads (highest priority, NEVER hidden!)
    for (const t of runningSubThreads) {
      const cat = catMap.get(t.category);
      const st = streams[t.id];
      const elapsed = formatElapsed(st?.startedAt, nowMs);
      const chars = st?.visibleText?.length || 0;
      const stageTxt = st?.stage && st.stage !== 'connecting' && st.stage !== 'streaming' ? st.stage : chars > 0 ? `输出 ${chars} 字` : '实时推演中';
      nodes.push({
        id: `sub:${t.id}`,
        kind: 'subthread',
        title: t.title,
        subtitle: `${stageTxt}${elapsed ? ` · ${elapsed}` : ''}`,
        categoryName: cat?.name || t.category,
        accent: 'var(--primary)',
        state: 'running',
        threadId: t.id,
        startedAt: st?.startedAt,
        liveChars: chars,
        memoryCount: t.memory_count,
        provider: t.provider,
      });
    }

    // 2. ALL queued Corda sub-threads waiting to start
    for (const t of queuedSubThreads) {
      const cat = catMap.get(t.category);
      const depCount = Array.isArray(t.depends_on) ? t.depends_on.length : 0;
      nodes.push({
        id: `sub:${t.id}`,
        kind: 'subthread',
        title: t.title,
        subtitle: depCount > 0 ? `⏳ 等待 ${depCount} 个上游任务` : `排队待执行 · ${t.provider.toUpperCase()}`,
        categoryName: cat?.name || t.category,
        accent: 'var(--prism-amber)',
        state: 'queued',
        threadId: t.id,
        memoryCount: t.memory_count,
        provider: t.provider,
      });
    }

    // 3. Live Native CLI Subagents (invoke_subagent / browser_subagent / workflow) & Active Tools inside running threads
    for (const w of liveRuntimeWorkers) {
      const isStepRunning = !/done|complete|success|error|fail|denied/i.test(w.state || '');
      const wTs = Date.parse(w.ts || '') || undefined;
      const elapsed = isStepRunning ? formatElapsed(wTs, nowMs) : w.durationSec != null ? `${w.durationSec.toFixed(1)}s` : '';
      const label = w.isSubagent
        ? w.subagentRole || w.command || w.name
        : `${w.name}${w.command && w.command !== w.name ? ` · ${w.command}` : ''}`;
      nodes.push({
        id: `worker:${w.id}`,
        kind: w.isSubagent ? 'subagent' : 'tool',
        title: label,
        subtitle: `${w.isSubagent ? `子代理 (${w.subagentType || 'agent'})` : '实时工具'} · ${isStepRunning ? '执行中' : '已完成'}${elapsed ? ` · ${elapsed}` : ''}`,
        categoryName: w.isSubagent ? '子代理' : '工具执行',
        accent: w.isSubagent ? 'var(--prism-iris)' : '#06B6D4',
        state: isStepRunning ? 'running' : 'recent_done',
        threadId: w.threadId,
        startedAt: wTs,
        provider: w.provider,
      });
    }

    // 4. Freshly completed/folded sub-threads (< 90s)
    for (const t of recentDoneSubThreads) {
      const cat = catMap.get(t.category);
      nodes.push({
        id: `done:${t.id}`,
        kind: 'subthread',
        title: t.title,
        subtitle: `刚刚折叠完成 · ${t.provider.toUpperCase()}`,
        categoryName: cat?.name || t.category,
        accent: 'var(--prism-emerald)',
        state: 'recent_done',
        threadId: t.id,
        memoryCount: t.memory_count,
        provider: t.provider,
      });
    }

    // 5. ONLY if user explicitly switched Topology to 'recent' ("含近期历史"), append up to 6 recent completed threads (calm static edges!)
    if (topoScope === 'recent') {
      const seenThreads = new Set(nodes.filter((n) => n.kind === 'subthread').map((n) => n.threadId));
      const historical = allSubThreads
        .filter((t) => !seenThreads.has(t.id))
        .slice(0, Math.max(0, 8 - nodes.length));
      for (const t of historical) {
        const cat = catMap.get(t.category);
        nodes.push({
          id: `hist:${t.id}`,
          kind: 'subthread',
          title: t.title,
          subtitle: `${cat?.name || t.category} · ${t.status === 'archived' ? '历史原对话' : t.status}`,
          categoryName: cat?.name || t.category,
          accent: cat?.color || '#64748B',
          state: 'history',
          threadId: t.id,
          memoryCount: t.memory_count,
          provider: t.provider,
        });
      }
    }

    return nodes;
  }, [runningSubThreads, queuedSubThreads, liveRuntimeWorkers, recentDoneSubThreads, topoScope, allSubThreads, catMap, streams, nowMs]);

  const topoLayout = useMemo(() => {
    const total = topoMiddleNodes.length;
    const width = 960;
    const height = total === 0 ? 236 : Math.max(290, total * 72 + 86);
    const mainPos = { x: 138, y: height / 2 };
    const memPos = { x: width - 138, y: height / 2 };
    const placed = topoMiddleNodes.map((node, i) => {
      const spreadY = total <= 1 ? height / 2 : 60 + (i * (height - 120)) / Math.max(1, total - 1);
      const waveX = width / 2 + (i % 2 === 0 ? -1 : 1) * (total > 3 ? 28 : 0);
      return { node, x: waveX, y: spreadY };
    });
    return { width, height, mainPos, memPos, placed };
  }, [topoMiddleNodes]);

  // Kanban filtered scope: 'active' shows live/queued/review + native Corda sub-threads (hiding cold 288 imported archives unless toggled)
  const kanbanSubThreads = useMemo(() => {
    const list =
      kanbanScope === 'all'
        ? allSubThreads
        : allSubThreads.filter((t) => {
            if (activeRuns.has(t.id) || t.status === 'running' || t.status === 'queued' || t.status === 'review' || t.status === 'waiting_user') {
              return true;
            }
            return !isImportedHistoricalThread(t);
          });
    // Sort running & queued strictly to top!
    return [...list].sort((a, b) => {
      const rank = (t: ThreadItem) =>
        activeRuns.has(t.id) || t.status === 'running'
          ? 0
          : t.status === 'queued'
            ? 1
            : t.status === 'review' || t.status === 'waiting_user'
              ? 2
              : 3;
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return (Date.parse(b.last_activity_at || b.updated_at || '') || 0) - (Date.parse(a.last_activity_at || a.updated_at || '') || 0);
    });
  }, [allSubThreads, kanbanScope, activeRuns]);

  const liveAgentCount =
    runningSubThreads.length +
    liveRuntimeWorkers.filter((w) => !/done|complete|success|error|fail|denied/i.test(w.state || '')).length;
  const mainElapsed = isMainRunning ? formatElapsed(streams.main?.startedAt, nowMs) : '';
  const mainStageText = isMainRunning
    ? streams.main?.stage && streams.main.stage !== 'connecting' && streams.main.stage !== 'streaming'
      ? streams.main.stage
      : streams.main?.visibleText
        ? `输出 ${streams.main.visibleText.length} 字`
        : '实时调度推演中'
    : '待命中 · 等待指令';

  const importedArchiveCount = useMemo(
    () => allSubThreads.filter((t) => isImportedHistoricalThread(t) && !activeRuns.has(t.id) && t.status !== 'running').length,
    [allSubThreads, activeRuns]
  );

  return (
    <section className="board-container prism-scroll" aria-label="实时多智能体协作看板">
      {/* Header & Layout Switcher */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 700 }}>
            <Network size={16} color="var(--primary)" />
            实时协作看板 · Live Mission Control
            <span className={`mini-chip ${hasAnyLiveActivity ? 'is-running' : ''}`} style={{ fontSize: 10.5 }}>
              <span className={`status-dot ${hasAnyLiveActivity ? 'is-running' : 'is-online'}`} />
              {liveAgentCount > 0
                ? `${liveAgentCount} 个子代理实时执行中`
                : isMainRunning
                  ? `主控执行中${mainElapsed ? ` · ${mainElapsed}` : ''}`
                  : '空闲待命 · 0 运行'}
            </span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--fg-muted)', marginTop: 2 }}>
            仅呈现真实在途的主控任务、并行子对话、CLI 子代理与刚折叠回报；空闲时自动回归静默待命态
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
          <div className="nav-segmented">
            <button
              type="button"
              className={`nav-tab ${viewLayout === 'both' ? 'is-active' : ''}`}
              onClick={() => setViewLayout('both')}
            >
              全览
            </button>
            <button
              type="button"
              className={`nav-tab ${viewLayout === 'topology' ? 'is-active' : ''}`}
              onClick={() => setViewLayout('topology')}
            >
              <Network size={12} /> 实时拓扑
            </button>
            <button
              type="button"
              className={`nav-tab ${viewLayout === 'kanban' ? 'is-active' : ''}`}
              onClick={() => setViewLayout('kanban')}
            >
              <LayoutGrid size={12} /> 看板
            </button>
          </div>
          <button type="button" className="prism-btn is-primary" onClick={onNewSubThread}>
            <Plus size={14} /> 新建子对话
          </button>
        </div>
      </div>

      {/* Scope & Category Filter Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`prism-btn ${catFilter === 'all' ? 'is-primary' : ''}`}
            style={{ height: 27, fontSize: 11.5 }}
            onClick={() => setCatFilter('all')}
          >
            全部分类 ({threads.filter((t) => t.kind === 'sub').length})
          </button>
          {categories.map((c) => {
            const count = threads.filter((t) => t.kind === 'sub' && t.category === c.slug).length;
            const catLiveCount = threads.filter(
              (t) => t.kind === 'sub' && t.category === c.slug && (activeRuns.has(t.id) || t.status === 'running')
            ).length;
            return (
              <button
                key={c.slug}
                type="button"
                className="prism-btn"
                style={{
                  height: 27,
                  fontSize: 11.5,
                  borderColor: catFilter === c.slug ? c.color : catLiveCount > 0 ? 'var(--primary)' : undefined,
                  background:
                    catFilter === c.slug ? `color-mix(in oklab, ${c.color} 18%, var(--tonal-2))` : undefined,
                }}
                onClick={() => setCatFilter(c.slug)}
              >
                <span className="cat-dot" style={{ background: c.color }} />
                {c.name} ({count})
                {catLiveCount > 0 && (
                  <span style={{ color: 'var(--primary)', fontWeight: 700, fontSize: 10.5 }}>· {catLiveCount}⚡</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. Truthful Real-Time Orchestration Star-Map Topology */}
      {(viewLayout === 'both' || viewLayout === 'topology') && (
        <div className={`topology-stage ${hasAnyLiveActivity ? 'is-live' : 'is-standby'}`}>
          <div className="topology-grid-bg" />
          <div
            style={{
              position: 'relative',
              zIndex: 2,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '10px 14px 0',
              fontSize: 11.5,
              color: 'var(--fg-muted)',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
              <span className={`status-dot ${hasAnyLiveActivity ? 'is-running' : 'is-online'}`} />
              {hasAnyLiveActivity
                ? `实时拓扑流 · ${runningSubThreads.length} 子对话 / ${liveRuntimeWorkers.length} 子代理工具活跃${queuedSubThreads.length > 0 ? ` / ${queuedSubThreads.length} 排队` : ''}`
                : '实时拓扑待命中 · 当前无执行中任务'}
            </span>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontWeight: 550 }}>
                <span style={{ color: 'var(--primary)' }}>━━ 并行子对话</span>
                <span style={{ color: 'var(--prism-iris)' }}>━━ CLI 子代理</span>
                <span style={{ color: 'var(--prism-emerald)' }}>━━ 刚折叠回报</span>
              </span>
              <button
                type="button"
                className={`prism-btn ${topoScope === 'recent' ? 'is-primary' : 'is-ghost'}`}
                style={{ height: 23, fontSize: 10.8, padding: '0 8px' }}
                onClick={() => setTopoScope((s) => (s === 'live' ? 'recent' : 'live'))}
                title="默认仅展示真实运行/排队中的实时节点，可按需叠加查看近期历史子对话"
              >
                <History size={11} />
                {topoScope === 'live' ? '仅实时任务' : '已含近期历史'}
              </button>
            </div>
          </div>

          <svg
            viewBox={`0 0 ${topoLayout.width} ${topoLayout.height}`}
            style={{
              width: '100%',
              height:
                viewLayout === 'topology'
                  ? Math.max(360, topoLayout.height)
                  : Math.min(420, topoLayout.height),
              display: 'block',
              position: 'relative',
              zIndex: 2,
            }}
            role="img"
            aria-label="主对话、实时并行子代理与共享记忆库拓扑图"
          >
            {/* Spine Main <-> Memory: ONLY animates when main is running or fresh memory flow (<30s) occurred */}
            <path
              id="spine-mem-path"
              d={
                topoLayout.placed.length === 0
                  ? `M ${topoLayout.mainPos.x + 88} ${topoLayout.mainPos.y} L ${topoLayout.memPos.x - 88} ${topoLayout.memPos.y}`
                  : `M ${topoLayout.mainPos.x + 88} ${topoLayout.mainPos.y} C ${topoLayout.width * 0.35} ${
                      topoLayout.height - 16
                    }, ${topoLayout.width * 0.65} ${topoLayout.height - 16}, ${topoLayout.memPos.x - 88} ${topoLayout.memPos.y}`
              }
              fill="none"
              stroke="var(--prism-iris)"
              strokeOpacity={hasFreshMemoryFlow || isMainRunning ? 0.66 : 0.22}
              strokeWidth={hasFreshMemoryFlow || isMainRunning ? 2 : 1.25}
              strokeDasharray={hasFreshMemoryFlow || isMainRunning ? undefined : '5 5'}
              className={hasFreshMemoryFlow || isMainRunning ? 'beam-flow' : undefined}
            />

            {/* Conduits Main -> Live Middle Nodes -> Shared Memory */}
            {topoLayout.placed.map(({ node, x, y }) => {
              const isRun = node.state === 'running';
              const isQueued = node.state === 'queued';
              const isRecentDone = node.state === 'recent_done';
              const isHistory = node.state === 'history';
              const leftPath = `M ${topoLayout.mainPos.x + 88} ${topoLayout.mainPos.y} C ${
                topoLayout.mainPos.x + 172
              } ${topoLayout.mainPos.y}, ${x - 166} ${y}, ${x - 118} ${y}`;
              const rightPath = `M ${x + 118} ${y} C ${x + 172} ${y}, ${topoLayout.memPos.x - 172} ${
                topoLayout.memPos.y
              }, ${topoLayout.memPos.x - 88} ${topoLayout.memPos.y}`;
              const leftId = `path-l-${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
              const rightId = `path-r-${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
              return (
                <g key={`edges-${node.id}`}>
                  <path
                    id={leftId}
                    d={leftPath}
                    fill="none"
                    stroke={node.accent}
                    strokeOpacity={isRun ? 0.94 : isQueued ? 0.65 : isRecentDone ? 0.72 : 0.26}
                    strokeWidth={isRun ? 2.4 : isRecentDone ? 1.8 : 1.25}
                    strokeDasharray={isQueued || isHistory ? '4 4' : undefined}
                    className={isRun ? 'beam-flow' : isRecentDone ? 'beam-flow-reverse' : undefined}
                  />
                  <path
                    id={rightId}
                    d={rightPath}
                    fill="none"
                    stroke="var(--prism-iris)"
                    strokeOpacity={isRun || isRecentDone ? 0.56 : 0.16}
                    strokeWidth={isRun ? 1.8 : 1.1}
                    strokeDasharray={isHistory ? '4 4' : undefined}
                    className={isRun ? 'beam-flow' : undefined}
                  />
                  {/* Energy packets ONLY on genuinely running or freshly completed (<90s) nodes! */}
                  {!animationsPaused && (isRun || isRecentDone) && (
                    <circle r={isRun ? 4.2 : 3.2} fill={node.accent}>
                      <animateMotion
                        dur={isRun ? '1.9s' : '3.4s'}
                        repeatCount="indefinite"
                        keyPoints={isRecentDone ? '1;0' : '0;1'}
                        keyTimes="0;1"
                        calcMode="linear"
                      >
                        <mpath href={`#${leftId}`} />
                      </animateMotion>
                    </circle>
                  )}
                  {!animationsPaused && isRun && (
                    <circle r={2.8} fill="var(--prism-iris)">
                      <animateMotion dur="2.4s" repeatCount="indefinite">
                        <mpath href={`#${rightId}`} />
                      </animateMotion>
                    </circle>
                  )}
                </g>
              );
            })}

            {/* Main Perpetual Core Node */}
            <g
              transform={`translate(${topoLayout.mainPos.x}, ${topoLayout.mainPos.y})`}
              style={{ cursor: 'pointer' }}
              onClick={() => onSelectThread('main')}
            >
              <rect
                x={-91}
                y={-46}
                width={182}
                height={92}
                rx={18}
                fill="none"
                stroke="var(--primary)"
                strokeOpacity={isMainRunning ? 0.42 : 0.14}
                strokeWidth={isMainRunning ? 3.2 : 2}
              />
              <rect
                x={-88}
                y={-43}
                width={176}
                height={86}
                rx={16}
                fill="var(--topo-node-bg)"
                stroke={isMainRunning ? 'var(--primary)' : 'var(--border-strong)'}
                strokeWidth={isMainRunning ? 2.2 : 1.3}
              />
              <text x={0} y={-12} textAnchor="middle" fill="var(--fg)" fontSize={13} fontWeight={700}>
                ✦ 永续主控中枢
              </text>
              <text x={0} y={8} textAnchor="middle" fill="var(--fg-muted)" fontSize={10.4}>
                {mainThread?.model?.slice(0, 22) || 'Perpetual Core'}
              </text>
              <text
                x={0}
                y={26}
                textAnchor="middle"
                fill={isMainRunning ? 'var(--primary)' : 'var(--fg-secondary)'}
                fontSize={10.5}
                fontWeight={650}
              >
                {mainLiveStreams.length > 1
                  ? `● ${mainLiveStreams.length} 路并发调度中${mainElapsed ? ` · ${mainElapsed}` : ''}`
                  : isMainRunning
                    ? `● ${mainStageText.slice(0, 16)}${mainElapsed ? ` · ${mainElapsed}` : ''}`
                    : '○ 待命中 · 空闲'}
              </text>
            </g>

            {/* Center Tier: Calm Standby Pill when Idle OR Live Sub-Threads & Sub-Agents when Active */}
            {topoLayout.placed.length === 0 ? (
              <g transform={`translate(${topoLayout.width / 2}, ${topoLayout.height / 2})`}>
                <rect
                  x={-166}
                  y={-32}
                  width={332}
                  height={64}
                  rx={16}
                  fill="var(--topo-node-bg)"
                  stroke={isMainRunning ? 'var(--primary)' : 'var(--border-2)'}
                  strokeWidth={isMainRunning ? 1.8 : 1.2}
                  strokeDasharray={isMainRunning ? undefined : '5 5'}
                />
                <text
                  x={0}
                  y={-4}
                  textAnchor="middle"
                  fill={isMainRunning ? 'var(--primary)' : 'var(--fg)'}
                  fontSize={12.4}
                  fontWeight={650}
                >
                  {isMainRunning
                    ? `主控正在独立处理任务${mainElapsed ? ` (${mainElapsed})` : ''}`
                    : '当前无运行中任务 · 待命中'}
                </text>
                <text x={0} y={16} textAnchor="middle" fill="var(--fg-muted)" fontSize={10.8}>
                  {isMainRunning
                    ? '若派发子对话或调用子代理，实时节点会即刻在此浮现'
                    : '主对话派发任务或启动子代理后，实时拓扑流与节点状态将自动显现'}
                </text>
              </g>
            ) : (
              topoLayout.placed.map(({ node, x, y }) => {
                const isRun = node.state === 'running';
                const kindBadge =
                  node.kind === 'subagent' ? '子代理' : node.kind === 'tool' ? '工具' : node.categoryName;
                return (
                  <g
                    key={node.id}
                    transform={`translate(${x}, ${y})`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onSelectThread(node.threadId)}
                  >
                    {isRun && (
                      <rect
                        x={-121}
                        y={-31}
                        width={242}
                        height={62}
                        rx={15}
                        fill="none"
                        stroke={node.accent}
                        strokeOpacity={0.34}
                        strokeWidth={3}
                      />
                    )}
                    <rect
                      x={-118}
                      y={-28}
                      width={236}
                      height={56}
                      rx={13}
                      fill="var(--topo-node-bg)"
                      stroke={node.state === 'history' ? 'var(--border-2)' : node.accent}
                      strokeWidth={isRun ? 2 : 1.3}
                    />
                    <circle cx={-101} cy={-8} r={4.5} fill={node.accent} opacity={node.state === 'history' ? 0.65 : 1} />
                    <text x={-89} y={-4} fill="var(--fg)" fontSize={11.8} fontWeight={660}>
                      {node.title.length > 15 ? `${node.title.slice(0, 15)}…` : node.title}
                    </text>
                    <text x={-89} y={14} fill={isRun ? node.accent : 'var(--fg-muted)'} fontSize={10.2} fontWeight={isRun ? 600 : 450}>
                      {kindBadge.slice(0, 8)} · {node.subtitle.length > 20 ? `${node.subtitle.slice(0, 20)}…` : node.subtitle}
                    </text>
                  </g>
                );
              })
            )}

            {/* Shared Memory & LCM DAG Vault Node */}
            <g
              transform={`translate(${topoLayout.memPos.x}, ${topoLayout.memPos.y})`}
              style={{ cursor: 'pointer' }}
              onClick={onOpenMemoryTab}
            >
              <rect
                x={-91}
                y={-46}
                width={182}
                height={92}
                rx={18}
                fill="none"
                stroke="var(--prism-iris)"
                strokeOpacity={hasFreshMemoryFlow ? 0.36 : 0.14}
                strokeWidth={hasFreshMemoryFlow ? 3 : 2}
              />
              <rect
                x={-88}
                y={-43}
                width={176}
                height={86}
                rx={16}
                fill="var(--topo-mem-bg)"
                stroke={hasFreshMemoryFlow ? 'var(--prism-iris)' : 'var(--border-strong)'}
                strokeWidth={hasFreshMemoryFlow ? 2 : 1.3}
              />
              <text x={0} y={-12} textAnchor="middle" fill="var(--fg)" fontSize={13} fontWeight={700}>
                ◈ 共享记忆 & LCM
              </text>
              <text x={0} y={8} textAnchor="middle" fill="var(--fg-secondary)" fontSize={10.4}>
                活跃记忆 {activeMemoryCount} 条
              </text>
              <text x={0} y={26} textAnchor="middle" fill="var(--prism-iris)" fontSize={10.4} fontWeight={600}>
                {hasFreshMemoryFlow ? '● 实时索引同步中' : 'Letta + 无损 DAG 索引'}
              </text>
            </g>
          </svg>
        </div>
      )}

      {/* 1.5 Live Active Sub-Agents & Worker Deck (Appears ONLY when tasks / subagents / queues are live!) */}
      {(isMainRunning ||
        runningSubThreads.length > 0 ||
        queuedSubThreads.length > 0 ||
        pendingQueues.length > 0 ||
        liveRuntimeWorkers.length > 0) && (
        <div className="board-live-strip" aria-label="当前实时运行子代理明细">
          <div className="board-live-strip-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.2 }}>
              <Activity size={13.5} color="var(--primary)" />
              实时在途执行明细
            </span>
            <span className="mono" style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
              {mainLiveStreams.length > 1
                ? `主控 ${mainLiveStreams.length} 路并发`
                : isMainRunning
                  ? '主控运行中'
                  : '主控待命'}{' '}
              · {runningSubThreads.length} 并行子对话 · {liveRuntimeWorkers.length} 子代理/工具
              {pendingQueues.length > 0 ? ` · ${pendingQueues.length} 排队` : ''}
            </span>
          </div>

          <div className="board-live-grid">
            {isMainRunning &&
              mainThread &&
              (mainLiveStreams.length > 0
                ? mainLiveStreams
                : [
                    {
                      runId: 'main',
                      threadId: 'main',
                      visibleText: streams.main?.visibleText || '',
                      thinkingText: streams.main?.thinkingText || '',
                      promptPreview: streams.main?.promptPreview || '',
                      model: streams.main?.model || mainThread.model,
                      stage: streams.main?.stage || mainStageText,
                      startedAt: streams.main?.startedAt,
                    },
                  ]
              ).map((st, idx, arr) => {
                const elapsed = formatElapsed(st.startedAt, nowMs) || mainElapsed || '0s';
                return (
                  <div key={st.runId} className="board-live-card is-main">
                    <div className="board-live-card-top">
                      <span className="mini-chip is-running">
                        <StatusLoadingSpinner size={11} />
                        {arr.length > 1 ? `永续主控 · 并发 #${idx + 1}` : '永续主控'}
                      </span>
                      <span
                        className="mono"
                        style={{ fontSize: 10.5, color: 'var(--fg-muted)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                      >
                        <Clock size={10.5} /> {elapsed}
                      </span>
                    </div>
                    <div className="board-live-card-title">
                      {st.promptPreview || st.model || mainThread.model}
                    </div>
                    <div className="board-live-card-desc">
                      {st.visibleText
                        ? st.visibleText.slice(-110)
                        : st.thinkingText
                          ? `思考：${st.thinkingText.slice(-100)}`
                          : st.stage || mainStageText}
                    </div>
                    <div className="board-live-card-actions">
                      <button type="button" className="prism-btn" style={{ height: 24, fontSize: 11 }} onClick={() => onSelectThread('main')}>
                        查看主控 <ArrowRight size={11} />
                      </button>
                      {onStopThread && (
                        <button
                          type="button"
                          className="prism-btn is-danger"
                          style={{ height: 24, fontSize: 11 }}
                          onClick={() => onStopThread('main', st.runId === 'main' ? undefined : st.runId)}
                        >
                          <Square size={10} /> {arr.length > 1 ? '中止本路' : '中止'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

            {pendingQueues.map((q) => (
              <div key={q.queue_id} className="board-live-card is-queued">
                <div className="board-live-card-top">
                  <span className="mini-chip is-queued">
                    排队 #{q.position} · {q.thread_kind === 'main' ? '主控' : q.thread_title.slice(0, 10)}
                  </span>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--fg-muted)' }}>
                    {q.queue_mode === 'parallel' ? '槽位等待' : '顺序跟进'}
                  </span>
                </div>
                <div className="board-live-card-title">{q.prompt_preview}</div>
                <div className="board-live-card-desc">
                  前序任务完成后自动启动，可提前并行或移出队列。
                </div>
                <div className="board-live-card-actions">
                  {onPromoteQueueItem && (
                    <button
                      type="button"
                      className="prism-btn"
                      style={{ height: 24, fontSize: 11 }}
                      onClick={() => onPromoteQueueItem(q.queue_id)}
                    >
                      <Play size={10} /> {q.thread_kind === 'main' ? '立即并行' : '置顶下一位'}
                    </button>
                  )}
                  {onCancelQueueItem && (
                    <button
                      type="button"
                      className="prism-btn is-danger"
                      style={{ height: 24, fontSize: 11 }}
                      onClick={() => onCancelQueueItem(q.queue_id)}
                    >
                      <X size={11} /> 移除
                    </button>
                  )}
                </div>
              </div>
            ))}

            {runningSubThreads.map((t) => {
              const cat = catMap.get(t.category);
              const st = streams[t.id];
              const elapsed = formatElapsed(st?.startedAt, nowMs);
              return (
                <div key={t.id} className="board-live-card is-sub">
                  <div className="board-live-card-top">
                    <span className="mini-chip is-running">
                      <StatusLoadingSpinner size={11} subagent /> {cat?.name || t.category}
                    </span>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--fg-muted)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <Clock size={10.5} /> {elapsed || '0s'}
                    </span>
                  </div>
                  <div className="board-live-card-title">{t.title}</div>
                  <div className="board-live-card-desc">
                    {st?.visibleText
                      ? st.visibleText.slice(-110)
                      : st?.stage || t.goal || '子对话实时推演中…'}
                  </div>
                  <div className="board-live-card-actions">
                    <button type="button" className="prism-btn" style={{ height: 24, fontSize: 11 }} onClick={() => onSelectThread(t.id)}>
                      进入子对话 <ArrowRight size={11} />
                    </button>
                    {onStopThread && (
                      <button
                        type="button"
                        className="prism-btn is-danger"
                        style={{ height: 24, fontSize: 11 }}
                        onClick={() => onStopThread(t.id)}
                      >
                        <Square size={10} /> 中止
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {liveRuntimeWorkers.map((w) => {
              const isStepRunning = !/done|complete|success|error|fail|denied/i.test(w.state || '');
              return (
                <div key={w.id} className={`board-live-card ${w.isSubagent ? 'is-subagent' : 'is-tool'}`}>
                  <div className="board-live-card-top">
                    <span className={`mini-chip ${isStepRunning ? 'is-running' : 'is-done'}`}>
                      {w.isSubagent ? <Bot size={11} /> : <Wrench size={11} />}
                      {w.isSubagent ? `子代理 · ${w.subagentType || 'agent'}` : w.name}
                    </span>
                    <span className="mono" style={{ fontSize: 10, color: 'var(--fg-muted)' }}>
                      {isStepRunning ? 'RUN' : 'DONE'}
                    </span>
                  </div>
                  <div className="board-live-card-title">{w.subagentRole || w.command || w.name}</div>
                  <div className="board-live-card-desc">
                    归属：{w.threadTitle}
                    {w.outputPreview ? ` · ${w.outputPreview.slice(0, 80)}` : ''}
                  </div>
                  <div className="board-live-card-actions">
                    <button
                      type="button"
                      className="prism-btn"
                      style={{ height: 24, fontSize: 11 }}
                      onClick={() => onSelectThread(w.threadId)}
                    >
                      定位来源对话 <ArrowRight size={11} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. Categorized Live Kanban Board */}
      {(viewLayout === 'both' || viewLayout === 'kanban') && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.2, fontWeight: 680, color: 'var(--fg-secondary)' }}>
              <Cpu size={13} color="var(--primary)" />
              子对话任务看板（拖拽卡片可即时调整状态）
            </span>
            {importedArchiveCount > 0 && (
              <div className="nav-segmented" style={{ padding: 2 }}>
                <button
                  type="button"
                  className={`nav-tab ${kanbanScope === 'active' ? 'is-active' : ''}`}
                  style={{ height: 24, fontSize: 11, padding: '0 9px' }}
                  onClick={() => setKanbanScope('active')}
                >
                  活跃与本工作台任务 ({allSubThreads.length - importedArchiveCount})
                </button>
                <button
                  type="button"
                  className={`nav-tab ${kanbanScope === 'all' ? 'is-active' : ''}`}
                  style={{ height: 24, fontSize: 11, padding: '0 9px' }}
                  onClick={() => setKanbanScope('all')}
                >
                  含历史原对话 ({allSubThreads.length})
                </button>
              </div>
            )}
          </div>

          <div className="kanban-grid">
            {KANBAN_COLS.map((col) => {
              const items = kanbanSubThreads.filter((t) => {
                const effectiveStatus = activeRuns.has(t.id) ? 'running' : t.status;
                return col.statuses.includes(effectiveStatus);
              });
              const isColExpanded = Boolean(expandedCols[col.id]);
              const visibleItems = isColExpanded ? items : items.slice(0, 24);
              return (
                <div
                  key={col.id}
                  className={`kanban-col ${dragOverCol === col.id ? 'is-drag-over' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverCol !== col.id) setDragOverCol(col.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverCol === col.id) setDragOverCol(null);
                  }}
                  onDrop={() => {
                    if (draggedId) {
                      onUpdateThread(draggedId, { status: col.statuses[0] as ThreadItem['status'] });
                      setDraggedId(null);
                    }
                    setDragOverCol(null);
                  }}
                >
                  <div className="kanban-col-head">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span className="cat-dot" style={{ background: col.accent }} />
                      {col.label}
                    </span>
                    <span className={`mini-chip ${col.id === 'running' && items.length > 0 ? 'is-running' : ''}`}>
                      {items.length}
                    </span>
                  </div>

                  {items.length === 0 ? (
                    <div className="empty-state" style={{ padding: '18px 8px', fontSize: 11.5 }}>
                      {col.id === 'running' ? '当前无并行运行中的子对话' : '暂无此状态任务（可拖拽卡片到此列）'}
                    </div>
                  ) : (
                    <>
                      {visibleItems.map((t) => {
                        const isRun = activeRuns.has(t.id) || t.status === 'running';
                        const cat = catMap.get(t.category);
                        const liveSnippet = streams[t.id]?.visibleText;
                        const liveStage = streams[t.id]?.stage;
                        const elapsed = isRun ? formatElapsed(streams[t.id]?.startedAt, nowMs) : '';
                        return (
                          <div
                            key={t.id}
                            draggable
                            onDragStart={() => setDraggedId(t.id)}
                            onDragEnd={() => {
                              setDraggedId(null);
                              setDragOverCol(null);
                            }}
                            className={`kanban-card prism-rim-card ${isRun ? 'is-live-running' : ''}`}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 5 }}>
                              <span className="mini-chip" style={{ borderColor: cat?.color }}>
                                {isRun ? (
                                  <StatusLoadingSpinner size={12} subagent />
                                ) : (
                                  <span className="cat-dot" style={{ background: cat?.color || 'var(--primary)' }} />
                                )}
                                {cat?.name || t.category}
                              </span>
                              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                {isRun && elapsed && (
                                  <span className="mini-chip is-running mono" style={{ fontSize: 10 }}>
                                    {elapsed}
                                  </span>
                                )}
                                <span className={`mini-chip ${t.priority === 'P0' ? 'is-p0' : ''}`}>{t.priority}</span>
                              </div>
                            </div>

                            <div style={{ fontWeight: 650, fontSize: 13 }}>{t.title}</div>

                            <div style={{ fontSize: 11.5, color: 'var(--fg-muted)', lineHeight: 1.46 }}>
                              {isRun && liveSnippet
                                ? `${liveSnippet.slice(-110)}…`
                                : isRun && liveStage
                                  ? `实时状态：${liveStage}`
                                  : t.fold_summary || t.goal || '点开子对话直接安排细粒度任务'}
                            </div>

                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                              <span className="mini-chip">{t.provider.toUpperCase()}</span>
                              <span className="mini-chip">{t.model.slice(0, 16)}</span>
                              {t.worktree_branch && (
                                <span className="worktree-pill mono" title={`Git Worktree 隔离路径：${t.worktree_path || ''}`}>
                                  <GitBranch size={10} /> {t.worktree_branch}
                                </span>
                              )}
                              {Array.isArray(t.depends_on) && t.depends_on.length > 0 && (() => {
                                const pendingDeps = t.depends_on
                                  .map((depId) => threads.find((x) => x.id === depId))
                                  .filter((x) => x && x.status !== 'done');
                                if (pendingDeps.length > 0) {
                                  return (
                                    <span
                                      className="dag-dep-pill is-waiting"
                                      title={`等待上游完成：${pendingDeps.map((d) => d?.title).join('、')}`}
                                    >
                                      ⏳ 等待上游 ({pendingDeps.length})
                                    </span>
                                  );
                                }
                                return (
                                  <span className="dag-dep-pill is-ready" title="上游任务已完成并接力注入产物">
                                    ⇄ 上游已接力
                                  </span>
                                );
                              })()}
                              {t.memory_count > 0 && (
                                <span className="mini-chip">
                                  <Database size={10} /> {t.memory_count}
                                </span>
                              )}
                            </div>

                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 6,
                                paddingTop: 6,
                                borderTop: '1px solid var(--border-1)',
                              }}
                            >
                              <button
                                type="button"
                                className="prism-btn"
                                style={{ height: 26, fontSize: 11, flex: 1 }}
                                onClick={() => onSelectThread(t.id)}
                              >
                                点开子对话 <ArrowRight size={11} />
                              </button>
                              {isRun && onStopThread ? (
                                <button
                                  type="button"
                                  className="prism-btn is-icon is-danger"
                                  style={{ height: 26, width: 28 }}
                                  title="中止该子对话执行"
                                  onClick={() => onStopThread(t.id)}
                                >
                                  <Square size={11} />
                                </button>
                              ) : (
                                t.status !== 'done' && (
                                  <button
                                    type="button"
                                    className="prism-btn is-icon"
                                    style={{ height: 26, width: 28 }}
                                    title="折叠汇报回主对话"
                                    onClick={() => onFoldThread(t.id)}
                                  >
                                    <GitBranch size={12} color="var(--primary)" />
                                  </button>
                                )
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {items.length > 24 && (
                        <button
                          type="button"
                          className="prism-btn is-ghost"
                          style={{ width: '100%', height: 28, fontSize: 11.5, justifyContent: 'center' }}
                          onClick={() => setExpandedCols((prev) => ({ ...prev, [col.id]: !prev[col.id] }))}
                        >
                          {isColExpanded ? '收起至最近 24 条' : `展开其余 ${items.length - 24} 条对话（共 ${items.length} 条）`}
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
};
