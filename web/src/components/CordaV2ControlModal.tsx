import { appVersion } from '../version';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BellRing,
  CheckCircle2,
  Clock,
  Cpu,
  GitBranch,
  HardDrive,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AutomationItem,
  AutomationRunItem,
  CategoryItem,
  ComputeHostItem,
  DaemonStatusInfo,
  ExtensionsCatalog,
  HostTelemetrySnapshot,
  NeedsYouInbox,
  NeedsYouItem,
  WorktreeCleanupPreview,
} from '../types';

const ExecutionTimeline = React.lazy(() => import('./ExecutionTimeline'));

export type V2ControlTab = 'needs_you' | 'executions' | 'automations' | 'hosts' | 'extensions' | 'daemon';

interface CordaV2ControlModalProps {
  open: boolean;
  initialTab?: V2ControlTab;
  needsYou: NeedsYouInbox | null;
  automations: AutomationItem[];
  hosts: ComputeHostItem[];
  extensions: ExtensionsCatalog | null;
  daemon: DaemonStatusInfo | null;
  categories: CategoryItem[];
  onClose: () => void;
  onRefreshAll: () => Promise<void>;
  onSelectThread: (threadId: string) => void;
  onMergeWorktree: (threadId: string) => Promise<void>;
  onApproveSkillDraft: (draftId: string) => Promise<void>;
  onOpenPtyTab?: () => void;
  onExtensionsUpdated: (catalog: ExtensionsCatalog) => void;
  onVideoOpacityChange: (opacity: number) => Promise<void>;
  onNotify: (msg: string) => void;
}

const SandboxedWidgetFrame: React.FC<{
  widgetId: string;
  telemetry: HostTelemetrySnapshot | null;
  height?: number;
}> = ({ widgetId, telemetry, height = 220 }) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const pushTelemetry = useCallback(() => {
    if (!telemetry || !iframeRef.current?.contentWindow) return;
    iframeRef.current.contentWindow.postMessage(
      { type: 'corda-widget-telemetry', payload: telemetry },
      '*'
    );
  }, [telemetry]);

  useEffect(() => {
    pushTelemetry();
  }, [pushTelemetry]);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === 'corda-widget-ready' && ev.data?.widgetId === widgetId) {
        pushTelemetry();
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [widgetId, pushTelemetry]);

  return (
    <iframe
      ref={iframeRef}
      src={`/api/extensions/${encodeURIComponent(widgetId)}/widget`}
      sandbox="allow-scripts"
      title={widgetId}
      onLoad={pushTelemetry}
      style={{
        width: '100%',
        height,
        border: 'none',
        borderRadius: 12,
        background: 'transparent',
      }}
    />
  );
};

