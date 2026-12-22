import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Download,
  FileText,
  FolderDown,
  FolderOpen,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  CategoryItem,
  DiscoverImportsResponse,
  ExternalAgentSourceId,
  ExternalConversationPreview,
  ThreadItem,
} from '../types';

interface ImportConversationsModalProps {
  open: boolean;
  categories: CategoryItem[];
  onClose: () => void;
  onImported: (threads: ThreadItem[], summary: string) => void;
  onOpenThread: (threadId: string) => void;
}

type SourceTab = 'all' | ExternalAgentSourceId;

function formatShortTime(iso?: string): string {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

export const ImportConversationsModal: React.FC<ImportConversationsModalProps> = ({
  open,
  categories,
  onClose,
  onImported,
  onOpenThread,
}) => {
  const dlgRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [sourceTab, setSourceTab] = useState<SourceTab>('all');
  const [data, setData] = useState<DiscoverImportsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [hideImported, setHideImported] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [targetCategory, setTargetCategory] = useState('');
  const [extractMemory, setExtractMemory] = useState(true);
  const [importing, setImporting] = useState(false);
  const [fullSyncing, setFullSyncing] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string; firstThreadId?: string } | null>(null);

  // Manual file / text import state
  const [fileName, setFileName] = useState('');
  const [fileContent, setFileContent] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  // Safari fallback for closedby="any"
  useEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg || 'closedBy' in HTMLDialogElement.prototype) return;
    let downOutside = false;
    const isOut = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      downOutside = isOut(e);
    };
    const onUp = (e: PointerEvent) => {
      if (downOutside && isOut(e)) dlg.close();
    };
    dlg.addEventListener('pointerdown', onDown);
    dlg.addEventListener('pointerup', onUp);
    return () => {
      dlg.removeEventListener('pointerdown', onDown);
      dlg.removeEventListener('pointerup', onUp);
    };
  }, []);

  const loadDiscovered = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.discoverExternalImports({ source: 'all', limit: 320 });
      setData(res);
    } catch (err) {
      setFeedback({ ok: false, text: `扫描本机 Agent 会话失败：${(err as Error).message}` });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setFeedback(null);
      setSelectedKeys(new Set());
      loadDiscovered();
    }
  }, [open, loadDiscovered]);

  const itemKey = (it: ExternalConversationPreview) => `${it.source}:${it.external_id}`;

  const visibleItems = useMemo(() => {
    const raw = data?.items || [];
    const q = query.trim().toLowerCase();
    return raw.filter((it) => {
      if (sourceTab !== 'all' && sourceTab !== 'file' && it.source !== sourceTab) return false;
      if (hideImported && it.already_imported) return false;
      if (q) {
        const hay = `${it.title} ${it.preview} ${it.cwd} ${it.model} ${it.source_label}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, sourceTab, hideImported, query]);

  const allVisibleSelected =
    visibleItems.length > 0 && visibleItems.every((it) => selectedKeys.has(itemKey(it)));

  const toggleSelect = (it: ExternalConversationPreview) => {
    const k = itemKey(it);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const it of visibleItems) next.delete(itemKey(it));
      } else {
        for (const it of visibleItems.slice(0, 30)) next.add(itemKey(it));
      }
      return next;
    });
  };

  const handleImportSelected = async () => {
    const allItems = data?.items || [];
    const chosen = allItems.filter((it) => selectedKeys.has(itemKey(it)));
    if (chosen.length === 0) return;

    setImporting(true);
    setFeedback(null);
    try {
      const res = await api.importExternalConversations({
        items: chosen.map((it) => ({
          source: it.source,
          external_id: it.external_id,
          file_path: it.file_path,
        })),
        category: targetCategory || undefined,
        extract_memory: extractMemory,
      });
      const okThreads = (res.results || [])
        .map((r) => r.thread)
        .filter((t): t is ThreadItem => Boolean(t));
      const summary = `已导入 ${res.imported_count} 个外部 Agent 对话（新增 ${res.total_inserted_messages} 条消息${extractMemory ? '并沉淀共享记忆' : ''}）`;
      setFeedback({
        ok: res.ok,
        text: res.ok ? summary : res.error || '导入未完成',
        firstThreadId: okThreads[0]?.id,
      });
      if (res.ok) {
        setSelectedKeys(new Set());
        onImported(okThreads, summary);
        await loadDiscovered();
      }
    } catch (err) {
      setFeedback({ ok: false, text: `导入失败：${(err as Error).message}` });
    } finally {
      setImporting(false);
    }
  };

  const handleFullAntigravitySync = async () => {
    setFullSyncing(true);
    setFeedback(null);
    try {
      const res = await api.syncAntigravityFull();
      if (res.ok) {
        const totals = (res.manifest?.totals || {}) as Record<string, number>;
        const summary = totals.imported_conversations
          ? `Antigravity 全量增量同步完成：已汇聚 ${totals.imported_conversations} 条对话 / ${totals.total_messages || 0} 条消息`
          : 'Antigravity 全量增量同步完成';
        setFeedback({ ok: true, text: summary });
        onImported([], summary);
        await loadDiscovered();
      } else {
        setFeedback({ ok: false, text: res.error || 'Antigravity 全量同步失败' });
      }
    } catch (err) {
      setFeedback({ ok: false, text: `同步失败：${(err as Error).message}` });
    } finally {
      setFullSyncing(false);
    }
  };

  const readFileObj = (file: File) => {
    if (file.size > 10 * 1024 * 1024) {
      setFeedback({ ok: false, text: '单文件请控制在 10 MB 以内' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setFileName(file.name);
      setFileContent(String(reader.result || ''));
      setFeedback(null);
    };
    reader.onerror = () => setFeedback({ ok: false, text: '读取文件失败' });
    reader.readAsText(file, 'utf-8');
  };

  const handleImportFile = async () => {
    if (!fileContent.trim()) return;
    setImporting(true);
    setFeedback(null);
    try {
      const res = await api.importConversationFile({
        filename: fileName || 'pasted-conversation.md',
        content: fileContent,
        title: customTitle.trim() || undefined,
        category: targetCategory || undefined,
        extract_memory: extractMemory,
      });
      const okThreads = (res.results || [])
        .map((r) => r.thread)
        .filter((t): t is ThreadItem => Boolean(t));
      const summary = `已从文件导入 ${res.imported_count} 个对话（${res.total_inserted_messages} 条消息）`;
      setFeedback({
        ok: res.ok,
        text: res.ok ? summary : res.error || '解析导入失败',
        firstThreadId: okThreads[0]?.id,
      });
      if (res.ok) {
        setFileName('');
        setFileContent('');
        setCustomTitle('');
        onImported(okThreads, summary);
      }
    } catch (err) {
      setFeedback({ ok: false, text: `文件导入失败：${(err as Error).message}` });
    } finally {
      setImporting(false);
    }
  };

  const counts = data?.counts || {};
  const totalDiscovered = (counts.antigravity || 0) + (counts.codex || 0) + (counts.claude || 0) + (counts.cursor || 0);

  return (
    <dialog
      ref={dlgRef}
      className="prism-dialog"
      style={{ width: 'min(860px, 95vw)', maxHeight: '88vh' }}
      aria-labelledby="import-agents-title"
      onClose={() => {
        if (dlgRef.current) dlgRef.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-head">
        <h1 id="import-agents-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <FolderDown size={16} color="var(--primary)" />
          导入其他 Agent 对话 · 跨平台记忆汇聚
        </h1>
        <button type="button" className="prism-btn is-icon is-ghost" onClick={onClose} aria-label="关闭导入窗口">
          <X size={16} />
        </button>
      </div>

      <div className="dialog-body prism-scroll" style={{ gap: 12 }}>
        {/* Source Filter Pill Strip */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {(
            [
              { id: 'all', label: '全部本机 Agent', count: totalDiscovered, color: 'var(--primary)' },
              { id: 'antigravity', label: 'Antigravity', count: counts.antigravity || 0, color: '#669DF6' },
              { id: 'codex', label: 'OpenAI Codex', count: counts.codex || 0, color: '#10B981' },
              { id: 'claude', label: 'Claude Code', count: counts.claude || 0, color: '#D97757' },
              { id: 'cursor', label: 'Cursor Agent', count: counts.cursor || 0, color: '#9B72CB' },
              { id: 'file', label: '文件 / 粘贴导入', count: null, color: '#F59E0B' },
            ] as Array<{ id: SourceTab; label: string; count: number | null; color: string }>
          ).map((tab) => {
            const active = sourceTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                className={`prism-btn ${active ? 'is-primary' : ''}`}
                style={{ height: 30, fontSize: 12, padding: '0 10px', gap: 6 }}
                onClick={() => setSourceTab(tab.id)}
              >
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    background: active ? '#fff' : tab.color,
                    flexShrink: 0,
                  }}
                />
                <span>{tab.label}</span>
                {tab.count !== null && (
                  <span
                    className="mono"
                    style={{
                      fontSize: 10.5,
                      opacity: active ? 0.92 : 0.72,
                      padding: '0 5px',
                      borderRadius: 999,
                      background: active ? 'rgba(255,255,255,0.18)' : 'var(--tonal-2)',
                    }}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}

          {sourceTab !== 'file' && (
            <button
              type="button"
              className="prism-btn is-ghost"
              style={{ height: 30, fontSize: 11.5, marginLeft: 'auto' }}
              disabled={loading}
              onClick={loadDiscovered}
              title="重新只读扫描本机 Antigravity / Codex / Claude Code / Cursor 对话目录"
            >
              <RefreshCw size={12.5} className={loading ? 'spin' : ''} />
              {loading ? '扫描中…' : '重新扫描'}
            </button>
          )}
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '9px 12px',
              borderRadius: 11,
              fontSize: 12.2,
              background: feedback.ok ? 'rgba(16, 185, 129, 0.11)' : 'rgba(239, 68, 68, 0.11)',
              border: feedback.ok ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid rgba(239, 68, 68, 0.35)',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              {feedback.ok && <CheckCircle2 size={14} color="#10b981" />}
              {feedback.text}
            </span>
            {feedback.firstThreadId && (
              <button
                type="button"
                className="prism-btn is-primary"
                style={{ height: 27, fontSize: 11.5, flexShrink: 0 }}
                onClick={() => {
                  const id = feedback.firstThreadId!;
                  onClose();
                  onOpenThread(id);
                }}
              >
                打开该对话
                <ArrowUpRight size={12} />
              </button>
            )}
          </div>
        )}

        {/* LOCAL AGENT SOURCES VIEW */}
        {sourceTab !== 'file' ? (
          <>
            {/* Search + Quick Actions Bar */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div className="sidebar-search" style={{ flex: '1 1 220px' }}>
                <Search size={13} color="var(--fg-muted)" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="按标题、内容关键词、工作目录或模型筛选…"
                  aria-label="筛选可导入的外部对话"
                />
              </div>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={hideImported}
                  onChange={(e) => setHideImported(e.target.checked)}
                />
                <span>仅看未导入</span>
              </label>

              <button
                type="button"
                className="prism-btn"
                style={{ height: 30, fontSize: 11.5 }}
                disabled={visibleItems.length === 0}
                onClick={toggleSelectAllVisible}
              >
                <Check size={12} />
                {allVisibleSelected ? '取消全选' : `全选 (${Math.min(30, visibleItems.length)})`}
              </button>

              {(sourceTab === 'all' || sourceTab === 'antigravity') && (
                <button
                  type="button"
                  className="prism-btn"
                  style={{ height: 30, fontSize: 11.5 }}
                  disabled={fullSyncing}
                  onClick={handleFullAntigravitySync}
                  title="零侵入只读快照增量同步全部 Antigravity 桌面对话、记忆与产物"
                >
                  <Sparkles size={12} color="var(--primary)" className={fullSyncing ? 'spin' : ''} />
                  {fullSyncing ? '全量同步中…' : '全量同步 Antigravity'}
                </button>
              )}
            </div>

            {/* Discovered Conversations List */}
            <div
              className="prism-scroll"
              style={{
                maxHeight: 350,
                minHeight: 180,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 7,
                padding: 4,
                borderRadius: 12,
                border: '1px solid var(--border-1)',
                background: 'var(--bg)',
              }}
            >
              {loading && !data ? (
                <div style={{ padding: 36, textAlign: 'center', color: 'var(--fg-muted)', fontSize: 12.5 }}>
                  正在以只读零侵入方式扫描 Antigravity / Codex / Claude Code / Cursor 会话…
                </div>
              ) : visibleItems.length === 0 ? (
                <div style={{ padding: 36, textAlign: 'center', color: 'var(--fg-muted)', fontSize: 12.5 }}>
                  {query.trim() || hideImported
                    ? '当前筛选条件下没有匹配对话，试试清空关键词或取消“仅看未导入”。'
                    : '该来源暂未扫描到对话，可切换到「文件 / 粘贴导入」手动导入 JSON/JSONL/Markdown。'}
                </div>
              ) : (
                visibleItems.map((it) => {
                  const key = itemKey(it);
                  const checked = selectedKeys.has(key);
                  return (
                    <div
                      key={key}
                      onClick={() => toggleSelect(it)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleSelect(it);
                        }
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 10,
                        padding: '10px 12px',
                        borderRadius: 11,
                        cursor: 'pointer',
                        border: checked ? '1px solid var(--primary)' : '1px solid var(--border-1)',
                        background: checked ? 'rgba(59, 130, 246, 0.08)' : 'var(--tonal-1)',
                        transition: 'border-color 140ms ease, background 140ms ease',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(it)}
                        onClick={(e) => e.stopPropagation()}
                        style={{ marginTop: 3, flexShrink: 0 }}
                        aria-label={`选择 ${it.title}`}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span
                            className="mono"
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: 6,
                              background: `${it.source_color}22`,
                              color: it.source_color,
                              border: `1px solid ${it.source_color}44`,
                            }}
                          >
                            {it.source_badge}
                          </span>
                          <span
                            style={{
                              fontWeight: 650,
                              fontSize: 13,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              maxWidth: 420,
                            }}
                            title={it.title}
                          >
                            {it.title}
                          </span>
                          {it.already_imported && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 600,
                                padding: '1px 6px',
                                borderRadius: 999,
                                background: 'rgba(16, 185, 129, 0.14)',
                                color: '#10b981',
                              }}
                            >
                              已导入 ({it.imported_message_count} 条)
                            </span>
                          )}
                          <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--fg-muted)', flexShrink: 0 }}>
                            {formatShortTime(it.updated_at)}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize: 11.5,
                            color: 'var(--fg-muted)',
                            marginTop: 4,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {it.preview}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 5, fontSize: 10.5, color: 'var(--fg-muted)', flexWrap: 'wrap' }}>
                          <span className="mono">{it.message_count} 条消息</span>
                          {it.model && <span className="mono">{it.model}</span>}
                          {it.cwd && (
                            <span className="mono" style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={it.cwd}>
                              <FolderOpen size={10.5} style={{ verticalAlign: -1.5, marginRight: 3 }} />
                              {it.cwd}
                            </span>
                          )}
                          {it.already_imported && (
                            <button
                              type="button"
                              className="prism-btn is-ghost"
                              style={{ height: 22, fontSize: 10.5, padding: '0 7px', marginLeft: 'auto' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                onClose();
                                onOpenThread(it.corda_thread_id);
                              }}
                            >
                              直达对话
                              <ArrowUpRight size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        ) : (
          /* MANUAL FILE / PASTE IMPORT VIEW */
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) readFileObj(f);
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
              }}
              style={{
                padding: '18px 16px',
                borderRadius: 13,
                border: dragOver ? '1.5px dashed var(--primary)' : '1.5px dashed var(--border-2)',
                background: dragOver ? 'rgba(59, 130, 246, 0.08)' : 'var(--tonal-1)',
                textAlign: 'center',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Upload size={20} color="var(--primary)" />
              <div style={{ fontWeight: 650, fontSize: 13 }}>
                {fileName ? `已加载文件：${fileName}` : '点击选择或拖拽外部对话文件到此处'}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>
                自动识别 ChatGPT 官方 <code>conversations.json</code>、Claude JSON、Codex/Antigravity <code>.jsonl</code> 与 Markdown 对话记录
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.jsonl,.md,.txt,text/plain,application/json"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) readFileObj(f);
                }}
              />
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="自定义对话标题（留空则自动从首条提问提取）"
                className="prism-input"
                style={{ flex: 1, minWidth: 200 }}
              />
            </div>

            <textarea
              value={fileContent}
              onChange={(e) => setFileContent(e.target.value)}
              placeholder="也可以直接把其他 Agent（ChatGPT / Claude / Cursor / DeepSeek / OpenClaw）的聊天记录粘贴到这里（支持 Markdown 的 User:/Assistant: 分轮或 JSON/JSONL）…"
              rows={7}
              className="prism-input mono"
              style={{ width: '100%', resize: 'vertical', fontSize: 12, lineHeight: 1.55 }}
            />
          </div>
        )}

        {/* Shared Target Options Row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            padding: '10px 12px',
            borderRadius: 12,
            border: '1px solid var(--border-2)',
            background: 'var(--tonal-1)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label htmlFor="import-cat-select" style={{ fontSize: 12, fontWeight: 600 }}>
              归类至：
            </label>
            <select
              id="import-cat-select"
              value={targetCategory}
              onChange={(e) => setTargetCategory(e.target.value)}
              className="prism-input"
              style={{ height: 30, fontSize: 12, padding: '0 8px' }}
            >
              <option value="">自动智能分类（推荐）</option>
              {categories.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name} ({c.slug})
                </option>
              ))}
            </select>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={extractMemory}
              onChange={(e) => setExtractMemory(e.target.checked)}
            />
            <span>同步写入共享记忆库（跨子对话可检索）</span>
          </label>
        </div>

        <div style={{ fontSize: 11, color: 'var(--fg-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
          <FileText size={12} />
          <span>严格只读隔离：绝不修改、锁定或污染本机 Antigravity / Codex / Claude Code / Cursor 原始数据库；导入后可直接在 Corda 续聊。</span>
        </div>
      </div>

      <div className="dialog-foot" style={{ justifyContent: 'space-between' }}>
        <div style={{ fontSize: 12, color: 'var(--fg-muted)' }}>
          {sourceTab === 'file'
            ? fileContent.trim()
              ? `待导入文本 ${fileContent.length.toLocaleString()} 字符`
              : '请选择文件或粘贴文本'
            : `已勾选 ${selectedKeys.size} 个对话（重复导入将自动增量补齐新消息）`}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="prism-btn" onClick={onClose}>
            关闭
          </button>
          {sourceTab === 'file' ? (
            <button
              type="button"
              className="prism-btn is-primary"
              disabled={importing || !fileContent.trim()}
              onClick={handleImportFile}
            >
              <Download size={13.5} />
              {importing ? '正在解析导入…' : '解析并导入到 Corda'}
            </button>
          ) : (
            <button
              type="button"
              className="prism-btn is-primary"
              disabled={importing || selectedKeys.size === 0}
              onClick={handleImportSelected}
            >
              <FolderDown size={13.5} />
              {importing ? '正在导入…' : `导入选中对话 (${selectedKeys.size})`}
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
};
