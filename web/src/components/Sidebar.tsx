import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Cpu,
  FolderDown,
  FolderInput,
  GitBranch,
  Layers,
  Moon,
  Search,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { modelChoices, ModelEffort, effortLevels } from './ModelEffort';
import { triggerSidebarGlide } from '../motion/springEngine';
import type { CategoryItem, ProvidersStatus, ThreadItem } from '../types';
import { PrismCascadeMenu, type CascadeMenuItem } from './PrismCascadeMenu';
import {
  AnimMoreDotsIcon,
  AnimPlusSpinIcon,
  ModelGlyphCrystal,
  StatusLoadingSpinner,
  resolveEffortTier,
  resolveModelBrand,
} from './PrismIcons';

interface SidebarProps {
  threads: ThreadItem[];
  categories: CategoryItem[];
  providers: ProvidersStatus | null;
  selectedThreadId: string;
  activeRuns: Set<string>;
  sleepRunning: boolean;
  onSelectThread: (id: string) => void;
  onReclassifyThread: (threadId: string, categorySlug: string) => void;
  onUpdateThread: (threadId: string, patch: Partial<ThreadItem>) => void;
  onFoldThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
  onNewSubThread: () => void;
  onImportConversations?: () => void;
  onRunSleepCycle: () => void;
}

const PROVIDER_SHORT: Record<string, string> = {
  antigravity: 'AGY',
  codex: 'GPT',
  openai_compat: 'API',
  simulator: 'SIM',
};

