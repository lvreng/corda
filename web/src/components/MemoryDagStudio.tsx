import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  Brain,
  Check,
  Copy,
  Database,
  FileText,
  GitFork,
  Layers,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { api } from '../api';
import type {
  CoreMemoryBlock,
  DagOverview,
  MemoryCategoryMeta,
  MemoryItem,
  MessageItem,
  SummaryNode,
  ThreadItem,
} from '../types';

interface MemoryDagStudioProps {
  coreBlocks: CoreMemoryBlock[];
  memories: MemoryItem[];
  memoryCategories: MemoryCategoryMeta[];
  dag: DagOverview;
  threads: ThreadItem[];
  onSaveCoreBlock: (key: string, content: string, label?: string, description?: string) => Promise<void>;
  onCreateMemory: (payload: {
    category: string;
    domain: string;
    title: string;
    content: string;
    tags: string[];
    supersedes_id?: string | null;
    pinned?: boolean;
  }) => Promise<void>;
  onPinMemory: (id: string) => Promise<void>;
  onArchiveMemory: (id: string) => Promise<void>;
  onCompactThread: (threadId: string) => Promise<void>;
  onSelectThread: (threadId: string) => void;
}

export const MemoryDagStudio: React.FC<MemoryDagStudioProps> = ({
  coreBlocks,
  memories,
  memoryCategories,
  dag,
  threads,
  onSaveCoreBlock,
  onCreateMemory,
  onPinMemory,
  onArchiveMemory,
  onCompactThread,
  onSelectThread,
}) => {
  const [subTab, setSubTab] = useState<'vault' | 'core' | 'dag' | 'markdown'>('vault');
  const [catFilter, setCatFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'active' | 'all' | 'superseded'>('active');
  const [grepQuery, setGrepQuery] = useState('');
  const [grepResult, setGrepResult] = useState<{
    query: string;
    memories: MemoryItem[];
    summaries: Array<Record<string, unknown>>;
    messages: Array<MessageItem & { thread_title?: string }>;
  } | null>(null);

  // Add / Supersede Memory Form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newMemCat, setNewMemCat] = useState('decision');
  const [newMemDomain, setNewMemDomain] = useState('workspace');
  const [newMemTitle, setNewMemTitle] = useState('');
  const [newMemContent, setNewMemContent] = useState('');
  const [newMemTags, setNewMemTags] = useState('');
  const [newMemSupersedes, setNewMemSupersedes] = useState('');

  // Letta Core Memory Drafts + New Custom Block
  const [coreDrafts, setCoreDrafts] = useState<Record<string, string>>({});
  const [savedCoreKey, setSavedCoreKey] = useState<string | null>(null);
  const [showAddCore, setShowAddCore] = useState(false);
  const [newCoreKey, setNewCoreKey] = useState('');
  const [newCoreLabel, setNewCoreLabel] = useState('');
  const [newCoreContent, setNewCoreContent] = useState('');

  // LCM DAG Inspector
  const [dagThreadFilter, setDagThreadFilter] = useState<string>('all');
  const [threadDagData, setThreadDagData] = useState<DagOverview | null>(null);
  const [selectedSummary, setSelectedSummary] = useState<SummaryNode | null>(null);
  const [expandedData, setExpandedData] = useState<{
    summary: Record<string, unknown>;
    traversed_summaries: Array<Record<string, unknown>>;
    messages: MessageItem[];
  } | null>(null);
  const [expanding, setExpanding] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  // MEMORY.md live mirror
  const [mirrorMd, setMirrorMd] = useState('');

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const b of coreBlocks) next[b.block_key] = b.content;
    setCoreDrafts(next);
  }, [coreBlocks]);

  useEffect(() => {
    if (subTab === 'markdown') {
      api.getMemoryMarkdown().then((r) => setMirrorMd(r.markdown)).catch(() => {});
    }
  }, [subTab, memories.length, coreBlocks]);

  const catMetaMap = useMemo(() => {
    const m = new Map<string, MemoryCategoryMeta>();
    for (const c of memoryCategories) m.set(c.key, c);
    return m;
  }, [memoryCategories]);

  const filteredMemories = useMemo(() => {
    return memories.filter((m) => {
      if (statusFilter === 'active' && m.status !== 'active') return false;
      if (statusFilter === 'superseded' && m.status !== 'superseded') return false;
      if (statusFilter === 'all' && m.status === 'archived') return false;
      if (catFilter !== 'all' && m.category !== catFilter) return false;
      return true;
    });
  }, [memories, catFilter, statusFilter]);

  const handleGrep = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = grepQuery.trim();
    if (!q) {
      setGrepResult(null);
      return;
    }
    const res = await api.lcmGrep(q, 'all');
    setGrepResult(res);
  };

  const handleExpandSummary = async (node: SummaryNode) => {
    setSelectedSummary(node);
    setExpanding(true);
    try {
      const res = await api.lcmExpand(node.id);
      setExpandedData(res);
    } finally {
      setExpanding(false);
    }
  };

  useEffect(() => {
    if (subTab !== 'dag' || dagThreadFilter === 'all') {
      setThreadDagData(null);
      return;
    }
    let cancelled = false;
    api
      .getDag(dagThreadFilter)
      .then((res) => {
        if (!cancelled) setThreadDagData(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [subTab, dagThreadFilter]);

  const activeDag = dagThreadFilter === 'all' ? dag : threadDagData || dag;

  const dagByDepth = useMemo(() => {
    const list =
      dagThreadFilter === 'all'
        ? activeDag.summaries
        : activeDag.summaries.filter((s) => s.thread_id === dagThreadFilter);
    const map = new Map<number, SummaryNode[]>();
    for (const s of list) {
      if (!map.has(s.depth)) map.set(s.depth, []);
      map.get(s.depth)!.push(s);
    }
    return [...map.entries()].sort((a, b) => b[0] - a[0]);
  }, [activeDag.summaries, dagThreadFilter]);

  const startSupersede = (m: MemoryItem) => {
    setNewMemCat(m.category);
    setNewMemDomain(m.domain);
    setNewMemTitle(`${m.title}（更新版）`);
    setNewMemContent(m.content);
    setNewMemTags(m.tags.join(', '));
    setNewMemSupersedes(m.id);
    setShowAddForm(true);
  };

  const handleAddMemorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemTitle.trim() || !newMemContent.trim()) return;
    await onCreateMemory({
      category: newMemCat,
      domain: newMemDomain.trim() || 'general',
      title: newMemTitle.trim(),
      content: newMemContent.trim(),
      tags: newMemTags
        .split(/[,，\s]+/)
        .map((x) => x.trim())
        .filter(Boolean),
      supersedes_id: newMemSupersedes.trim() || null,
    });
    setNewMemTitle('');
    setNewMemContent('');
    setNewMemTags('');
    setNewMemSupersedes('');
    setShowAddForm(false);
  };

  const handleCreateCoreBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = newCoreKey.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
    if (!key || !newCoreContent.trim()) return;
    await onSaveCoreBlock(key, newCoreContent.trim(), newCoreLabel.trim() || key, '自定义常驻核心记忆块');
    setNewCoreKey('');
    setNewCoreLabel('');
    setNewCoreContent('');
    setShowAddCore(false);
  };

  return (
    <section className="studio-container prism-scroll" aria-label="记忆中枢与 Lossless-Claw 无损回溯引擎">
      {/* Studio Header & Sub-Tabs */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 700 }}>
            <Database size={16} color="var(--prism-iris)" />
            共享记忆中枢 & Lossless-Claw 无损回溯引擎
          </div>
          <div style={{ fontSize: 12, color: 'var(--fg-muted)', marginTop: 2 }}>
            Letta Core Memory 常驻块 · 分类共享记忆（支持冲突取代 `supersedes_id`）· CJK FTS5 全局检索 · 多层摘要 DAG 还原原始消息
          </div>
        </div>

        <div className="nav-segmented">
          <button
            type="button"
            className={`nav-tab ${subTab === 'vault' ? 'is-active' : ''}`}
            onClick={() => setSubTab('vault')}
          >
            <BookOpen size={13} /> 分类记忆库
            <span className="nav-tab-badge">{memories.filter((m) => m.status === 'active').length}</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${subTab === 'core' ? 'is-active' : ''}`}
            onClick={() => setSubTab('core')}
          >
            <Brain size={13} /> Letta Core
            <span className="nav-tab-badge">{coreBlocks.length}</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${subTab === 'dag' ? 'is-active' : ''}`}
            onClick={() => setSubTab('dag')}
          >
            <GitFork size={13} /> LCM 无损 DAG
            <span className="nav-tab-badge">{dag.stats.summary_nodes}</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${subTab === 'markdown' ? 'is-active' : ''}`}
            onClick={() => setSubTab('markdown')}
          >
            <FileText size={13} /> MEMORY.md
          </button>
        </div>
      </div>

      {/* TAB 1: Categorized Shared Memory Vault + CJK FTS5 lcm_grep */}
      {subTab === 'vault' && (
        <>
          <form onSubmit={handleGrep} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <div className="sidebar-search" style={{ flex: 1, minWidth: 260, height: 35 }}>
              <Search size={14} color="var(--primary)" />
              <input
                type="search"
                value={grepQuery}
                onChange={(e) => {
                  setGrepQuery(e.target.value);
                  if (!e.target.value.trim()) setGrepResult(null);
                }}
                placeholder="输入中/英/代码关键词执行 lcm_grep（同时检索共享记忆、DAG 摘要与全部原始消息）…"
              />
            </div>
            <button type="submit" className="prism-btn is-primary" style={{ height: 35 }}>
              <Search size={13} /> 全局无损检索
            </button>
            <button
              type="button"
              className="prism-btn"
              style={{ height: 35 }}
              onClick={() => {
                setNewMemSupersedes('');
                setShowAddForm((v) => !v);
              }}
            >
              <Plus size={14} /> 录入分类记忆
            </button>
          </form>

          {/* lcm_grep Cross-Layer Results */}
          {grepResult && (
            <div
              style={{
                padding: 14,
                borderRadius: 13,
                border: '1px solid var(--chip-run-bd)',
                background: 'var(--panel-bg)',
                boxShadow: 'var(--surface-shadow)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 650, fontSize: 13 }}>
                  ✦ `lcm_grep` 检索「{grepResult.query}」：命中 {grepResult.memories.length} 记忆 ·{' '}
                  {grepResult.summaries.length} DAG 摘要 · {grepResult.messages.length} 原始消息
                </span>
                <button type="button" className="prism-btn is-ghost" onClick={() => setGrepResult(null)}>
                  清除检索
                </button>
              </div>
              {grepResult.messages.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 11.5, color: 'var(--primary)', fontWeight: 650 }}>
                    命中原始不可变消息（Ground Truth）
                  </div>
                  {grepResult.messages.slice(0, 6).map((msg) => (
                    <div
                      key={msg.id}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 9,
                        background: 'var(--tonal-1)',
                        border: '1px solid var(--border-1)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 10,
                        alignItems: 'center',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
                          {msg.thread_title || msg.thread_id} · #{msg.seq} · {msg.role}
                        </div>
                        <div style={{ fontSize: 12, marginTop: 2 }}>{msg.content.slice(0, 220)}</div>
                      </div>
                      <button
                        type="button"
                        className="prism-btn"
                        style={{ height: 26, flexShrink: 0 }}
                        onClick={() => onSelectThread(msg.thread_id)}
                      >
                        定位对话
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Add / Supersede Memory Form */}
          {showAddForm && (
            <form
              onSubmit={handleAddMemorySubmit}
              style={{
                padding: 14,
                borderRadius: 13,
                border: '1px solid var(--border-2)',
                background: 'var(--card)',
                boxShadow: 'var(--surface-shadow)',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: 10,
              }}
            >
              <div className="form-field">
                <label>记忆分类</label>
                <select
                  className="prism-select"
                  style={{ height: 34 }}
                  value={newMemCat}
                  onChange={(e) => setNewMemCat(e.target.value)}
                >
                  {memoryCategories.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label} ({c.key})
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label>所属领域 / 项目域</label>
                <input
                  className="prism-input"
                  value={newMemDomain}
                  onChange={(e) => setNewMemDomain(e.target.value)}
                  placeholder="如：corda / architecture / personal"
                />
              </div>
              <div className="form-field">
                <label>标签（逗号或空格分隔）</label>
                <input
                  className="prism-input"
                  value={newMemTags}
                  onChange={(e) => setNewMemTags(e.target.value)}
                  placeholder="晶曜浅色, LCM, 偏好"
                />
              </div>
              <div className="form-field">
                <label>取代旧记忆 ID（可选 · supersedes_id）</label>
                <input
                  className="prism-input mono"
                  value={newMemSupersedes}
                  onChange={(e) => setNewMemSupersedes(e.target.value)}
                  placeholder="mem_xxxx（留空则新建）"
                />
              </div>
              <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                <label>记忆标题</label>
                <input
                  className="prism-input"
                  required
                  value={newMemTitle}
                  onChange={(e) => setNewMemTitle(e.target.value)}
                  placeholder="简明概括这条长期记忆结论"
                />
              </div>
              <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                <label>记忆正文（将自动脱敏并同步写入 MEMORY.md）</label>
                <textarea
                  className="prism-textarea"
                  required
                  value={newMemContent}
                  onChange={(e) => setNewMemContent(e.target.value)}
                  placeholder="填写可复用的决策、架构约束、避坑步骤或用户偏好…"
                />
              </div>
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="prism-btn" onClick={() => setShowAddForm(false)}>
                  取消
                </button>
                <button type="submit" className="prism-btn is-primary">
                  {newMemSupersedes ? '保存并取代旧结论' : '保存并同步索引'}
                </button>
              </div>
            </form>
          )}

          {/* Category Filter Pills */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`prism-btn ${catFilter === 'all' ? 'is-primary' : ''}`}
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() => setCatFilter('all')}
              >
                全部分类
              </button>
              {memoryCategories.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  className="prism-btn"
                  style={{
                    height: 26,
                    fontSize: 11.5,
                    borderColor: catFilter === c.key ? c.color : undefined,
                    background: catFilter === c.key ? `color-mix(in srgb, ${c.color} 18%, var(--tonal-2))` : undefined,
                  }}
                  onClick={() => setCatFilter(c.key)}
                >
                  <span className="cat-dot" style={{ background: c.color }} />
                  {c.label}
                </button>
              ))}
            </div>

            <select
              className="prism-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'active' | 'all' | 'superseded')}
            >
              <option value="active">仅活跃记忆 (Active)</option>
              <option value="all">含已被取代的历史版本</option>
              <option value="superseded">仅已被取代 (Superseded)</option>
            </select>
          </div>

          {/* Memory Cards */}
          {filteredMemories.length === 0 ? (
            <div className="empty-state">当前筛选条件下暂无记忆条目。</div>
          ) : (
            <div className="memory-cards-grid">
              {filteredMemories.map((m) => {
                const cMeta = catMetaMap.get(m.category);
                return (
                  <article
                    key={m.id}
                    className={`memory-card prism-rim-card ${m.status === 'superseded' ? 'is-superseded' : ''}`}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span className="mini-chip" style={{ borderColor: cMeta?.color }}>
                        <span className="cat-dot" style={{ background: cMeta?.color || 'var(--primary)' }} />
                        {cMeta?.label || m.category}
                      </span>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <span className="mini-chip mono" style={{ fontSize: 10 }}>
                          {m.id}
                        </span>
                        {m.status === 'active' && (
                          <button
                            type="button"
                            className="prism-btn is-icon is-ghost"
                            style={{ width: 24, height: 24 }}
                            title="以新结论取代此记忆 (Supersede)"
                            onClick={() => startSupersede(m)}
                          >
                            <RefreshCw size={11} color="var(--fg-muted)" />
                          </button>
                        )}
                        <button
                          type="button"
                          className="prism-btn is-icon is-ghost"
                          style={{ width: 24, height: 24 }}
                          title={m.pinned ? '取消置顶' : '置顶常驻索引'}
                          onClick={() => onPinMemory(m.id)}
                        >
                          <Pin size={12} color={m.pinned ? 'var(--prism-amber)' : 'var(--fg-muted)'} />
                        </button>
                        <button
                          type="button"
                          className="prism-btn is-icon is-ghost"
                          style={{ width: 24, height: 24 }}
                          title="归档移除"
                          onClick={() => onArchiveMemory(m.id)}
                        >
                          <Archive size={12} color="var(--fg-muted)" />
                        </button>
                      </div>
                    </div>

                    <div style={{ fontWeight: 650, fontSize: 13 }}>{m.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--fg-secondary)', lineHeight: 1.56, whiteSpace: 'pre-wrap' }}>
                      {m.content}
                    </div>

                    {(m.supersedes_id || m.superseded_by_id) && (
                      <div style={{ fontSize: 11, color: 'var(--prism-amber)', fontWeight: 550 }} className="mono">
                        {m.supersedes_id && `↻ 取代旧记忆 ${m.supersedes_id}`}
                        {m.superseded_by_id && ` · 已被 ${m.superseded_by_id} 取代`}
                      </div>
                    )}

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 'auto', paddingTop: 6 }}>
                      <span className="mini-chip">{m.domain}</span>
                      {m.tags.map((tg) => (
                        <span key={tg} className="mini-chip">
                          #{tg}
                        </span>
                      ))}
                      {m.source_thread_id && (
                        <button
                          type="button"
                          className="mini-chip is-running"
                          style={{ marginLeft: 'auto' }}
                          onClick={() => onSelectThread(m.source_thread_id!)}
                        >
                          溯源对话 →
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* TAB 2: Letta Core Memory Blocks */}
      {subTab === 'core' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className="prism-btn" onClick={() => setShowAddCore((v) => !v)}>
              <Plus size={14} /> 新增自定义 Core Memory 块
            </button>
          </div>

          {showAddCore && (
            <form
              onSubmit={handleCreateCoreBlock}
              style={{
                padding: 14,
                borderRadius: 13,
                border: '1px solid var(--border-2)',
                background: 'var(--card)',
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 10,
              }}
            >
              <div className="form-field">
                <label>块标识 Key（英文/下划线）</label>
                <input
                  className="prism-input mono"
                  required
                  value={newCoreKey}
                  onChange={(e) => setNewCoreKey(e.target.value)}
                  placeholder="例如：project_rules"
                />
              </div>
              <div className="form-field">
                <label>显示标题</label>
                <input
                  className="prism-input"
                  value={newCoreLabel}
                  onChange={(e) => setNewCoreLabel(e.target.value)}
                  placeholder="例如：项目编码约束 · Rules"
                />
              </div>
              <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                <label>常驻上下文内容</label>
                <textarea
                  className="prism-textarea"
                  required
                  value={newCoreContent}
                  onChange={(e) => setNewCoreContent(e.target.value)}
                  placeholder="该内容将始终注入主控与子对话的系统上下文中…"
                />
              </div>
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="prism-btn" onClick={() => setShowAddCore(false)}>
                  取消
                </button>
                <button type="submit" className="prism-btn is-primary">
                  创建常驻记忆块
                </button>
              </div>
            </form>
          )}

          <div className="core-blocks-grid">
            {coreBlocks.map((b) => {
              const val = coreDrafts[b.block_key] ?? b.content;
              const pct = Math.min(100, Math.round((val.length / b.char_limit) * 100));
              const dirty = val !== b.content;
              return (
                <div key={b.block_key} className="core-block-card prism-rim-card">
                  <div>
                    <div style={{ fontWeight: 650, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Sparkles size={13} color="var(--primary)" />
                      {b.label}
                      <span className="mini-chip mono">&lt;{b.block_key}&gt;</span>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--fg-muted)', marginTop: 2 }}>{b.description}</div>
                  </div>

                  <textarea
                    className="core-block-textarea prism-scroll"
                    value={val}
                    maxLength={b.char_limit}
                    onChange={(e) => setCoreDrafts((p) => ({ ...p, [b.block_key]: e.target.value }))}
                  />

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5 }}>
                    <span style={{ color: 'var(--fg-muted)' }} className="mono">
                      {val.length} / {b.char_limit} chars ({pct}%) · 更新自 {b.updated_by}
                    </span>
                    <button
                      type="button"
                      className={`prism-btn ${dirty ? 'is-primary' : ''}`}
                      style={{ height: 27 }}
                      disabled={!dirty}
                      onClick={async () => {
                        await onSaveCoreBlock(b.block_key, val, b.label);
                        setSavedCoreKey(b.block_key);
                        setTimeout(() => setSavedCoreKey(null), 1600);
                      }}
                    >
                      {savedCoreKey === b.block_key ? (
                        <>
                          <Check size={12} /> 已保存
                        </>
                      ) : (
                        '保存修改'
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* TAB 3: Lossless-Claw Interactive DAG Pyramid */}
      {subTab === 'dag' && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <select
                className="prism-select"
                value={dagThreadFilter}
                onChange={(e) => setDagThreadFilter(e.target.value)}
              >
                <option value="all">全部对话的 DAG ({dag.stats.summary_nodes} 节点)</option>
                {threads.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.kind === 'main' ? '✦ ' : ''}
                    {t.title} ({t.summary_count} 摘要 / {t.message_count} 原文)
                  </option>
                ))}
              </select>
              <span className="mini-chip">不可变原文库：{activeDag.stats.total_messages} 条</span>
              <span className="mini-chip">已纳入 DAG：{activeDag.stats.compacted_messages} 条</span>
              <span className="mini-chip">最大层深：Depth {activeDag.stats.max_depth}</span>
            </div>

            <button
              type="button"
              className="prism-btn is-primary"
              onClick={() => onCompactThread(dagThreadFilter === 'all' ? 'main' : dagThreadFilter)}
            >
              <Layers size={13} /> 立即执行无损折叠 (LCM Compact)
            </button>
          </div>

          <div className="dag-pyramid-layout">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {dagByDepth.length === 0 ? (
                <div className="empty-state">
                  <GitFork size={20} style={{ opacity: 0.5, marginBottom: 6 }} />
                  <div>尚未生成 DAG 摘要节点</div>
                  <div style={{ fontSize: 11.5, marginTop: 4 }}>
                    当对话积累超过阈值时会自动折叠（或点击右上角「立即执行无损折叠」手动生成），所有原始消息永久保留。
                  </div>
                </div>
              ) : (
                dagByDepth.map(([depth, nodes]) => (
                  <div key={depth} className="dag-depth-tier">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span
                        style={{
                          fontWeight: 650,
                          fontSize: 12.5,
                          color: depth > 0 ? 'var(--prism-iris)' : 'var(--primary)',
                        }}
                      >
                        {depth === 0
                          ? 'Depth 0 · 叶子摘要层（直接指向原始不可变消息）'
                          : `Depth ${depth} · 高层聚合摘要（由下层节点无损升层聚合）`}
                      </span>
                      <span className="mini-chip">{nodes.length} 节点</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 8 }}>
                      {nodes.map((node) => (
                        <button
                          key={node.id}
                          type="button"
                          className={`dag-node-card prism-rim-card ${selectedSummary?.id === node.id ? 'is-selected' : ''}`}
                          onClick={() => handleExpandSummary(node)}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                            <span className="mini-chip mono" style={{ fontSize: 10 }}>
                              {node.id}
                            </span>
                            <span className="mini-chip is-done">-{node.compression_pct}% tok</span>
                          </div>
                          <div style={{ fontWeight: 650, fontSize: 12.5, marginBottom: 4 }}>{node.title}</div>
                          <div style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
                            覆盖 {node.child_count} 个子节点 · {node.token_estimate} / {node.source_token_total} tok
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Right: Lossless Verbatim Drill-Down Inspector */}
            <div
              style={{
                padding: 14,
                borderRadius: 14,
                border: '1px solid var(--border-2)',
                background: 'var(--card)',
                boxShadow: 'var(--surface-shadow)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontWeight: 650, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Database size={14} color="var(--primary)" />
                `lcm_expand` 原始消息无损回溯器
              </div>
              {!selectedSummary ? (
                <div style={{ fontSize: 12, color: 'var(--fg-muted)', lineHeight: 1.6 }}>
                  点击左侧任意 DAG 摘要节点，沿指针向下穿透全部子摘要，逐条还原 100% 原始不可变消息。
                </div>
              ) : expanding ? (
                <div style={{ fontSize: 12, color: 'var(--primary)' }}>正在沿 DAG 血缘链路无损展开原始消息…</div>
              ) : expandedData ? (
                <>
                  <div
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      background: 'var(--tonal-1)',
                      border: '1px solid var(--border-1)',
                    }}
                  >
                    <div style={{ fontWeight: 650, fontSize: 12.5 }}>{selectedSummary.title}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--fg-secondary)', whiteSpace: 'pre-wrap', marginTop: 5 }}>
                      {selectedSummary.content}
                    </div>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--prism-emerald)', fontWeight: 650 }}>
                    已还原 {expandedData.messages.length} 条不可变原始消息（穿透 {expandedData.traversed_summaries.length} 层节点）：
                  </div>
                  <div
                    style={{ display: 'flex', flexDirection: 'column', gap: 7, maxHeight: 420, overflowY: 'auto' }}
                    className="prism-scroll"
                  >
                    {expandedData.messages.map((m) => (
                      <div
                        key={m.id}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 9,
                          background: 'var(--tonal-1)',
                          border: '1px solid var(--border-1)',
                          fontSize: 12,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            fontSize: 10.5,
                            color: 'var(--fg-muted)',
                            marginBottom: 4,
                          }}
                        >
                          <span className="mono">
                            #{m.seq} · {m.role.toUpperCase()} · {m.token_estimate} tok
                          </span>
                          <button
                            type="button"
                            className="prism-btn is-ghost"
                            style={{ height: 20, padding: '0 5px', fontSize: 10.5 }}
                            onClick={() => {
                              navigator.clipboard?.writeText(m.content).catch(() => {});
                              setCopiedMsgId(m.id);
                              setTimeout(() => setCopiedMsgId(null), 1400);
                            }}
                          >
                            {copiedMsgId === m.id ? <Check size={10} /> : <Copy size={10} />}
                            {copiedMsgId === m.id ? '已复制' : '复制'}
                          </button>
                        </div>
                        <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.content}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </>
      )}

      {/* TAB 4: Live Human-Readable MEMORY.md Mirror */}
      {subTab === 'markdown' && (
        <div
          style={{
            padding: 16,
            borderRadius: 14,
            border: '1px solid var(--border-2)',
            background: 'var(--card)',
            boxShadow: 'var(--surface-shadow)',
          }}
        >
          <div style={{ fontSize: 12, color: 'var(--fg-muted)', marginBottom: 10 }}>
            自动实时镜像至本地 <code className="mono">data/memory/MEMORY.md</code> 与{' '}
            <code className="mono">data/memory/topics/*.md</code>（100% 人机共读透明文件，非黑盒）
          </div>
          <pre
            className="prism-scroll"
            style={{
              margin: 0,
              whiteSpace: 'pre-wrap',
              fontSize: 12.2,
              lineHeight: 1.66,
              color: 'var(--fg-secondary)',
            }}
          >
            {mirrorMd || '(暂无内容)'}
          </pre>
        </div>
      )}
    </section>
  );
};
