import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { CategoryItem, ComputeHostItem, ProvidersStatus } from '../types';

interface NewSubThreadModalProps {
  open: boolean;
  categories: CategoryItem[];
  providers: ProvidersStatus | null;
  hosts?: ComputeHostItem[];
  defaultProvider: string;
  defaultModel: string;
  onClose: () => void;
  onCreate: (payload: {
    title: string;
    goal: string;
    category: string;
    priority: string;
    provider: string;
    model: string;
    target_host?: string;
    initial_prompt?: string;
    auto_fold: boolean;
  }) => Promise<void>;
}

export const NewSubThreadModal: React.FC<NewSubThreadModalProps> = ({
  open,
  categories,
  providers,
  hosts = [],
  defaultProvider,
  defaultModel,
  onClose,
  onCreate,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [category, setCategory] = useState('engineering');
  const [customCategoryName, setCustomCategoryName] = useState('');
  const [priority, setPriority] = useState('P1');
  const [provider, setProvider] = useState(defaultProvider);
  const [model, setModel] = useState(defaultModel);
  const [targetHost, setTargetHost] = useState('local');
  const [initialPrompt, setInitialPrompt] = useState('');
  const [autoFold, setAutoFold] = useState(true);

  useEffect(() => {
    setProvider(defaultProvider);
    setModel(defaultModel);
  }, [defaultProvider, defaultModel, open]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  const providerList = providers?.providers || [];
  const activeProv = providerList.find((p) => p.id === provider);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const finalCat =
      category === '__custom__' && customCategoryName.trim()
        ? customCategoryName.trim()
        : category === '__custom__'
          ? 'general'
          : category;
    await onCreate({
      title: title.trim(),
      goal: goal.trim(),
      category: finalCat,
      priority,
      provider,
      model,
      target_host: targetHost || 'local',
      initial_prompt: initialPrompt.trim() || undefined,
      auto_fold: autoFold,
    });
    setTitle('');
    setGoal('');
    setCustomCategoryName('');
    setInitialPrompt('');
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="prism-dialog"
      aria-labelledby="new-sub-title"
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-head">
        <h1 id="new-sub-title">新建分类子对话并安排任务</h1>
        <button type="button" className="prism-btn is-icon is-ghost" onClick={onClose} aria-label="关闭">
          <X size={16} />
        </button>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="dialog-body prism-scroll">
          <div className="form-field">
            <label>子对话标题</label>
            <input
              className="prism-input"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：记忆检索性能优化 / GPT Codex 单元测试编写"
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-field">
              <label>所属分类（支持选择或动态新建）</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {categories.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.name} ({c.slug})
                  </option>
                ))}
                <option value="__custom__">+ 动态新建自定义分类…</option>
              </select>
              {category === '__custom__' && (
                <input
                  className="prism-input"
                  style={{ marginTop: 6 }}
                  value={customCategoryName}
                  onChange={(e) => setCustomCategoryName(e.target.value)}
                  placeholder="输入新分类名称（如：机械臂、视觉感知）"
                />
              )}
            </div>
            <div className="form-field">
              <label>优先级</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              >
                <option value="P0">P0 · 紧急高优</option>
                <option value="P1">P1 · 标准主线</option>
                <option value="P2">P2 · 探索调研</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="form-field">
              <label>独立模型通道</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={provider}
                onChange={(e) => {
                  const p = e.target.value;
                  setProvider(p);
                  const found = providerList.find((x) => x.id === p);
                  if (found?.default_model) setModel(found.default_model);
                }}
              >
                {providerList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>指定模型</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={model}
                onChange={(e) => setModel(e.target.value)}
              >
                {(activeProv?.models || [model]).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {hosts.length > 0 && (
            <div className="form-field">
              <label>目标算力节点（Run Anywhere · 本机或 SSH 远端集群）</label>
              <select
                className="prism-select"
                style={{ height: 34 }}
                value={targetHost}
                onChange={(e) => setTargetHost(e.target.value)}
              >
                {hosts.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name} {h.ssh_alias ? `(ssh ${h.ssh_alias})` : h.id === 'local' ? '(本机默认)' : `(${h.hostname})`}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="form-field">
            <label>子对话长期目标（供主控路由与共享记忆关联）</label>
            <input
              className="prism-input"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="简述该子对话负责的问题范围"
            />
          </div>

          <div className="form-field">
            <label>立即下发的首条任务指令（可选，留空则创建待命子对话）</label>
            <textarea
              className="prism-textarea"
              value={initialPrompt}
              onChange={(e) => setInitialPrompt(e.target.value)}
              placeholder="输入后将立刻在后台并行启动该子对话…"
            />
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--fg-secondary)' }}>
            <input type="checkbox" checked={autoFold} onChange={(e) => setAutoFold(e.target.checked)} />
            执行完成后自动将总结折回永续主对话（Context-Folding）
          </label>
        </div>

        <div className="dialog-foot">
          <button type="button" className="prism-btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="prism-btn is-primary">
            创建子对话
          </button>
        </div>
      </form>
    </dialog>
  );
};