export const Sidebar: React.FC<SidebarProps> = ({
  threads,
  categories,
  providers,
  selectedThreadId,
  activeRuns,
  sleepRunning,
  onSelectThread,
  onReclassifyThread,
  onUpdateThread,
  onFoldThread,
  onDeleteThread,
  onNewSubThread,
  onImportConversations,
  onRunSleepCycle,
}) => {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [draggedThreadId, setDraggedThreadId] = useState<string | null>(null);
  const [dropCatSlug, setDropCatSlug] = useState<string | null>(null);
  const [dropFlashSlug, setDropFlashSlug] = useState<string | null>(null);

  // 3-Level Context / Action Menu state for any sub-thread row
  const [ctxMenu, setCtxMenu] = useState<{
    thread: ThreadItem;
    anchorEl?: HTMLElement | null;
    anchorPoint?: { x: number; y: number } | null;
  } | null>(null);

  const rowRefs = useRef<Map<string, HTMLElement>>(new Map());
  const setRowRef = useCallback((id: string, el: HTMLElement | null) => {
    if (el) rowRefs.current.set(id, el);
    else rowRefs.current.delete(id);
  }, []);

  // 1:1 Obsidian Prism Floating Selection Glide Pill on thread switch
  const handleSelectWithGlide = useCallback(
    (nextId: string) => {
      if (nextId !== selectedThreadId) {
        const fromEl = rowRefs.current.get(selectedThreadId);
        const toEl = rowRefs.current.get(nextId);
        if (fromEl && toEl) {
          const fr = fromEl.getBoundingClientRect();
          const tr = toEl.getBoundingClientRect();
          triggerSidebarGlide(
            { left: fr.left, top: fr.top, width: fr.width, height: fr.height },
            { left: tr.left, top: tr.top, width: tr.width, height: tr.height },
            {
              targetRunning: activeRuns.has(nextId),
              fromRunning: activeRuns.has(selectedThreadId),
            }
          );
        }
      }
      onSelectThread(nextId);
    },
    [selectedThreadId, activeRuns, onSelectThread]
  );

  const catMap = useMemo(() => {
    const map = new Map<string, CategoryItem>();
    for (const c of categories) map.set(c.slug, c);
    return map;
  }, [categories]);

  const mainThread = useMemo(() => threads.find((t) => t.kind === 'main'), [threads]);
  const allSubThreads = useMemo(() => threads.filter((t) => t.kind === 'sub'), [threads]);
  const subThreads = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allSubThreads.filter((t) => {
      if (!q) return true;
      const catName = (catMap.get(t.category)?.name || '').toLowerCase();
      return (
        t.title.toLowerCase().includes(q) ||
        t.goal.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        catName.includes(q) ||
        t.tags.some((tg) => tg.toLowerCase().includes(q))
      );
    });
  }, [allSubThreads, query, catMap]);

  const grouped = useMemo(() => {
    const groups = new Map<string, ThreadItem[]>();
    for (const t of subThreads) {
      const slug = t.category || 'general';
      if (!groups.has(slug)) groups.set(slug, []);
      groups.get(slug)!.push(t);
    }
    if (draggedThreadId) {
      for (const c of categories) {
        if (!groups.has(c.slug)) groups.set(c.slug, []);
      }
    }
    for (const items of groups.values()) {
      items.sort((a, b) => {
        const aRun = activeRuns.has(a.id) || a.status === 'running' ? 1 : 0;
        const bRun = activeRuns.has(b.id) || b.status === 'running' ? 1 : 0;
        if (aRun !== bRun) return bRun - aRun;
        const aPin = a.pinned ? 1 : 0;
        const bPin = b.pinned ? 1 : 0;
        if (aPin !== bPin) return bPin - aPin;
        return String(b.last_activity_at || '').localeCompare(String(a.last_activity_at || ''));
      });
    }
    return [...groups.entries()].sort((a, b) => {
      const oa = catMap.get(a[0])?.sort_order ?? 80;
      const ob = catMap.get(b[0])?.sort_order ?? 80;
      return oa - ob;
    });
  }, [subThreads, catMap, categories, draggedThreadId, activeRuns]);

  const allGroupsCollapsed = useMemo(
    () => grouped.length > 0 && grouped.every(([slug]) => Boolean(collapsed[slug])),
    [grouped, collapsed]
  );

  // Auto-expand category if user jumps to a sub-thread from Command Palette / Board / Memory Studio
  useEffect(() => {
    if (!selectedThreadId || selectedThreadId === 'main') return;
    const target = allSubThreads.find((t) => t.id === selectedThreadId);
    if (!target) return;
    const slug = target.category || 'general';
    setCollapsed((prev) => (prev[slug] ? { ...prev, [slug]: false } : prev));
  }, [selectedThreadId, allSubThreads]);

  const toggleAllGroups = useCallback(() => {
    if (allGroupsCollapsed) {
      setCollapsed({});
    } else {
      const next: Record<string, boolean> = {};
      for (const [slug] of grouped) next[slug] = true;
      setCollapsed(next);
    }
  }, [allGroupsCollapsed, grouped]);

  const mainRunning = mainThread ? activeRuns.has(mainThread.id) || mainThread.status === 'running' : false;

  // Build authentic L1 -> L2 -> L3 Cascading Menu for the selected sub-thread!
  const threadCtxItems = useMemo((): CascadeMenuItem[] => {
    if (!ctxMenu) return [];
    const t = threads.find((v) => v.id === ctxMenu.thread.id) || ctxMenu.thread;
    const providerList = providers?.providers || [];

    // L2 -> L3: Provider -> Model Family / Exact Models
    const modelL2: CascadeMenuItem[] = providerList.map((p) => {
      const l3Items: CascadeMenuItem[] = [
        { id: `h-m-${p.id}`, type: 'header', label: `${p.name} · 选择模型 (L3)` },
      ];
      const choices = modelChoices(p, t.provider === p.id ? t.model : '');
      for (const { model: m, label, count } of choices) {
        const b = resolveModelBrand(p.id, m);
        l3Items.push({
          id: `m-${p.id}-${m}`,
          label, keepOpenOnSelect: count > 1,
          icon: <ModelGlyphCrystal brand={b} tier={resolveEffortTier(label)} size={14} inRow />,
          selected: t.provider === p.id && t.model === m,
          checked: t.provider === p.id && t.model === m,
          onSelect: () => onUpdateThread(t.id, { provider: p.id, model: m }),
        });
      }

      return {
        id: `p-${p.id}`,
        label: p.name,
        badge: `${choices.length}`,
        icon: <ModelGlyphCrystal brand={resolveModelBrand(p.id, p.default_model)} tier="high" size={14} inRow />,
        selected: t.provider === p.id,
        children: l3Items,
        footer: t.provider === p.id && effortLevels(p, t.model).length > 1
          ? <ModelEffort provider={p} model={t.model} title="子对话推理强度"
              onChange={(m) => onUpdateThread(t.id, { provider: p.id, model: m })} />
          : undefined,
        submenuWidth: 242,
      };
    });

    // L2 -> L3: Status & Priority
    const statusPriorityL2: CascadeMenuItem[] = [
      {
        id: 'sp-status',
        label: '修改任务状态',
        badge: t.status,
        children: [
          { id: 'st-h', type: 'header', label: '任务状态 (L3)' },
          ...(
            [
              ['queued', '排队中 · Queued'],
              ['running', '执行中 · Running'],
              ['idle', '待命 · Idle'],
              ['review', '待确认 · Review'],
              ['done', '已完成 · Done'],
              ['archived', '历史原对话 · Archived'],
            ] as const
          ).map(([val, lbl]) => ({
            id: `st-${val}`,
            label: lbl,
            selected: t.status === val,
            checked: t.status === val,
            onSelect: () => onUpdateThread(t.id, { status: val }),
          })),
        ],
      },
      {
        id: 'sp-prio',
        label: '调整优先级',
        badge: t.priority,
        children: [
          { id: 'pr-h', type: 'header', label: '优先级 (L3)' },
          ...(
            [
              ['P0', 'P0 · 紧急高优'],
              ['P1', 'P1 · 重要任务'],
              ['P2', 'P2 · 常规排期'],
            ] as const
          ).map(([val, lbl]) => ({
            id: `pr-${val}`,
            label: lbl,
            selected: t.priority === val,
            checked: t.priority === val,
            onSelect: () => onUpdateThread(t.id, { priority: val }),
          })),
        ],
      },
    ];

    return [
      { id: 'ctx-open', label: '打开并聚焦该子对话', icon: <Sparkles size={13.5} />, onSelect: () => handleSelectWithGlide(t.id) },
      { id: 'ctx-sep-1', type: 'separator' },
      {
        id: 'ctx-move',
        label: '移动到分类分区',
        badge: catMap.get(t.category)?.name || t.category,
        icon: <FolderInput size={13.5} />,
        children: [
          { id: 'cat-h', type: 'header', label: '目标分类分区 (L2)' },
          ...categories.map((c) => ({
            id: `cat-${c.slug}`,
            label: c.name,
            sublabel: c.description,
            swatch: c.color,
            selected: t.category === c.slug,
            checked: t.category === c.slug,
            onSelect: () => {
              onReclassifyThread(t.id, c.slug);
              setDropFlashSlug(c.slug);
              window.setTimeout(() => setDropFlashSlug((cur) => (cur === c.slug ? null : cur)), 700);
            },
          })),
        ],
        submenuWidth: 226,
      },
      {
        id: 'ctx-model',
        label: '切换通道与模型',
        badge: PROVIDER_SHORT[t.provider] || t.provider,
        icon: <Cpu size={13.5} />,
        children: [
          { id: 'prov-h', type: 'header', label: '模型通道 (L2 → L3)' },
          ...modelL2,
        ],
        submenuWidth: 228,
      },
      {
        id: 'ctx-sp',
        label: '状态与优先级',
        badge: t.priority,
        icon: <Sliders size={13.5} />,
        children: statusPriorityL2,
        submenuWidth: 204,
      },
      { id: 'ctx-sep-2', type: 'separator' },
      {
        id: 'ctx-fold',
        label: 'Context-Folding 折叠回主控',
        icon: <GitBranch size={13.5} />,
        onSelect: () => onFoldThread(t.id),
      },
      {
        id: 'ctx-del',
        label: '删除该子对话',
        danger: true,
        icon: <Trash2 size={13.5} />,
        onSelect: () => onDeleteThread(t.id),
      },
    ];
  }, [ctxMenu, threads, providers, categories, catMap, handleSelectWithGlide, onReclassifyThread, onUpdateThread, onFoldThread, onDeleteThread]);

  return (
    <aside className="sidebar" aria-label="对话导航与分类子对话">
      {/* Perpetual Main Core Card */}
      {mainThread && (
        <button
          ref={(el) => setRowRef('main', el)}
          type="button"
          className={`main-thread-card prism-rim-card ${selectedThreadId === 'main' ? 'is-selected' : ''} ${
            mainRunning ? 'prism-running-ring' : ''
          }`}
          onClick={() => handleSelectWithGlide('main')}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 650, fontSize: 13 }}>
              {mainRunning ? <StatusLoadingSpinner size={15} /> : <Sparkles size={14} color="var(--primary)" />}
              永续主控中枢
            </span>
            <span className={`mini-chip ${mainRunning ? 'is-running' : 'is-agy'}`}>
              <span className={`status-dot ${mainRunning ? 'is-running' : 'is-online'}`} />
              {mainRunning ? '编排中' : PROVIDER_SHORT[mainThread.provider] || 'AGY'}
            </span>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--fg-muted)', marginTop: 4, lineHeight: 1.42 }}>
            单入口永久对话 · 自动拆解分类子对话 · LCM 无损记忆
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 7, fontSize: 10.5, color: 'var(--fg-muted)' }}>
            <span>消息 {mainThread.message_count}</span>
            <span>·</span>
            <span>DAG {mainThread.summary_count}</span>
            <span>·</span>
            <span>子对话 {allSubThreads.length}</span>
          </div>
        </button>
      )}

      {/* Search, Import Other Agents & New Sub-Thread */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <div className="sidebar-search" style={{ flex: 1 }}>
          <Search size={13} color="var(--fg-muted)" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="筛选子对话（右键三层菜单 / 拖拽改分类）…"
            aria-label="筛选分类子对话"
          />
        </div>
        {onImportConversations && (
          <button
            type="button"
            className="prism-btn is-icon"
            data-testid="sidebar-import-agents-btn"
            onClick={onImportConversations}
            title="导入其他 Agent 对话（Antigravity / Codex / Claude Code / Cursor / 文件）"
            aria-label="导入其他 Agent 对话"
          >
            <FolderDown size={15} color="var(--primary)" />
          </button>
        )}
        <button
          type="button"
          className="prism-btn is-icon"
          onClick={onNewSubThread}
          title="手动新建分类子对话"
          aria-label="手动新建分类子对话"
        >
          <AnimPlusSpinIcon size={15} />
        </button>
      </div>

      {allSubThreads.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            padding: '0 4px',
            marginTop: -2,
            fontSize: 10.5,
            color: 'var(--fg-muted)',
          }}
        >
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
            {query.trim()
              ? `命中 ${subThreads.length} / ${allSubThreads.length} 条对话`
              : `全量分类对话 ${allSubThreads.length} · ${grouped.length} 类`}
          </span>
          <button
            type="button"
            className="prism-btn is-ghost"
            style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
            onClick={toggleAllGroups}
            title={allGroupsCollapsed ? '展开全部分类下的原始对话' : '一键折叠全部分类便于快速定位领域'}
          >
            {allGroupsCollapsed ? '全部展开' : '全部折叠'}
          </button>
        </div>
      )}

      {/* Auto-Organized Category Tree with Smooth Grid Accordion + Drag-to-Reclassify + 3-Level Context Menu */}
      <div className="sidebar-tree prism-scroll">
        {grouped.length === 0 ? (
          <div className="empty-state" style={{ padding: '20px 10px' }}>
            <Layers size={18} style={{ opacity: 0.5, marginBottom: 6 }} />
            <div>暂无子对话</div>
            <div style={{ fontSize: 11, marginTop: 4 }}>
              在主对话下达复合任务即可自动分发，或点击右上角 + 直接新建
            </div>
          </div>
        ) : (
          grouped.map(([slug, items]) => {
            const cat = catMap.get(slug);
            const isClosed = Boolean(collapsed[slug]) && !draggedThreadId;
            const runningInGroup = items.filter((t) => activeRuns.has(t.id) || t.status === 'running').length;
            const isDrop = dropCatSlug === slug;
            const isFlashing = dropFlashSlug === slug;
            return (
              <div
                key={slug}
                className={`cat-group ${isDrop ? 'is-drop-target' : ''}`}
                data-ag-prism-drop-flash={isFlashing ? '1' : undefined}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (draggedThreadId && dropCatSlug !== slug) setDropCatSlug(slug);
                }}
                onDragLeave={() => {
                  if (dropCatSlug === slug) setDropCatSlug(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (draggedThreadId) {
                    onReclassifyThread(draggedThreadId, slug);
                    setDropFlashSlug(slug);
                    window.setTimeout(() => setDropFlashSlug((cur) => (cur === slug ? null : cur)), 700);
                  }
                  setDraggedThreadId(null);
                  setDropCatSlug(null);
                }}
              >
                <button
                  type="button"
                  className="cat-group-header"
                  aria-expanded={!isClosed}
                  title={cat?.description || cat?.name || slug}
                  onClick={() => setCollapsed((prev) => ({ ...prev, [slug]: !prev[slug] }))}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span className="ag-prism-part-chev" data-collapsed={isClosed ? '1' : undefined}>
                      <ChevronRight size={13} />
                    </span>
                    <span className="cat-dot" style={{ background: cat?.color || 'var(--primary)' }} />
                    <span>{cat?.name || slug}</span>
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    {runningInGroup > 0 && <StatusLoadingSpinner size={13} subagent />}
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>{items.length}</span>
                  </span>
                </button>

                {/* 1:1 Obsidian Prism CSS Grid Accordion (`partitions-ui.js:45`) */}
                <div className="ag-prism-part-grid" data-collapsed={isClosed ? '1' : undefined}>
                  <div className="ag-prism-part-grid-inner">
                    {items.map((t) => {
                      const isRunning = activeRuns.has(t.id) || t.status === 'running';
                      const isSelected = selectedThreadId === t.id;
                      const isMenuOpen = ctxMenu?.thread.id === t.id;
                      return (
                        <div key={t.id} className="subthread-row-wrap">
                          <button
                            ref={(el) => setRowRef(t.id, el)}
                            type="button"
                            draggable
                            onDragStart={() => setDraggedThreadId(t.id)}
                            onDragEnd={() => {
                              setDraggedThreadId(null);
                              setDropCatSlug(null);
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setCtxMenu({
                                thread: t,
                                anchorPoint: { x: e.clientX, y: e.clientY },
                              });
                            }}
                            className={`subthread-row ${isSelected ? 'is-selected' : ''} ${
                              isRunning ? 'prism-running-ring is-running-row' : ''
                            }`}
                            onClick={() => handleSelectWithGlide(t.id)}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                              <span className="subthread-title">{t.title}</span>
                              {t.priority === 'P0' && <span className="mini-chip is-p0">P0</span>}
                            </div>
                            <div className="subthread-meta">
                              {isRunning ? (
                                <StatusLoadingSpinner size={13} subagent />
                              ) : (
                                <span
                                  className={`status-dot ${
                                    t.status === 'done' || t.status === 'archived'
                                      ? 'is-online'
                                      : t.status === 'review'
                                        ? 'is-warn'
                                        : ''
                                  }`}
                                />
                              )}
                              <span>
                                {isRunning
                                  ? '执行中'
                                  : t.status === 'archived'
                                    ? '原对话'
                                    : t.status === 'done'
                                      ? t.tags.includes('antigravity-import')
                                        ? '原对话'
                                        : '已折叠'
                                      : t.status === 'review'
                                        ? '待确认'
                                        : t.status === 'queued'
                                          ? '排队中'
                                          : '待命'}
                              </span>
                              <span>·</span>
                              <span
                                className={
                                  t.provider === 'codex'
                                    ? 'mini-chip is-codex'
                                    : t.provider === 'antigravity'
                                      ? 'mini-chip is-agy'
                                      : 'mini-chip'
                                }
                                style={{ padding: '0 5px', fontSize: 10 }}
                              >
                                {t.tags.includes('源:Cursor镜像')
                                  ? 'CSR'
                                  : PROVIDER_SHORT[t.provider] || t.provider}
                              </span>
                              <span style={{ marginLeft: 'auto', fontVariantNumeric: 'tabular-nums' }}>
                                {t.message_count} 条
                              </span>
                            </div>
                          </button>

                          <button
                            type="button"
                            className="subthread-more-btn"
                            aria-haspopup="menu"
                            aria-expanded={isMenuOpen}
                            title="更多操作（三级级联菜单：改分类 / 换模型 / 状态）"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCtxMenu({ thread: t, anchorEl: e.currentTarget });
                            }}
                          >
                            <AnimMoreDotsIcon size={13} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer: Sleep-Time Compute Consolidation Trigger */}
      <div className="sidebar-footer">
        <button
          type="button"
          className={`prism-btn ${sleepRunning ? 'prism-running-ring' : ''}`}
          style={{ width: '100%', justifyContent: 'space-between' }}
          onClick={onRunSleepCycle}
          disabled={sleepRunning}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {sleepRunning ? <StatusLoadingSpinner size={14} /> : <Moon size={13} color="var(--prism-iris)" />}
            {sleepRunning ? 'Sleep-Time 整理中…' : 'Letta Sleep-Time 整理'}
          </span>
          <span style={{ fontSize: 10.5, color: 'var(--fg-muted)' }}>DAG+归类</span>
        </button>
      </div>

      {/* 1:1 3-Level Cascading Context Menu for Sub-Threads */}
      <PrismCascadeMenu
        open={Boolean(ctxMenu)}
        onClose={() => setCtxMenu(null)}
        anchorEl={ctxMenu?.anchorEl}
        anchorPoint={ctxMenu?.anchorPoint}
        variant={ctxMenu?.anchorPoint ? 'context' : 'dropdown'}
        preferredPlacement="bottom-start"
        minWidth={220}
        ariaLabel="子对话三级操作菜单"
        header={
          ctxMenu ? (
            <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {ctxMenu.thread.title}
              </span>
              <span className="mini-chip">{ctxMenu.thread.priority}</span>
            </span>
          ) : undefined
        }
        items={threadCtxItems}
      />
    </aside>
  );
};