export const CordaV2ControlModal: React.FC<CordaV2ControlModalProps> = ({
  open,
  initialTab = 'needs_you',
  needsYou,
  automations,
  hosts,
  extensions,
  daemon,
  categories,
  onClose,
  onRefreshAll,
  onSelectThread,
  onMergeWorktree,
  onApproveSkillDraft,
  onOpenPtyTab,
  onExtensionsUpdated,
  onVideoOpacityChange,
  onNotify,
}) => {
  const dlgRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<V2ControlTab>(initialTab);
  const [workflow, setWorkflow] = useState<string>();
  const [busyId, setBusyId] = useState<string | null>(null);

  // Automations state
  const [recentRuns, setRecentRuns] = useState<AutomationRunItem[]>([]);
  const [newAutoName, setNewAutoName] = useState('');
  const [newAutoType, setNewAutoType] = useState<'cron' | 'interval' | 'webhook'>('cron');
  const [newAutoExpr, setNewAutoExpr] = useState('0 9 * * *');
  const [newAutoInterval, setNewAutoInterval] = useState(60);
  const [newAutoCategory, setNewAutoCategory] = useState('research');
  const [newAutoHost, setNewAutoHost] = useState('local');
  const [newAutoPrompt, setNewAutoPrompt] = useState('');

  // Hosts state
  const [newHostName, setNewHostName] = useState('');
  const [newHostAlias, setNewHostAlias] = useState('');
  const [newHostAddr, setNewHostAddr] = useState('');
  const [newHostUser, setNewHostUser] = useState('');
  const [newHostDir, setNewHostDir] = useState('~');

  // Telemetry & Worktree Cleanup state
  const [telemetry, setTelemetry] = useState<HostTelemetrySnapshot | null>(null);
  const [wtPreview, setWtPreview] = useState<WorktreeCleanupPreview | null>(null);
  const [daemonInfo, setDaemonInfo] = useState<DaemonStatusInfo | null>(daemon);

  useEffect(() => {
    setWorkflow(undefined);
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    setDaemonInfo(daemon);
  }, [daemon]);

  useEffect(() => {
    const dlg = dlgRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  // Poll live telemetry while Extensions HUD tab is open
  useEffect(() => {
    if (!open || tab !== 'extensions') return;
    let alive = true;
    const pull = () => {
      api
        .getHostTelemetry()
        .then((snap) => {
          if (alive) setTelemetry(snap);
        })
        .catch(() => {});
    };
    pull();
    const timer = window.setInterval(pull, 3000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [open, tab]);

  // Load extra tab details when switching tabs
  useEffect(() => {
    if (!open) return;
    if (tab === 'automations') {
      api
        .listAutomations()
        .then((res) => setRecentRuns(res.recent_runs || []))
        .catch(() => {});
    } else if (tab === 'daemon') {
      api.getDaemonStatus().then(setDaemonInfo).catch(() => {});
      api.previewWorktreeCleanup().then(setWtPreview).catch(() => {});
    }
  }, [open, tab]);

  const handleNeedsYouAction = async (item: NeedsYouItem) => {
    setBusyId(item.id);
    try {
      if (item.kind === 'task_review' && item.workflow_id) {
        setWorkflow(item.workflow_id);
        setTab('executions');
      } else if ((item.kind === 'clarification' || item.kind === 'task_review') && item.thread_id) {
        onSelectThread(item.thread_id);
        onClose();
      } else if (item.kind === 'pty_input' && item.pty_id) {
        onOpenPtyTab?.();
        onClose();
      } else if (item.kind === 'worktree_merge' && item.thread_id) {
        await onMergeWorktree(item.thread_id);
        await onRefreshAll();
      } else if (item.kind === 'skill_draft' && item.draft_id) {
        await onApproveSkillDraft(item.draft_id);
        await onRefreshAll();
      } else if (item.kind === 'review_annotations' && item.thread_id) {
        const res = await api.dispatchAnnotations({ thread_id: item.thread_id });
        onNotify(`已打包 ${res.dispatched_count} 条行级批注发回子对话返工`);
        await onRefreshAll();
      }
    } catch (err) {
      onNotify(`操作失败：${(err as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateAutomation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAutoName.trim() || !newAutoPrompt.trim()) return;
    setBusyId('create-auto');
    try {
      await api.createAutomation({
        name: newAutoName.trim(),
        trigger_type: newAutoType,
        schedule_expr: newAutoExpr.trim() || '0 9 * * *',
        interval_minutes: newAutoInterval,
        target_category: newAutoCategory,
        target_host: newAutoHost,
        prompt: newAutoPrompt.trim(),
      });
      setNewAutoName('');
      setNewAutoPrompt('');
      await onRefreshAll();
      const res = await api.listAutomations();
      setRecentRuns(res.recent_runs || []);
      onNotify('已创建定时自动化任务，将在后台 cordad 守护进程持续调度');
    } catch (err) {
      onNotify(`创建失败：${(err as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateHost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHostName.trim() && !newHostAlias.trim() && !newHostAddr.trim()) return;
    setBusyId('create-host');
    try {
      await api.upsertHost({
        name: newHostName.trim() || newHostAlias.trim() || newHostAddr.trim(),
        ssh_alias: newHostAlias.trim(),
        hostname: newHostAddr.trim(),
        ssh_user: newHostUser.trim(),
        remote_workdir: newHostDir.trim() || '~',
      });
      setNewHostName('');
      setNewHostAlias('');
      setNewHostAddr('');
      setNewHostUser('');
      await onRefreshAll();
      onNotify('已登记远端 SSH 算力节点');
    } catch (err) {
      onNotify(`添加节点失败：${(err as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleExt = async (id: string, payload?: { enabled?: boolean; active?: boolean; approve_fingerprint?: string }) => {
    setBusyId(id);
    try {
      const res = await api.toggleExtension(id, payload);
      if (res.catalog) {
        onExtensionsUpdated(res.catalog);
        onNotify(`已更新扩展状态：${id}`);
      }
    } catch (err) {
      onNotify(`扩展切换失败：${(err as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const nyCount = needsYou?.total || 0;

  return (
    <dialog
      ref={dlgRef}
      className="prism-dialog"
      style={{ width: 'min(920px, calc(100vw - 32px))' }}
      aria-labelledby="corda-v2-hub-title"
      onClose={() => {
        if (dlgRef.current) dlgRef.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sparkles size={16} color="var(--primary)" />
          <h1 id="corda-v2-hub-title">Corda 指挥中枢</h1>
          <span className="mini-chip mono" style={{ fontSize: 10 }}>
            v{appVersion}
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="prism-btn"
            style={{ height: 27, fontSize: 11.5 }}
            onClick={() => onRefreshAll()}
          >
            <RefreshCw size={12} /> 刷新状态
          </button>
          <button type="button" className="prism-btn is-icon is-ghost" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div
        style={{
          display: 'flex',
          gap: 6,
          padding: '8px 18px',
          borderBottom: '1px solid var(--border-1)',
          flexWrap: 'wrap',
        }}
      >
        {(
          [
            { id: 'needs_you', label: `待你拍板${nyCount > 0 ? ` (${nyCount})` : ''}`, icon: <BellRing size={13} /> },
            { id: 'executions', label: '执行时间线', icon: <Activity size={13} /> },
            { id: 'automations', label: `定时自动化 (${automations.length})`, icon: <Clock size={13} /> },
            { id: 'hosts', label: `算力主机 (${hosts.length})`, icon: <Server size={13} /> },
            { id: 'extensions', label: '扩展与遥测 HUD', icon: <Layers size={13} /> },
            { id: 'daemon', label: '后台引擎 & Worktree', icon: <HardDrive size={13} /> },
          ] as Array<{ id: V2ControlTab; label: string; icon: React.ReactNode }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            className={`prism-btn ${tab === item.id ? 'is-primary' : ''}`}
            style={{ height: 30, fontSize: 12, padding: '0 11px' }}
            onClick={() => { setWorkflow(undefined); setTab(item.id); }}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      <div className="dialog-body prism-scroll" style={{ minHeight: 380, maxHeight: '70vh' }}>
        {open && tab === 'executions' && (
          <React.Suspense fallback={<p>正在加载执行记录…</p>}>
            <ExecutionTimeline key={workflow || 'all'} initialWorkflow={workflow}
              onOpen={id => { onSelectThread(id); onClose(); }} onNotify={onNotify} />
          </React.Suspense>
        )}
        {/* TAB 1: Unified Needs-You Approval Inbox */}
        {tab === 'needs_you' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 12, color: 'var(--fg-secondary)' }}>
              统一汇总跨所有子对话的「待确认澄清、PTY 阻塞输入、待合并 Worktree、待发回行级批注、待收录技能草稿」，不再在几十个标签页间来回翻找。
            </div>
            {!needsYou || needsYou.items.length === 0 ? (
              <div
                style={{
                  padding: 28,
                  borderRadius: 12,
                  border: '1px dashed var(--border-2)',
                  textAlign: 'center',
                  color: 'var(--fg-muted)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <CheckCircle2 size={24} color="var(--prism-emerald)" />
                <div style={{ fontWeight: 600, color: 'var(--fg)' }}>全部清空 · 暂无需要你人工拍板的阻塞事项</div>
                <div style={{ fontSize: 11.5 }}>后台子代理、定时自动化与 Sleep-Time 正在自动运转。</div>
              </div>
            ) : (
              needsYou.items.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '11px 13px',
                    borderRadius: 11,
                    border:
                      item.priority === 'high'
                        ? '1px solid rgba(245, 158, 11, 0.5)'
                        : '1px solid var(--border-2)',
                    background: 'var(--tonal-1)',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span
                        className="mini-chip"
                        style={{
                          fontSize: 10,
                          color:
                            item.priority === 'high'
                              ? '#f59e0b'
                              : item.priority === 'medium'
                                ? 'var(--primary)'
                                : 'var(--prism-emerald)',
                        }}
                      >
                        {item.kind === 'task_review' ? '任务复核' : item.kind === 'clarification'
                          ? '待确认目标'
                          : item.kind === 'pty_input'
                            ? 'PTY 等待输入'
                            : item.kind === 'worktree_merge'
                              ? 'Worktree 待合并'
                              : item.kind === 'review_annotations'
                                ? '行级批注待发回'
                                : '技能草稿待审'}
                      </span>
                      <strong style={{ fontSize: 13 }}>{item.title}</strong>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>{item.subtitle}</div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="prism-btn is-primary"
                      style={{ height: 28, fontSize: 11.5 }}
                      disabled={busyId === item.id}
                      onClick={() => handleNeedsYouAction(item)}
                    >
                      {busyId === item.id
                        ? '处理中…'
                        : item.kind === 'task_review' ? (item.workflow_id ? '核对执行' : '查看对话')
                        : item.kind === 'clarification'
                          ? '前往确认'
                          : item.kind === 'pty_input'
                            ? '接入终端'
                            : item.kind === 'worktree_merge'
                              ? '一键合并'
                              : item.kind === 'review_annotations'
                                ? '打包发回返工'
                                : '批准收录'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 2: Scheduled Automations */}
        {tab === 'automations' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <form
              onSubmit={handleCreateAutomation}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: 12,
                borderRadius: 11,
                border: '1px solid var(--border-2)',
                background: 'var(--tonal-1)',
              }}
            >
              <div style={{ fontWeight: 650, fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Plus size={14} color="var(--primary)" /> 新建后台定时自动化（关闭桌面窗口后仍由 cordad 持续准点触发）
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
                <input
                  className="prism-input"
                  placeholder="任务名称（如：每日 AI 情报早报）"
                  value={newAutoName}
                  onChange={(e) => setNewAutoName(e.target.value)}
                  required
                />
                <select
                  className="prism-select"
                  style={{ height: 34 }}
                  value={newAutoType}
                  onChange={(e) => setNewAutoType(e.target.value as 'cron' | 'interval' | 'webhook')}
                >
                  <option value="cron">Cron 表达式（5段）</option>
                  <option value="interval">固定间隔（分钟）</option>
                  <option value="webhook">Webhook / 手动触发</option>
                </select>
                {newAutoType === 'cron' ? (
                  <input
                    className="prism-input mono"
                    placeholder="0 9 * * *"
                    value={newAutoExpr}
                    onChange={(e) => setNewAutoExpr(e.target.value)}
                  />
                ) : newAutoType === 'interval' ? (
                  <input
                    type="number"
                    min={1}
                    max={10080}
                    className="prism-input"
                    value={newAutoInterval}
                    onChange={(e) => setNewAutoInterval(Number(e.target.value) || 60)}
                  />
                ) : (
                  <input className="prism-input" disabled value="创建后自动生成 Webhook Trigger" />
                )}
                <select
                  className="prism-select"
                  style={{ height: 34 }}
                  value={newAutoCategory}
                  onChange={(e) => setNewAutoCategory(e.target.value)}
                >
                  {categories.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      分类：{c.name}
                    </option>
                  ))}
                </select>
                <select
                  className="prism-select"
                  style={{ height: 34 }}
                  value={newAutoHost}
                  onChange={(e) => setNewAutoHost(e.target.value)}
                >
                  {hosts.map((h) => (
                    <option key={h.id} value={h.id}>
                      节点：{h.name}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="prism-input"
                  style={{ flex: 1 }}
                  placeholder="定时执行的具体指令提示词（例如：巡检本机 GPU 与仓库测试状态，产出简报并登记到最终产出）"
                  value={newAutoPrompt}
                  onChange={(e) => setNewAutoPrompt(e.target.value)}
                  required
                />
                <button type="submit" className="prism-btn is-primary" disabled={busyId === 'create-auto'}>
                  <Plus size={13} /> 创建自动化
                </button>
              </div>
            </form>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {automations.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--fg-muted)', padding: 12 }}>暂无已登记的自动化任务。</div>
              ) : (
                automations.map((auto) => (
                  <div
                    key={auto.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: '1px solid var(--border-2)',
                      background: 'var(--tonal-1)',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 220 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 13 }}>{auto.name}</strong>
                        <span className="mini-chip mono" style={{ fontSize: 10 }}>
                          {auto.trigger_type === 'cron'
                            ? `CRON ${auto.schedule_expr}`
                            : auto.trigger_type === 'interval'
                              ? `每 ${auto.interval_minutes} 分钟`
                              : 'WEBHOOK'}
                        </span>
                        <span className="mini-chip" style={{ fontSize: 10 }}>
                          已运行 {auto.run_count} 次 · {auto.last_status}
                        </span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--fg-secondary)', marginTop: 3 }}>{auto.prompt}</div>
                      {auto.next_run_at && (
                        <div style={{ fontSize: 10.5, color: 'var(--fg-muted)', marginTop: 2 }} className="mono">
                          下次计划：{new Date(auto.next_run_at).toLocaleString()}
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={auto.enabled}
                          onChange={async (e) => {
                            await api.updateAutomation(auto.id, { enabled: e.target.checked });
                            await onRefreshAll();
                          }}
                        />
                        启用
                      </label>
                      <button
                        type="button"
                        className="prism-btn is-primary"
                        style={{ height: 27, fontSize: 11.5 }}
                        disabled={busyId === auto.id}
                        onClick={async () => {
                          setBusyId(auto.id);
                          try {
                            await api.triggerAutomation(auto.id);
                            onNotify(`已手动触发自动化「${auto.name}」`);
                            const res = await api.listAutomations();
                            setRecentRuns(res.recent_runs || []);
                            await onRefreshAll();
                          } finally {
                            setBusyId(null);
                          }
                        }}
                      >
                        <Play size={11} /> 立即运行
                      </button>
                      <button
                        type="button"
                        className="prism-btn is-icon is-ghost"
                        style={{ width: 27, height: 27 }}
                        onClick={async () => {
                          await api.deleteAutomation(auto.id);
                          await onRefreshAll();
                        }}
                        title="删除自动化"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {recentRuns.length > 0 && (
              <div style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>
                <div style={{ fontWeight: 650, marginBottom: 4, color: 'var(--fg-secondary)' }}>近期执行记录</div>
                {recentRuns.slice(0, 6).map((r) => (
                  <div key={r.id} className="mono" style={{ padding: '2px 0' }}>
                    [{r.status}] {r.automation_id} · {r.trigger_source} · {new Date(r.started_at).toLocaleString()}
                    {r.summary ? ` — ${r.summary.slice(0, 60)}` : ''}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: SSH Compute Hosts */}
        {tab === 'hosts' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 12, color: 'var(--fg-secondary)' }}>
              自动发现本机 <code>~/.ssh/config</code> 节点并支持自定义登记 DGX / 超算 / Jetson 远端算力节点，可在新建子对话时将算力直接路由到远端节点。
            </div>
            <form
              onSubmit={handleCreateHost}
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                gap: 8,
                padding: 11,
                borderRadius: 11,
                border: '1px solid var(--border-2)',
                background: 'var(--tonal-1)',
              }}
            >
              <input className="prism-input" placeholder="节点名（如 DGX Spark）" value={newHostName} onChange={(e) => setNewHostName(e.target.value)} />
              <input className="prism-input mono" placeholder="SSH 别名（优先）" value={newHostAlias} onChange={(e) => setNewHostAlias(e.target.value)} />
              <input className="prism-input mono" placeholder="主机 IP / 域名" value={newHostAddr} onChange={(e) => setNewHostAddr(e.target.value)} />
              <input className="prism-input mono" placeholder="SSH 用户名" value={newHostUser} onChange={(e) => setNewHostUser(e.target.value)} />
              <input className="prism-input mono" placeholder="远端工作目录 (~)" value={newHostDir} onChange={(e) => setNewHostDir(e.target.value)} />
              <button type="submit" className="prism-btn is-primary" disabled={busyId === 'create-host'}>
                <Plus size={13} /> 添加算力节点
              </button>
            </form>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 9 }}>
              {hosts.map((h) => (
                <div
                  key={h.id}
                  style={{
                    padding: 12,
                    borderRadius: 11,
                    border: '1px solid var(--border-2)',
                    background: 'var(--tonal-1)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Cpu size={14} color={h.id === 'local' ? 'var(--prism-emerald)' : 'var(--primary)'} />
                      <strong style={{ fontSize: 13 }}>{h.name}</strong>
                    </div>
                    <span className="mini-chip mono" style={{ fontSize: 10 }}>
                      {h.source}
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
                    {h.ssh_alias ? `ssh ${h.ssh_alias}` : h.hostname} · dir: {h.remote_workdir}
                  </div>
                  {h.last_probe && (
                    <div style={{ fontSize: 11.5, color: 'var(--fg-secondary)' }}>
                      {h.last_probe.reachable ? (
                        <>
                          <div>
                            负载 {h.last_probe.load_1m ?? '-'} · 内存 {h.last_probe.mem_pct ?? '-'}% · {h.last_probe.platform}
                          </div>
                          {h.last_probe.gpus && h.last_probe.gpus.length > 0 && (
                            <div className="mono" style={{ color: 'var(--prism-emerald)', marginTop: 2 }}>
                              GPU: {h.last_probe.gpus.map((g) => `${g.name} (${g.util_pct}% ${g.mem_used_mb}/${g.mem_total_mb}MB)`).join(', ')}
                            </div>
                          )}
                        </>
                      ) : (
                        <span style={{ color: '#f59e0b' }}>不可达：{h.last_probe.error || 'SSH 连接超时'}</span>
                      )}
                    </div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 'auto', paddingTop: 4 }}>
                    <button
                      type="button"
                      className="prism-btn"
                      style={{ height: 26, fontSize: 11.5 }}
                      disabled={busyId === h.id}
                      onClick={async () => {
                        setBusyId(h.id);
                        try {
                          const res = await api.probeHost(h.id);
                          onNotify(res.ok ? `节点 ${h.name} 探测成功` : `探测失败：${res.error || 'SSH 不可达'}`);
                          await onRefreshAll();
                        } finally {
                          setBusyId(null);
                        }
                      }}
                    >
                      <Activity size={12} /> {busyId === h.id ? '探测中…' : '探测 GPU/负载'}
                    </button>
                    {h.source === 'registered' && (
                      <button
                        type="button"
                        className="prism-btn is-icon is-ghost"
                        style={{ width: 26, height: 26 }}
                        onClick={async () => {
                          await api.deleteHost(h.id);
                          await onRefreshAll();
                        }}
                      >
                        <Trash2 size={12.5} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 4: Three-Tier Local Extensions & Sandboxed HUD */}
        {tab === 'extensions' && extensions && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ fontSize: 13 }}>Tier 1 (data) 零代码主题包 & 动态视频壁纸透明度</strong>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 11.5 }}>
                  壁纸/玻璃遮罩透明度 ({Math.round((extensions.video_wallpaper_opacity ?? 0.86) * 100)}%)
                  <input
                    type="range"
                    min={0.45}
                    max={0.98}
                    step={0.02}
                    value={extensions.video_wallpaper_opacity ?? 0.86}
                    onChange={(e) => onVideoOpacityChange(Number(e.target.value))}
                  />
                </label>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 9 }}>
                {extensions.theme_packs.map((tp) => (
                  <div
                    key={tp.id}
                    style={{
                      padding: 11,
                      borderRadius: 11,
                      border: tp.active ? '1.5px solid var(--primary)' : '1px solid var(--border-2)',
                      background: 'var(--tonal-1)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7,
                    }}
                  >
                    <div
                      style={{
                        height: 36,
                        borderRadius: 8,
                        background: tp.preview_gradient,
                        border: '1px solid rgba(255,255,255,0.12)',
                      }}
                    />
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <strong style={{ fontSize: 12.5 }}>{tp.name}</strong>
                      <span className="mini-chip mono" style={{ fontSize: 9.5 }}>
                        {tp.tier}
                      </span>
                    </div>
                    <div style={{ fontSize: 11.2, color: 'var(--fg-muted)' }}>{tp.description}</div>
                    <button
                      type="button"
                      className={`prism-btn ${tp.active ? '' : 'is-primary'}`}
                      style={{ height: 27, fontSize: 11.5, marginTop: 'auto' }}
                      disabled={busyId === tp.id}
                      onClick={() => handleToggleExt(tp.id, { active: !tp.active })}
                    >
                      {tp.active ? '恢复默认棱镜配色' : '立即应用主题包'}
                    </button>
                  </div>
                ))}
              </div>
            </section>

            <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <strong style={{ fontSize: 13 }}>
                Tier 2 (sandboxed-ui) 严格隔离沙箱仪表组件（<code>connect-src &apos;none&apos;</code>）
              </strong>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 10 }}>
                {extensions.widgets.map((w) => (
                  <div
                    key={w.id}
                    style={{
                      padding: 10,
                      borderRadius: 12,
                      border: '1px solid var(--border-2)',
                      background: 'var(--tonal-1)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div>
                        <div style={{ fontWeight: 650, fontSize: 12.5 }}>{w.name}</div>
                        <div style={{ fontSize: 11, color: 'var(--fg-muted)' }}>{w.description}</div>
                      </div>
                      {w.needs_approval ? (
                        <button
                          type="button"
                          className="prism-btn is-primary"
                          style={{ height: 26, fontSize: 11 }}
                          onClick={() => handleToggleExt(w.id, { enabled: true, approve_fingerprint: w.fingerprint })}
                        >
                          <ShieldAlert size={11.5} /> 批准指纹 {w.fingerprint}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="prism-btn"
                          style={{ height: 26, fontSize: 11 }}
                          onClick={() => handleToggleExt(w.id, { enabled: !w.enabled })}
                        >
                          {w.enabled ? '已启用' : '已停用'}
                        </button>
                      )}
                    </div>
                    {w.enabled && (
                      <SandboxedWidgetFrame
                        widgetId={w.id}
                        telemetry={telemetry}
                        height={w.id === 'system-telemetry-hud' ? 215 : 225}
                      />
                    )}
                  </div>
                ))}
              </div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--fg-muted)' }}>
                自定义扩展目录：{extensions.extensions_dir}（支持 <code>corda-extension.json</code> 三层安全声明）
              </div>
            </section>
          </div>
        )}

        {/* TAB 5: Decoupled Daemon cordad & Worktree Cleanup */}
        {tab === 'daemon' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <section
              style={{
                padding: 13,
                borderRadius: 12,
                border: '1px solid var(--border-2)',
                background: 'var(--tonal-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <strong style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Activity size={14} color="var(--prism-emerald)" />
                  解耦后台引擎 `cordad` 运行态
                </strong>
                <span className="mini-chip is-done mono">
                  {daemonInfo?.standalone ? '独立常驻守护模式 (0 GPU)' : '内嵌运行模式'}
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
                <div className="mini-chip mono" style={{ justifyContent: 'space-between', padding: '6px 10px' }}>
                  <span>PID</span>
                  <strong>{daemonInfo?.pid ?? '-'}</strong>
                </div>
                <div className="mini-chip mono" style={{ justifyContent: 'space-between', padding: '6px 10px' }}>
                  <span>内存占用</span>
                  <strong>{daemonInfo?.rss_mb ?? '-'} MB</strong>
                </div>
                <div className="mini-chip mono" style={{ justifyContent: 'space-between', padding: '6px 10px' }}>
                  <span>运行时长</span>
                  <strong>{daemonInfo?.uptime_sec ?? 0}s</strong>
                </div>
                <div className="mini-chip mono" style={{ justifyContent: 'space-between', padding: '6px 10px' }}>
                  <span>活跃 PTY</span>
                  <strong>{daemonInfo?.pty_sessions ?? 0}</strong>
                </div>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--fg-muted)' }}>
                命令行工具：<code>node bin/corda.mjs status</code> / <code>node bin/corda.mjs agent-context</code> / <code>node bin/corda.mjs daemon status</code>
              </div>
            </section>

            <section
              style={{
                padding: 13,
                borderRadius: 12,
                border: '1px solid var(--border-2)',
                background: 'var(--tonal-1)',
                display: 'flex',
                flexDirection: 'column',
                gap: 9,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <strong style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <GitBranch size={14} color="var(--primary)" />
                    生产级 Git Worktree 外部存储与安全清理策略
                  </strong>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--fg-muted)', marginTop: 2 }}>
                    外部根目录：{wtPreview?.root_dir || '/mnt/data/corda-worktrees'} · 共 {wtPreview?.total ?? 0} 个 · 可安全回收 {wtPreview?.removable_count ?? 0} 个 · 受保护保留 {wtPreview?.kept_count ?? 0} 个
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="prism-btn"
                    style={{ height: 28, fontSize: 11.5 }}
                    onClick={() => api.previewWorktreeCleanup().then(setWtPreview)}
                  >
                    <RefreshCw size={12} /> 重新扫描
                  </button>
                  <button
                    type="button"
                    className="prism-btn is-primary"
                    style={{ height: 28, fontSize: 11.5 }}
                    disabled={!wtPreview || wtPreview.removable_count === 0 || busyId === 'wt-clean'}
                    onClick={async () => {
                      setBusyId('wt-clean');
                      try {
                        const res = await api.runWorktreeCleanup({ dry_run: false });
                        onNotify(`已安全回收 ${res.removed_count || 0} 个干净/已合并 Worktree，保留 ${res.kept_count || 0} 个受保护工作区`);
                        setWtPreview(await api.previewWorktreeCleanup());
                      } finally {
                        setBusyId(null);
                      }
                    }}
                  >
                    安全执行回收 ({wtPreview?.removable_count ?? 0})
                  </button>
                </div>
              </div>

              {wtPreview && wtPreview.candidates.length > 0 && (
                <div style={{ fontSize: 11.5 }}>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>待回收候选：</div>
                  {wtPreview.candidates.map((c) => (
                    <div key={c.thread_id} className="mono" style={{ padding: '2px 0', color: 'var(--prism-emerald)' }}>
                      • {c.title} ({c.branch}) — {c.reason_label}
                    </div>
                  ))}
                </div>
              )}

              {wtPreview && wtPreview.kept.length > 0 && (
                <div style={{ fontSize: 11.5 }}>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>受保护保留（含未提交/未追踪改动防误删）：</div>
                  {wtPreview.kept.map((k) => (
                    <div key={k.thread_id} className="mono" style={{ padding: '2px 0', color: 'var(--fg-muted)' }}>
                      • {k.title} ({k.branch}) — {k.reason_label}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </dialog>
  );
};
